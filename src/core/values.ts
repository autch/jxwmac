// PlayRite の値と型変換。
//
// 型: 数値・文字列・論理値・NIL・配列 (連想配列) と、ダイアログ/メニューのハンドル。
// 配列は値として扱う (代入・値渡しで複製する)。

import { PRError } from "./errors.ts";
import { sjisCode } from "./sjis.ts";

export type Key = number | string;

/**
 * 配列 (連想配列)。添字は数値か文字列。
 * 文字列の添字は大文字小文字・全角半角を区別しない (`%GOF("ﾏｸﾛ")` で "マクロ" を引く例がある)。
 * 数字だけの文字列と数値は別の添字 (np21nt: `%n("1")` は `%n(1)` で引けない)。
 */
export class PRArray {
  /** 正規化した添字 -> [元の添字, 値] */
  readonly m = new Map<Key, [Key, Value]>();
  /** {…} で作った配列。数字の文字列の添字で数値の添字の要素を読める (readElement) */
  literal = false;

  static from(items: Value[]): PRArray {
    const a = new PRArray();
    items.forEach((v, i) => a.set(i + 1, v));
    return a;
  }

  static fromRecord(rec: Record<string, Value>): PRArray {
    const a = new PRArray();
    for (const [k, v] of Object.entries(rec)) a.set(k, v);
    return a;
  }

  get size(): number {
    return this.m.size;
  }

  get(k: Key): Value | undefined {
    return this.m.get(normKey(k))?.[1];
  }

  set(k: Key, v: Value): void {
    const nk = normKey(k);
    const cur = this.m.get(nk);
    if (cur) cur[1] = v;
    else this.m.set(nk, [k, v]);
  }

  has(k: Key): boolean {
    return this.m.has(normKey(k));
  }

  delete(k: Key): boolean {
    return this.m.delete(normKey(k));
  }

  values(): Value[] {
    return [...this.m.values()].map((e) => e[1]);
  }

  keys(): Key[] {
    return [...this.m.values()].map((e) => e[0]);
  }

  entries(): [Key, Value][] {
    return [...this.m.values()].map((e) => [e[0], e[1]]);
  }

  clone(): PRArray {
    const a = new PRArray();
    a.literal = this.literal;
    for (const [nk, [k, v]] of this.m) a.m.set(nk, [k, copyValue(v)]);
    return a;
  }
}

/** ダイアログ・メニュー変数の中身。 */
export class Handle {
  readonly kind: "dialog" | "menu";
  readonly data: unknown;
  constructor(kind: "dialog" | "menu", data: unknown) {
    this.kind = kind;
    this.data = data;
  }
}

export type Value = number | string | boolean | null | PRArray | Handle;

function normKey(k: Key): Key {
  if (typeof k === "number") return k;
  return k.normalize("NFKC").toLowerCase();
}

/**
 * 配列の要素を読む。{…} で作った配列は、文字列の添字で見つからなければ、先頭の数字 (前の空白は読み飛ばす。
 * 全角も) を数値の添字として引く。数字のあとの文字は無視する (実機: PROBE8 W01〜W06、PROBE10 W09〜W14。
 * "2" "２" "02" " 2" "2z" "2 " "2.0" "2.9" で 2 番目を読める。"+2" と "" は読めない)。
 * 要素の代入で作った配列では引けない (W04: %n(2) = 5 のあとの %n("2") は 216)。
 * 文字列の添字で書いた要素は、数値の添字とは別になる (W07、np21nt: A06)。
 */
export function readElement(arr: PRArray, k: Key): Value | undefined {
  const v = arr.get(k);
  if (v !== undefined || typeof k !== "string" || !arr.literal) return v;
  const m = /^\s*([0-9]+)/.exec(k.normalize("NFKC"));
  return m ? arr.get(Number(m[1])) : undefined;
}

export function toKey(v: Value): Key {
  if (typeof v === "number") return v;
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null) throw new PRError(216);
  throw new PRError(212);
}

export function copyValue(v: Value): Value {
  return v instanceof PRArray ? v.clone() : v;
}

export function typeName(v: Value): string {
  if (v === null) return "NIL";
  if (typeof v === "number") return "数値";
  if (typeof v === "string") return "文字列";
  if (typeof v === "boolean") return "論理値";
  if (v instanceof PRArray) return "配列";
  return v.kind === "dialog" ? "ダイアログ" : "メニュー";
}

/** 数値として読める文字列か。前後の空白を許す。 */
function parseNumber(s: string): number | undefined {
  const t = s.normalize("NFKC").trim();
  if (t === "") return undefined;
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return Number(t);
  if (/^&h[0-9a-f]+$/i.test(t)) return parseInt(t.slice(2), 16);
  return undefined;
}

export function toNumber(v: Value): number {
  if (typeof v === "number") return v;
  if (v === null) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    if (v.trim() === "") return 0;
    const n = parseNumber(v);
    if (n === undefined) throw new PRError(212, `数値ではありません: ${JSON.stringify(v)}`);
    return n;
  }
  throw new PRError(212, `${typeName(v)}は数値として使えません`);
}

/**
 * 演算子で使うときの数値。文字列は先頭の数値部分を読み、読めなければ 0
 * (np21nt: `"a" + 1 = 1`、`"a" * 2 = 0`、`"abc" > 10` は FALSE、`" " = 0` は TRUE、`"12z" + 1 = 13`)。
 * C の atof と違い、先頭の空白は読み飛ばさず、`&H` の 16 進も読まない (np21nt: PROBE4 T03 `" 12 " + 1 = 1`、
 * T05 `"&h10" + 0 = 0`)。全角の数字は読む (T06)。
 */
export function arithNumber(v: Value): number {
  if (typeof v !== "string") return toNumber(v);
  const m = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(v.normalize("NFKC"));
  return m ? Number(m[0]) : 0;
}

export function toInt(v: Value): number {
  return Math.trunc(toNumber(v));
}

/**
 * 数値を文字列にする。C の printf("%.15g") と同じ形 (np21nt: 1/3 は "0.333333333333333"、
 * 1/1024/1024 は "9.5367431640625e-007" で、指数は小文字の e と 3 桁)。
 */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) throw new PRError(232);
  if (n === 0) return "0";
  const [m, e] = n.toExponential(14).split("e");
  const exp = Number(e);
  if (exp < -4 || exp >= 15) {
    const mant = m.includes(".") ? m.replace(/0+$/, "").replace(/\.$/, "") : m;
    return `${mant}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(3, "0")}`;
  }
  const f = n.toFixed(14 - exp);
  return f.includes(".") ? f.replace(/0+$/, "").replace(/\.$/, "") : f;
}

export function toStr(v: Value): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return formatNumber(v);
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  throw new PRError(212, `${typeName(v)}は文字列として使えません`);
}

export function truthy(v: Value): boolean {
  if (typeof v === "boolean") return v;
  if (v === null) return false;
  if (typeof v === "number") return v !== 0;
  // 空でない文字列は、"0" でも真 (np21nt: PROBE4 T19 `IF("0", 1, 2) = 1`、T20 `IF("", 1, 2) = 2`)
  if (typeof v === "string") return v !== "";
  return true;
}

/** SJIS のコード順で文字列を比較する。 */
export function compareStrings(a: string, b: string): number {
  const ca = Array.from(a);
  const cb = Array.from(b);
  const n = Math.min(ca.length, cb.length);
  for (let i = 0; i < n; i++) {
    if (ca[i] === cb[i]) continue;
    const x = sjisCode(ca[i]) ?? 0x10000 + ca[i].codePointAt(0)!;
    const y = sjisCode(cb[i]) ?? 0x10000 + cb[i].codePointAt(0)!;
    return x < y ? -1 : 1;
  }
  return ca.length - cb.length === 0 ? 0 : ca.length < cb.length ? -1 : 1;
}

/**
 * 比較。NIL は相手の型の「空」の値として扱う ("" / 0 / FALSE)。
 * (MUSIC.TXT は Mid の結果 "" を `= nil` で判定している)
 * 空文字列も NIL と同じに扱う (np21nt: `"" = 0` は TRUE)。
 * 数値と文字列は、文字列を atof と同じく数値に読んで (読めなければ 0) 数値で比較する。
 * 論理値と文字列は、空でない文字列を TRUE として比較する。
 */
export function compare(a: Value, b: Value): number {
  if (a === "") a = null;
  if (b === "") b = null;
  if (a === null && b === null) return 0;
  if (a === null) return typeof b === "string" ? -1 : emptyOf(b) === null ? -1 : compare(emptyOf(b), b);
  if (b === null) return typeof a === "string" ? 1 : emptyOf(a) === null ? 1 : compare(a, emptyOf(a));
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "boolean" || typeof b === "boolean") {
    // 論理値と文字列: 空でない文字列は TRUE (np21nt: `"0" = FALSE` は FALSE、`"TRUE" = TRUE` は TRUE)
    const x = (typeof a === "string" ? a !== "" : truthy(a)) ? 1 : 0;
    const y = (typeof b === "string" ? b !== "" : truthy(b)) ? 1 : 0;
    return x - y;
  }
  if (typeof a === "string" && typeof b === "string") return compareStrings(a, b);
  if (typeof a === "number" && typeof b === "string") {
    const n = arithNumber(b);
    return a < n ? -1 : a > n ? 1 : 0;
  }
  if (typeof a === "string" && typeof b === "number") return -compare(b, a);
  if (a instanceof PRArray && b instanceof PRArray) return arraysEqual(a, b) ? 0 : 1;
  return a === b ? 0 : 1;
}

function emptyOf(v: Value): Value {
  if (typeof v === "number") return 0;
  if (typeof v === "boolean") return false;
  if (typeof v === "string") return "";
  return null;
}

export function equals(a: Value, b: Value): boolean {
  if ((a === null && (b instanceof PRArray || b instanceof Handle)) || (b === null && (a instanceof PRArray || a instanceof Handle))) {
    return false;
  }
  return compare(a, b) === 0;
}

function arraysEqual(a: PRArray, b: PRArray): boolean {
  if (a.size !== b.size) return false;
  for (const [k, [, v]] of a.m) {
    const w = b.m.get(k);
    if (w === undefined || !equals(v, w[1])) return false;
  }
  return true;
}
