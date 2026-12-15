// PlayRite のインタプリタ。AST を非同期に実行する。
//
// - `$` はグローバル変数、`%` はローカル変数 (メインにも 1 つのローカル領域がある)
// - 変数を単独で実引数にすると参照渡し、それ以外の式は値渡し
// - 配列は値として扱い、代入のときに複製する
// - 名前は実行時に解決する: ユーザー定義の SUB/FUNCTION を先に探し、なければ組込関数

import type { Arg, Expr, LValue, Proc, Program, Stmt } from "./ast.ts";
import { PRError, StopSignal } from "./errors.ts";
import type { Host } from "./host.ts";
import type { Session } from "./session.ts";
import {
  PRArray,
  compare,
  compareStrings,
  copyValue,
  equals,
  toKey,
  readElement,
  toNumber,
  arithNumber,
  toStr,
  truthy,
  type Value,
} from "./values.ts";

export type Slot = { v: Value };

/** 組込関数に渡す引数。省略された位置は undefined。 */
export type Args = (Value | undefined)[];

export type Builtin =
  | {
      lazy?: false;
      fn: (ip: Interp, args: Args, named: Map<string, Value>) => Value | void | Promise<Value | void>;
    }
  | {
      /** 引数を評価せずに受け取る (Exist・Remove・Input などの変数参照を取るもの)。 */
      lazy: true;
      fn: (ip: Interp, args: Arg[]) => Value | void | Promise<Value | void>;
    };

/** 変数・配列要素への参照。 */
export type Ref = {
  get(): Value;
  /** 存在しなければ undefined。 */
  peek(): Value | undefined;
  set(v: Value): void;
  remove(): boolean;
};

type Frame = {
  locals: Map<string, Slot>;
  proc: Proc | null;
  result: Slot;
  /** 参照渡しになった仮引数 (変数や配列要素を渡したもの) */
  refs?: Set<string>;
};

type Flow = undefined | { k: "exit"; what: string } | { k: "continue"; what: string };

export type ErrorModes = { builtin: boolean; cancel: boolean; search: boolean };

export type InterpOptions = {
  /** この数の文を実行するたびに host.yield() を呼ぶ。 */
  yieldEvery?: number;
  /** マクロ名 (エラー表示用)。 */
  name?: string;
};

export class Interp {
  readonly program: Program;
  readonly session: Session;
  readonly host: Host;
  readonly builtins: Map<string, Builtin>;
  readonly globals = new Map<string, Slot>();
  readonly name: string;
  errorModes: ErrorModes = { builtin: true, cancel: true, search: true };
  errorCode = 0;
  line = 0;
  /** 組込関数が状態を置く場所 (文書・ファイル表・乱数など)。 */
  readonly state = new Map<string, unknown>();
  /** Common で共有を宣言した変数名 */
  readonly commonKeys = new Set<string>();

  private frame: Frame;
  private steps = 0;
  private readonly yieldEvery: number;

  constructor(program: Program, session: Session, opts: InterpOptions = {}) {
    this.program = program;
    this.session = session;
    this.host = session.host;
    this.builtins = session.builtins;
    this.name = opts.name ?? "";
    this.yieldEvery = opts.yieldEvery ?? session.yieldEvery;
    this.frame = { locals: new Map(), proc: null, result: { v: null } };
  }

  /** メインを実行する。STOP/END は正常終了として扱う。 */
  async run(): Promise<void> {
    try {
      await this.execBlock(this.program.main);
    } catch (e) {
      if (e instanceof StopSignal) return;
      if (e instanceof PRError) {
        e.line ??= this.line;
        e.macro ??= this.name;
      }
      throw e;
    }
  }

  // ---- 状態 ----

  stateOf<T>(key: string, init: () => T): T {
    let s = this.state.get(key) as T | undefined;
    if (s === undefined) {
      s = init();
      this.state.set(key, s);
    }
    return s;
  }

  // ---- 変数 ----

  /** Common: グローバル変数を、RunSystemMacro で呼び合うマクロの間で共有する。 */
  linkCommon(key: string): void {
    const shared = this.session.commons.get(key);
    if (shared) this.globals.set(key, shared);
    else this.session.commons.set(key, this.slot("$", key, true)!);
    this.commonKeys.add(key);
  }

  /** 別のマクロを実行する (RunSystemMacro)。 */
  async runOther(name: string): Promise<void> {
    const m = await this.session.loadMacro(name);
    if (!m) throw new PRError(306, name);
    const child = new Interp(m.program, this.session, { name: m.name, yieldEvery: this.yieldEvery });
    await child.run();
  }

  private slot(scope: "$" | "%", key: string, create: boolean): Slot | undefined {
    const m = scope === "$" ? this.globals : this.frame.locals;
    let s = m.get(key);
    if (!s && create) {
      s = { v: null };
      m.set(key, s);
    }
    return s;
  }

  /** 左辺値への参照を作る。 */
  async ref(lv: LValue | Expr): Promise<Ref> {
    if (lv.k === "var") {
      const scope = lv.scope;
      const key = lv.key;
      return {
        get: () => this.slot(scope, key, false)?.v ?? null,
        peek: () => this.slot(scope, key, false)?.v ?? null,
        set: (v) => {
          this.slot(scope, key, true)!.v = v;
        },
        remove: () => {
          const s = this.slot(scope, key, false);
          if (s) s.v = null;
          return true;
        },
      };
    }
    if (lv.k === "result") {
      const fr = this.frame;
      return {
        get: () => fr.result.v,
        peek: () => fr.result.v,
        set: (v) => {
          fr.result.v = v;
        },
        remove: () => {
          fr.result.v = null;
          return true;
        },
      };
    }
    if (lv.k === "index") {
      const base = await this.ref(lv.target);
      const keys: (number | string)[] = [];
      for (const a of lv.args) keys.push(toKey(await this.eval(a)));
      return indexRef(base, keys);
    }
    if (lv.k === "call") {
      // 括弧付きで書かれた関数名への代入は戻り値として扱う
      return this.ref({ k: "result", name: lv.name, key: lv.key });
    }
    throw new PRError(210);
  }

  // ---- 文 ----

  /** 実行した文の数 (統計用)。 */
  totalSteps = 0;

  private async tick(): Promise<void> {
    this.totalSteps++;
    if (++this.steps >= this.yieldEvery) {
      this.steps = 0;
      if (this.session.doc.dirty) this.session.refresh();
      await this.session.pace(this.yieldEvery);
    }
  }

  async execBlock(body: Stmt[]): Promise<Flow> {
    for (const st of body) {
      this.line = st.line;
      await this.tick();
      const f = await this.exec(st);
      if (f) return f;
    }
    return undefined;
  }

  private async exec(st: Stmt): Promise<Flow> {
    switch (st.k) {
      case "assign": {
        const v = await this.eval(st.e);
        for (const t of st.targets) {
          const r = await this.ref(t);
          r.set(copyValue(v));
        }
        return;
      }
      case "call":
        await this.call(st.name, st.key, st.args, true);
        return;
      case "if": {
        for (const br of st.branches) {
          if (truthy(await this.eval(br.cond))) return this.execBlock(br.body);
        }
        if (st.else) return this.execBlock(st.else);
        return;
      }
      case "select": {
        const v = await this.eval(st.e);
        for (const c of st.cases) {
          for (const it of c.items) {
            if (await this.caseMatch(v, it)) return this.execBlock(c.body);
          }
        }
        if (st.else) return this.execBlock(st.else);
        return;
      }
      case "for": {
        const r = await this.ref(st.v);
        let i = toNumber(await this.eval(st.from));
        const to = toNumber(await this.eval(st.to));
        const step = st.step ? toNumber(await this.eval(st.step)) : 1;
        r.set(i);
        while (step >= 0 ? i <= to : i >= to) {
          const f = await this.execBlock(st.body);
          if (f?.k === "exit") {
            if (f.what === "for") return;
            return f;
          }
          if (f?.k === "continue" && f.what !== "for") return f;
          i = toNumber(r.get()) + step;
          r.set(i);
          await this.tick();
        }
        return;
      }
      case "foreach": {
        const coll = await this.eval(st.e);
        const items = coll instanceof PRArray ? coll.values() : coll === null ? [] : [coll];
        const r = await this.ref(st.v);
        for (const it of items) {
          r.set(copyValue(it));
          const f = await this.execBlock(st.body);
          if (f?.k === "exit") {
            if (f.what === "foreach") return;
            return f;
          }
          if (f?.k === "continue" && f.what !== "foreach") return f;
          await this.tick();
        }
        return;
      }
      case "do": {
        for (;;) {
          if (st.pre && truthy(await this.eval(st.pre.e)) === st.pre.until) return;
          const f = await this.execBlock(st.body);
          if (f?.k === "exit") {
            if (f.what === "do") return;
            return f;
          }
          if (f?.k === "continue" && f.what !== "do") return f;
          if (st.post && truthy(await this.eval(st.post.e)) === st.post.until) return;
          await this.tick();
        }
      }
      case "exit":
        return { k: "exit", what: st.what };
      case "continue":
        return { k: "continue", what: st.what };
      case "stop":
        throw new StopSignal("stop");
      case "end":
        throw new StopSignal("end");
    }
  }

  private async caseMatch(v: Value, it: import("./ast.ts").CaseItem): Promise<boolean> {
    switch (it.k) {
      case "value":
        return equals(v, await this.eval(it.e));
      case "range":
        return compare(v, await this.eval(it.lo)) >= 0 && compare(v, await this.eval(it.hi)) <= 0;
      case "is":
        return cmpOp(it.op, v, await this.eval(it.e));
    }
  }

  // ---- 呼び出し ----

  /** 名前で呼ぶ。asStatement は文として呼ばれたとき (戻り値を捨てる)。 */
  async call(name: string, key: string, args: Arg[], asStatement = false): Promise<Value> {
    const proc = this.program.procs.get(key);
    if (proc) {
      return this.callProc(proc, args);
    }
    const b = this.builtins.get(key);
    if (!b) throw new PRError(104, name);
    return this.callBuiltin(name, key, b, args);
  }

  /** いまの手続きの仮引数 key が参照渡しかどうか (IsReference)。 */
  isReferenceParam(key: string): boolean {
    return this.frame.refs?.has(key) ?? false;
  }

  private async callProc(proc: Proc, args: Arg[]): Promise<Value> {
    // 仮引数より多い実引数は無視する (np21nt: 2 引数の関数を 3 引数で呼んでも止まらない)。
    // 余った実引数も式として評価しておく
    for (const a of args.slice(proc.params.length)) if (a.expr) await this.eval(a.expr);
    // 実引数が仮引数より少ないとエラー 211 (np21nt: 2 引数の関数を 1 引数で呼ぶと「引数の数に誤りがあります」)。
    // カンマで枠を空けた省略 (MACRO_UT: `Chombo(%err, %file, )`) は NIL を渡す
    if (args.length < proc.params.length) throw new PRError(211, proc.name);
    const locals = new Map<string, Slot>();
    // 配列要素を渡したときは、呼び出しのあとで値を書き戻す (BJACK: `call getcard(%gc2(%idx2))`)
    const copyBack: { ref: Ref; slot: Slot; initial: Value }[] = [];
    const refs = new Set<string>();
    for (let i = 0; i < proc.params.length; i++) {
      const p = proc.params[i];
      const a = args[i];
      if (a && a.k === "named") throw new PRError(213, a.name);
      const e = a?.expr ?? null;
      if (e && e.k === "var") {
        // 参照渡し: 呼び出し元の変数と同じ Slot を共有する
        locals.set(p.key, this.slot(e.scope, e.key, true)!);
        refs.add(p.key);
      } else if (e && e.k === "index") {
        refs.add(p.key);
        const ref = await this.ref(e);
        const initial = ref.peek() ?? null;
        const slot: Slot = { v: copyValue(initial) };
        locals.set(p.key, slot);
        copyBack.push({ ref, slot, initial });
      } else {
        locals.set(p.key, { v: e ? copyValue(await this.eval(e)) : null });
      }
    }
    // 利用者定義の関数を呼ぶと ErrorCode は 0 に戻る (np21nt: 組込関数を使わない関数でも戻る)
    this.errorCode = 0;
    const saved = this.frame;
    const savedLine = this.line;
    this.frame = { locals, proc, result: { v: null }, refs };
    let result: Value;
    try {
      const f = await this.execBlock(proc.body);
      if (f && !(f.k === "exit" && (f.what === "sub" || f.what === "function"))) {
        throw new PRError(102);
      }
      result = this.frame.result.v;
    } finally {
      this.frame = saved;
      this.line = savedLine;
    }
    // 書き戻しは呼び出し元のフレームに戻ってから行う
    for (const c of copyBack) if (c.slot.v !== c.initial) c.ref.set(c.slot.v);
    return result;
  }

  private async callBuiltin(name: string, key: string, b: Builtin, args: Arg[]): Promise<Value> {
    let r: Value | void;
    if (b.lazy) {
      // 組込関数を呼ぶと ErrorCode は 0 に戻る (IF も同じ)。ErrorCode 自身は読んでから 0 にする
      if (key !== "errorcode") this.errorCode = 0;
      r = await this.guard(() => b.fn(this, args));
    } else {
      const vals: Args = [];
      const named = new Map<string, Value>();
      for (const a of args) {
        if (a.k === "named") named.set(a.key, await this.eval(a.expr));
        else vals.push(a.expr ? await this.eval(a.expr) : undefined);
      }
      while (vals.length > 0 && vals[vals.length - 1] === undefined) vals.pop();
      if (key !== "errorcode") this.errorCode = 0;
      r = await this.guard(() => b.fn(this, vals, named));
    }
    void name;
    return r === undefined ? null : r;
  }

  /** ErrorBreakMode に従って、組込関数のエラーを止めるか、ErrorCode に記録して続けるかを決める。 */
  private async guard(f: () => Value | void | Promise<Value | void>): Promise<Value | void> {
    try {
      return await f();
    } catch (e) {
      if (!(e instanceof PRError)) throw e;
      const cls = e.errorClass;
      const stop =
        cls === "fatal" ||
        (cls === "builtin" && this.errorModes.builtin) ||
        (cls === "cancel" && this.errorModes.cancel) ||
        (cls === "search" && this.errorModes.search);
      if (stop) {
        if (cls === "cancel") throw new StopSignal("stop");
        throw e;
      }
      this.errorCode = e.code;
      return null;
    }
  }

  // ---- 式 ----

  async eval(e: Expr): Promise<Value> {
    switch (e.k) {
      case "num":
        return e.v;
      case "str":
        return e.v;
      case "bool":
        return e.v;
      case "nil":
        return null;
      case "var": {
        const s = this.slot(e.scope, e.key, false);
        return s ? s.v : null;
      }
      case "index": {
        let v = await this.eval(e.target);
        for (const a of e.args) {
          const k = toKey(await this.eval(a));
          if (!(v instanceof PRArray)) throw new PRError(216, String(k));
          const w = readElement(v, k);
          if (w === undefined) throw new PRError(216, String(k));
          v = w;
        }
        return v;
      }
      case "call":
        this.line = e.line || this.line;
        return this.call(e.name, e.key, e.args);
      case "unary": {
        const v = await this.eval(e.e);
        if (e.op === "-") return -arithNumber(v);
        return !truthy(v);
      }
      case "binary":
        return this.binary(e);
      case "array": {
        const a = new PRArray();
        a.literal = true;
        let i = 1;
        for (const it of e.items) {
          a.set(i++, it ? copyValue(await this.eval(it)) : null);
        }
        return a;
      }
    }
  }

  private async binary(e: Extract<Expr, { k: "binary" }>): Promise<Value> {
    if (e.op === "and") {
      if (!truthy(await this.eval(e.l))) return false;
      return truthy(await this.eval(e.r));
    }
    if (e.op === "or") {
      if (truthy(await this.eval(e.l))) return true;
      return truthy(await this.eval(e.r));
    }
    const l = await this.eval(e.l);
    const r = await this.eval(e.r);
    return binop(e.op, l, r);
  }
}

// ---- 演算 ----

function cmpOp(op: string, l: Value, r: Value): boolean {
  // 配列どうしは比べられない (np21nt: `{1, 2} = {1, 2}` で「データ型が不適切です」。ErrorBreakMode で止められない)
  if (l instanceof PRArray && r instanceof PRArray) throw new PRError(212, "配列どうしは比べられない");
  switch (op) {
    case "=":
      return equals(l, r);
    case "<>":
      return !equals(l, r);
    case "<":
      return compare(l, r) < 0;
    case ">":
      return compare(l, r) > 0;
    case "<=":
      return compare(l, r) <= 0;
    case ">=":
      return compare(l, r) >= 0;
  }
  throw new PRError(100, op);
}

function checkNum(n: number): number {
  if (!Number.isFinite(n)) throw new PRError(n !== n ? 230 : 232);
  return n;
}

export function binop(op: string, l: Value, r: Value): Value {
  switch (op) {
    case "=":
    case "<>":
    case "<":
    case ">":
    case "<=":
    case ">=":
      return cmpOp(op, l, r);
    case "&":
      return toStr(l) + toStr(r);
    // 算術演算子は文字列を atof と同じく数値に読む (文字列どうしの + も加算。np21nt: `"1" + "2" = 3`)
    case "+":
      return checkNum(arithNumber(l) + arithNumber(r));
    case "-":
      return checkNum(arithNumber(l) - arithNumber(r));
    case "*":
      return checkNum(arithNumber(l) * arithNumber(r));
    case "/": {
      const d = arithNumber(r);
      if (d === 0) throw new PRError(231);
      return checkNum(arithNumber(l) / d);
    }
    case "div": {
      // 割ってから整数部を取る (np21nt: 7 DIV 2.5 = 2、7.9 DIV 2 = 3、-7.5 DIV 2 = -3)
      const d = arithNumber(r);
      if (d === 0) throw new PRError(231);
      return Math.trunc(arithNumber(l) / d);
    }
    case "mod": {
      // 小数のまま余りを出す。符号は割られる数に合わせる (np21nt: `7.5 MOD 2 = 1.5`、`-7 MOD 3 = -1`)
      const d = arithNumber(r);
      if (d === 0) throw new PRError(231);
      const x = arithNumber(l) % d;
      return x === 0 ? 0 : x;
    }
    case "^":
      return checkNum(Math.pow(arithNumber(l), arithNumber(r)));
    case "like":
      return likeMatch(toStr(l), toStr(r));
    case "in":
      return r instanceof PRArray ? r.values().some((v) => equals(v, l)) : equals(l, r);
  }
  throw new PRError(100, op);
}

function likeMatch(s: string, pat: string): boolean {
  const re = new RegExp(
    "^" +
      Array.from(pat)
        .map((c) => (c === "*" ? ".*" : c === "?" ? "." : c.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
        .join("") +
      "$",
    "su",
  );
  return re.test(s);
}

/** 配列要素への参照。途中の要素が無ければ代入時に配列を作る。 */
function indexRef(base: Ref, keys: (number | string)[]): Ref {
  const walk = (create: boolean): { arr: PRArray; k: number | string } | undefined => {
    let cur = base.peek();
    if (!(cur instanceof PRArray)) {
      if (!create) return undefined;
      if (cur !== null && cur !== undefined) throw new PRError(212, "配列ではありません");
      cur = new PRArray();
      base.set(cur);
      cur = base.peek();
    }
    let arr = cur as PRArray;
    for (let i = 0; i < keys.length - 1; i++) {
      let next = arr.get(keys[i]);
      if (!(next instanceof PRArray)) {
        if (!create) return undefined;
        if (next !== undefined && next !== null) throw new PRError(212, "配列ではありません");
        next = new PRArray();
        arr.set(keys[i], next);
      }
      arr = next;
    }
    return { arr, k: keys[keys.length - 1] };
  };
  return {
    get: () => {
      const w = walk(false);
      const v = w && readElement(w.arr, w.k);
      if (v === undefined) throw new PRError(216, keys.join(","));
      return v;
    },
    peek: () => {
      const w = walk(false);
      return w && readElement(w.arr, w.k);
    },
    set: (v) => {
      const w = walk(true)!;
      w.arr.set(w.k, v);
    },
    remove: () => {
      const w = walk(false);
      return w ? w.arr.delete(w.k) : false;
    },
  };
}

export { compareStrings };
