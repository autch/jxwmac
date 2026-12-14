// PlayRite の構文解析 (再帰下降)。
//
// 演算子の優先順位は一次資料が無いため、Visual Basic に倣っている (低い順):
//   OR < AND < NOT < 比較 (= <> >< < > <= =< >= => LIKE IN) < & < + - < MOD < DIV < * / < 単項 - < ^

import type { Arg, BinOp, CaseItem, Expr, LValue, LoopKind, Proc, Program, Stmt } from "./ast.ts";
import { tokenize, type Token } from "./lexer.ts";

export class ParseError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(`${line}行: ${message}`);
    this.line = line;
  }
}

const CMP_OPS: Record<string, BinOp> = {
  "=": "=", "<>": "<>", "><": "<>", "<": "<", ">": ">", "<=": "<=", "=<": "<=", ">=": ">=", "=>": ">=",
};

export type ParseOptions = {
  /** 組込関数・命令の名前 (nameKey で正規化済み)。同じ名前の SUB / FUNCTION は構文の誤りにする。 */
  reserved?: ReadonlySet<string>;
  /** 組込関数の省略できない引数の数 (nameKey で正規化した名前 -> 数)。足りなければ読み込みで誤りにする。 */
  minArgs?: ReadonlyMap<string, number>;
};

export function parse(src: string, opts: ParseOptions = {}): Program {
  return new Parser(tokenize(src), opts).parseProgram();
}

class Parser {
  private toks: Token[];
  private pos = 0;
  /** いま解析している FUNCTION の名前 (正規化済み)。 */
  private curFunc: string | null = null;

  private reserved: ReadonlySet<string>;
  private minArgs: ReadonlyMap<string, number>;

  constructor(toks: Token[], opts: ParseOptions) {
    this.toks = toks;
    this.reserved = opts.reserved ?? new Set();
    this.minArgs = opts.minArgs ?? new Map();
  }

  /**
   * 組込関数の呼び出しで、省略できない引数が欠けていれば誤りにする。
   * 一太郎は読み込みのときに「引数の数に誤りがあります」で止まる (np21nt: PROBE4 の Mid("abc", 2) は、
   * 実行し直しても同じ行で止まり、続きから始まらなかった)。
   */
  private call(name: string, key: string, args: Arg[], line: number): Extract<Stmt, { k: "call" }> {
    const min = this.minArgs.get(key) ?? 0;
    for (let i = 0; i < min; i++) {
      const a = args[i];
      if (!a || (a.k === "pos" && a.expr === null)) throw new ParseError(`引数の数に誤りがあります: ${name}`, line);
    }
    return { k: "call", name, key, args, line };
  }

  // ---- token helpers ----
  private get tok(): Token {
    return this.toks[this.pos];
  }
  private la(k: number): Token {
    return this.toks[Math.min(this.pos + k, this.toks.length - 1)];
  }
  private next(): Token {
    const t = this.toks[this.pos];
    if (this.pos < this.toks.length - 1) this.pos++;
    return t;
  }
  private isKw(key: string, t: Token = this.tok): boolean {
    return t.t === "kw" && t.key === key;
  }
  private isOp(v: string, t: Token = this.tok): boolean {
    return t.t === "op" && t.v === v;
  }
  private atEol(t: Token = this.tok): boolean {
    return t.t === "nl" || t.t === "eof";
  }
  private atEnd(word: string): boolean {
    return this.isKw("end") && this.la(1).t === "kw" && (this.la(1) as { key: string }).key === word;
  }
  /** 単独の END。IF/SELECT/SUB/FUNCTION の終わりとしても使われている (SIDENOTE.TXT, WALLPAPR.TXT)。 */
  private atBareEnd(): boolean {
    return this.isKw("end") && this.atEol(this.la(1));
  }
  /** `END word` か単独の `END` を読み飛ばす。 */
  private closeBlock(word: string): void {
    if (this.atEnd(word)) {
      this.next();
      this.next();
    } else if (this.atBareEnd()) {
      this.next();
    } else {
      throw this.err(`END ${word.toUpperCase()} が必要です`);
    }
  }
  private err(msg: string, t: Token = this.tok): ParseError {
    return new ParseError(`${msg} (${describe(t)})`, t.line);
  }
  private expectKw(key: string): void {
    if (!this.isKw(key)) throw this.err(`${key.toUpperCase()} が必要です`);
    this.next();
  }
  private expectOp(v: string): void {
    if (!this.isOp(v)) throw this.err(`'${v}' が必要です`);
    this.next();
  }
  private expectEol(): void {
    if (!this.atEol()) throw this.err("文の終わりが必要です");
    if (this.tok.t === "nl") this.next();
  }
  private skipNl(): void {
    while (this.tok.t === "nl") this.next();
  }

  // ---- program ----
  parseProgram(): Program {
    const main: Stmt[] = [];
    const procs = new Map<string, Proc>();
    for (;;) {
      this.skipNl();
      if (this.tok.t === "eof") break;
      if (this.isKw("sub") || this.isKw("function") || (this.isKw("private") && (this.isKw("sub", this.la(1)) || this.isKw("function", this.la(1))))) {
        const p = this.parseProc();
        if (procs.has(p.key)) throw new ParseError(`名前が重複しています: ${p.name}`, p.line);
        procs.set(p.key, p);
        continue;
      }
      main.push(this.parseStatement());
      this.expectEol();
    }
    return { main, procs };
  }

  private parseProc(): Proc {
    if (this.isKw("private")) this.next();
    const line = this.tok.line;
    const kind = this.isKw("sub") ? "sub" : "function";
    this.next();
    const nameTok = this.next();
    if (nameTok.t !== "ident") throw this.err("サブルーチン名が必要です", nameTok);
    // 一太郎では、組込関数と同じ名前の関数の定義は読み込みで構文の誤りになる (PROBE5 N01)
    if (this.reserved.has(nameTok.key)) throw this.err(`組込関数と同じ名前は使えません: ${nameTok.name}`, nameTok);
    const params: Extract<Expr, { k: "var" }>[] = [];
    const paren = this.isOp("(");
    if (paren) this.next();
    while (!this.atEol() && !(paren && this.isOp(")"))) {
      const t = this.next();
      if (t.t !== "var") throw this.err("仮引数には変数が必要です", t);
      params.push({ k: "var", scope: t.scope, name: t.name, key: t.key });
      if (this.isOp(",")) this.next();
      else break;
    }
    if (paren) this.expectOp(")");
    this.expectEol();
    this.curFunc = kind === "function" ? nameTok.key : null;
    const body = this.parseBlock(() => this.atEnd(kind) || this.atBareEnd());
    this.curFunc = null;
    this.closeBlock(kind);
    this.expectEol();
    return { kind, name: nameTok.name, key: nameTok.key, params, body, line };
  }

  private parseBlock(stop: () => boolean): Stmt[] {
    const body: Stmt[] = [];
    for (;;) {
      this.skipNl();
      if (this.tok.t === "eof") throw this.err("ブロックが閉じられていません");
      if (stop()) return body;
      body.push(this.parseStatement());
      this.expectEol();
    }
  }

  // ---- statements ----
  private parseStatement(): Stmt {
    const t = this.tok;
    const line = t.line;
    if (t.t === "kw") {
      switch (t.key) {
        case "if":
          return this.parseIf();
        case "select":
          return this.parseSelect();
        case "for":
          return this.parseFor();
        case "foreach":
          return this.parseForeach();
        case "do":
          return this.parseDo();
        case "exit": {
          this.next();
          const w = this.tok;
          if (w.t === "kw" && ["do", "for", "foreach", "sub", "function"].includes(w.key)) {
            this.next();
            return { k: "exit", what: w.key as LoopKind | "sub" | "function", line };
          }
          throw this.err("EXIT の後に DO/FOR/FOREACH/SUB/FUNCTION が必要です");
        }
        case "continue": {
          this.next();
          const w = this.tok;
          if (w.t === "kw" && ["do", "for", "foreach"].includes(w.key)) {
            this.next();
            return { k: "continue", what: w.key as LoopKind, line };
          }
          throw this.err("CONTINUE の後に DO/FOR/FOREACH が必要です");
        }
        case "stop":
          this.next();
          return { k: "stop", line };
        case "end":
          if (this.atEol(this.la(1))) {
            this.next();
            return { k: "end", line };
          }
          throw this.err("対応しない END です");
        case "call": {
          this.next();
          const nt = this.next();
          if (nt.t !== "ident") throw this.err("CALL の後に名前が必要です", nt);
          return this.call(nt.name, nt.key, this.parseStmtArgs(), line);
        }
        case "let":
          this.next();
          return this.parseAssign();
      }
      throw this.err("ここに書けない語です");
    }
    if (t.t === "var") return this.parseAssign();
    if (t.t === "ident") {
      if (this.isOp("=", this.la(1))) return this.parseAssign();
      this.next();
      return this.call(t.name, t.key, this.parseStmtArgs(), line);
    }
    throw this.err("文として解釈できません");
  }

  private parseAssign(): Stmt {
    const line = this.tok.line;
    const targets: LValue[] = [this.parseLValue()];
    while (this.isOp(",")) {
      this.next();
      targets.push(this.parseLValue());
    }
    this.expectOp("=");
    return { k: "assign", targets, e: this.parseExpr(), line };
  }

  private parseLValue(): LValue {
    const t = this.next();
    // 関数の戻り値への代入 (`$a(1), 関数名 = x` の形がある: JELIZA.TXT)
    if (t.t === "ident") return { k: "result", name: t.name, key: t.key };
    if (t.t !== "var") throw this.err("代入先には変数が必要です", t);
    let lv: LValue = { k: "var", scope: t.scope, name: t.name, key: t.key };
    while (this.isOp("(")) {
      this.next();
      const args = this.parseExprList(")");
      this.expectOp(")");
      lv = { k: "index", target: lv, args };
    }
    return lv;
  }

  /** 文としての呼び出しの引数: `f a, b` / `f(a, b)` / `f (a) + 1, b` / `f` */
  private parseStmtArgs(): Arg[] {
    if (this.atEol() || this.isKw("else")) return [];
    if (this.isOp("(")) {
      const save = this.pos;
      try {
        this.next();
        const args = this.parseArgList(")");
        this.expectOp(")");
        if (this.atEol() || this.isKw("else")) return args;
      } catch (e) {
        if (!(e instanceof ParseError)) throw e;
      }
      this.pos = save;
    }
    return this.parseArgList(null);
  }

  private parseArgList(close: string | null): Arg[] {
    const atStop = () => (close ? this.isOp(close) : this.atEol() || this.isKw("else"));
    const args: Arg[] = [];
    if (atStop()) return args;
    for (;;) {
      if (this.isOp(",") || atStop()) {
        args.push({ k: "pos", expr: null });
      } else if (this.tok.t === "named") {
        const nt = this.next() as Extract<Token, { t: "named" }>;
        this.expectOp("=");
        args.push({ k: "named", name: nt.name, key: nt.key, expr: this.parseExpr() });
      } else {
        args.push({ k: "pos", expr: this.parseExpr() });
      }
      if (this.isOp(",")) {
        this.next();
        continue;
      }
      return args;
    }
  }

  private parseExprList(close: string): Expr[] {
    const out: Expr[] = [];
    if (this.isOp(close)) return out;
    for (;;) {
      out.push(this.parseExpr());
      if (!this.isOp(",")) return out;
      this.next();
    }
  }

  private parseIf(): Stmt {
    const line = this.tok.line;
    this.next();
    const cond = this.parseExpr();
    if (this.isKw("then")) this.next();
    if (!this.atEol()) {
      // 1 行 IF: IF c THEN 文 [ELSE 文]
      const s = this.parseStatement();
      let els: Stmt[] | null = null;
      if (this.isKw("else")) {
        this.next();
        els = [this.parseStatement()];
      }
      return { k: "if", branches: [{ cond, body: [s] }], else: els, line };
    }
    this.expectEol();
    const stop = () => this.isKw("elseif") || this.isKw("else") || this.atEnd("if") || this.atBareEnd();
    const branches = [{ cond, body: this.parseBlock(stop) }];
    let els: Stmt[] | null = null;
    while (this.isKw("elseif")) {
      this.next();
      const c = this.parseExpr();
      if (this.isKw("then")) this.next();
      this.expectEol();
      branches.push({ cond: c, body: this.parseBlock(stop) });
    }
    if (this.isKw("else")) {
      this.next();
      this.expectEol();
      els = this.parseBlock(() => this.atEnd("if") || this.atBareEnd());
    }
    this.closeBlock("if");
    return { k: "if", branches, else: els, line };
  }

  private parseSelect(): Stmt {
    const line = this.tok.line;
    this.next();
    this.expectKw("case");
    const e = this.parseExpr();
    this.expectEol();
    const stop = () => this.isKw("case") || this.atEnd("select") || this.atBareEnd();
    const pre = this.parseBlock(stop);
    if (pre.length > 0) throw new ParseError("SELECT CASE と最初の CASE の間に文があります", pre[0].line);
    const cases: { items: CaseItem[]; body: Stmt[] }[] = [];
    let els: Stmt[] | null = null;
    while (this.isKw("case")) {
      this.next();
      if (this.isKw("else")) {
        this.next();
        this.expectEol();
        els = this.parseBlock(stop);
        continue;
      }
      const items: CaseItem[] = [];
      for (;;) {
        if (this.isKw("is")) {
          this.next();
          const opTok = this.next();
          const op = opTok.t === "op" ? CMP_OPS[opTok.v] : undefined;
          if (!op || op === "like" || op === "in") throw this.err("CASE IS の後に比較演算子が必要です", opTok);
          items.push({ k: "is", op: op as "=" | "<>" | "<" | ">" | "<=" | ">=", e: this.parseExpr() });
        } else {
          const lo = this.parseExpr();
          if (this.isKw("to")) {
            this.next();
            items.push({ k: "range", lo, hi: this.parseExpr() });
          } else {
            items.push({ k: "value", e: lo });
          }
        }
        if (!this.isOp(",")) break;
        this.next();
      }
      this.expectEol();
      cases.push({ items, body: this.parseBlock(stop) });
    }
    this.closeBlock("select");
    return { k: "select", e, cases, else: els, line };
  }

  private parseFor(): Stmt {
    const line = this.tok.line;
    this.next();
    const v = this.parseLValue();
    this.expectOp("=");
    const from = this.parseExpr();
    this.expectKw("to");
    const to = this.parseExpr();
    let step: Expr | null = null;
    if (this.isKw("step")) {
      this.next();
      step = this.parseExpr();
    }
    this.expectEol();
    const body = this.parseBlock(() => this.isKw("next"));
    this.next();
    this.skipNextVar();
    return { k: "for", v, from, to, step, body, line };
  }

  private parseForeach(): Stmt {
    const line = this.tok.line;
    this.next();
    const v = this.parseLValue();
    this.expectKw("in");
    const e = this.parseExpr();
    this.expectEol();
    const body = this.parseBlock(() => this.isKw("next"));
    this.next();
    this.skipNextVar();
    return { k: "foreach", v, e, body, line };
  }

  /** `NEXT %i` の変数部分は読み捨てる。 */
  private skipNextVar(): void {
    if (this.tok.t === "var") this.parseLValue();
  }

  private parseDo(): Stmt {
    const line = this.tok.line;
    this.next();
    const pre = this.parseLoopCond();
    this.expectEol();
    const body = this.parseBlock(() => this.isKw("loop"));
    this.next();
    const post = this.parseLoopCond();
    return { k: "do", pre, post, body, line };
  }

  private parseLoopCond(): { until: boolean; e: Expr } | null {
    if (this.isKw("while") || this.isKw("until")) {
      const until = this.isKw("until");
      this.next();
      return { until, e: this.parseExpr() };
    }
    return null;
  }

  // ---- expressions ----
  parseExpr(): Expr {
    return this.parseOr();
  }

  private parseOr(): Expr {
    let l = this.parseAnd();
    while (this.isKw("or")) {
      this.next();
      l = { k: "binary", op: "or", l, r: this.parseAnd() };
    }
    return l;
  }

  private parseAnd(): Expr {
    let l = this.parseNot();
    while (this.isKw("and")) {
      this.next();
      l = { k: "binary", op: "and", l, r: this.parseNot() };
    }
    return l;
  }

  private parseNot(): Expr {
    if (this.isKw("not")) {
      this.next();
      return { k: "unary", op: "not", e: this.parseNot() };
    }
    return this.parseCmp();
  }

  private parseCmp(): Expr {
    let l = this.parseConcat();
    for (;;) {
      const t = this.tok;
      let op: BinOp | undefined;
      if (t.t === "op") op = CMP_OPS[t.v];
      else if (this.isKw("like")) op = "like";
      else if (this.isKw("in")) op = "in";
      if (!op) return l;
      this.next();
      l = { k: "binary", op, l, r: this.parseConcat() };
    }
  }

  private parseConcat(): Expr {
    let l = this.parseAdd();
    while (this.isOp("&")) {
      this.next();
      l = { k: "binary", op: "&", l, r: this.parseAdd() };
    }
    return l;
  }

  private parseAdd(): Expr {
    let l = this.parseMod();
    while (this.isOp("+") || this.isOp("-")) {
      const op = (this.next() as { v: string }).v as "+" | "-";
      l = { k: "binary", op, l, r: this.parseMod() };
    }
    return l;
  }

  private parseMod(): Expr {
    let l = this.parseIdiv();
    while (this.isKw("mod")) {
      this.next();
      l = { k: "binary", op: "mod", l, r: this.parseIdiv() };
    }
    return l;
  }

  private parseIdiv(): Expr {
    let l = this.parseMul();
    while (this.isKw("div")) {
      this.next();
      l = { k: "binary", op: "div", l, r: this.parseMul() };
    }
    return l;
  }

  private parseMul(): Expr {
    let l = this.parseNeg();
    while (this.isOp("*") || this.isOp("/")) {
      const op = (this.next() as { v: string }).v as "*" | "/";
      l = { k: "binary", op, l, r: this.parseNeg() };
    }
    return l;
  }

  private parseNeg(): Expr {
    if (this.isOp("-")) {
      this.next();
      return { k: "unary", op: "-", e: this.parseNeg() };
    }
    if (this.isOp("+")) {
      this.next();
      return this.parseNeg();
    }
    return this.parsePow();
  }

  private parsePow(): Expr {
    let l = this.parsePostfix();
    while (this.isOp("^")) {
      this.next();
      // 右辺は単項マイナスを許す (2^-1)
      const r = this.isOp("-") ? (this.next(), { k: "unary" as const, op: "-" as const, e: this.parsePostfix() }) : this.parsePostfix();
      l = { k: "binary", op: "^", l, r };
    }
    return l;
  }

  private parsePostfix(): Expr {
    let e = this.parsePrimary();
    while (this.isOp("(") && (e.k === "var" || e.k === "index" || e.k === "call")) {
      this.next();
      const args = this.parseExprList(")");
      this.expectOp(")");
      e = { k: "index", target: e, args };
    }
    return e;
  }

  private parsePrimary(): Expr {
    const t = this.tok;
    switch (t.t) {
      case "num":
        this.next();
        return { k: "num", v: t.v };
      case "str":
        this.next();
        return { k: "str", v: t.v };
      case "var":
        this.next();
        return { k: "var", scope: t.scope, name: t.name, key: t.key };
      case "ident": {
        // 関数の中でその関数名をかっこなしで読むと文法の誤り (np21nt: 読み込みで「構文に誤りがあります」)
        if (t.key === this.curFunc && !this.isOp("(", this.la(1))) throw this.err("関数の中では関数名を値として読めません", t);
        this.next();
        let args: Arg[] = [];
        if (this.isOp("(")) {
          this.next();
          args = this.parseArgList(")");
          this.expectOp(")");
        }
        return this.call(t.name, t.key, args, t.line);
      }
      case "kw":
        if (t.key === "if" && this.isOp("(", this.la(1))) {
          // 式中の IF(条件, 真の値, 偽の値) (CRT_MODE.TXT, PAYMENT.TXT)
          this.next();
          this.next();
          const args = this.parseArgList(")");
          this.expectOp(")");
          return { k: "call", name: "IF", key: "if", args, line: t.line };
        }
        if (t.key === "true" || t.key === "on") {
          this.next();
          return { k: "bool", v: true };
        }
        if (t.key === "false" || t.key === "off") {
          this.next();
          return { k: "bool", v: false };
        }
        if (t.key === "nil") {
          this.next();
          return { k: "nil" };
        }
        break;
      case "op":
        if (t.v === "(") {
          this.next();
          const e = this.parseExpr();
          this.expectOp(")");
          return e;
        }
        if (t.v === "{") return this.parseArrayLit();
        break;
    }
    throw this.err("式が必要です");
  }

  private parseArrayLit(): Expr {
    this.next(); // {
    const items: (Expr | null)[] = [];
    this.skipNl();
    if (this.isOp("}")) {
      this.next();
      return { k: "array", items };
    }
    for (;;) {
      this.skipNl();
      if (this.isOp(",") || this.isOp("}")) items.push(null);
      else items.push(this.parseExpr());
      this.skipNl();
      if (this.isOp(",")) {
        this.next();
        continue;
      }
      this.expectOp("}");
      return { k: "array", items };
    }
  }
}

function describe(t: Token): string {
  switch (t.t) {
    case "nl":
      return "行末";
    case "eof":
      return "ファイル末";
    case "num":
      return String(t.v);
    case "str":
      return JSON.stringify(t.v);
    case "var":
      return t.scope + t.name;
    case "ident":
    case "named":
      return t.name;
    case "kw":
      return t.key.toUpperCase();
    case "op":
      return t.v;
  }
}
