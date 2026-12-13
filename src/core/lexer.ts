// PlayRite の字句解析。
//  - コメント: `!!` から行末、`REM` (語として現れたら行末まで)
//  - 行継続: 行末の `\\`
//  - 文字列: "..." または '...'
//  - 数値: 10 進 / 小数 / 指数、`&H..` (16 進)、`&O..` (8 進)
//  - 変数: `$名前` (グローバル)、`%名前` (ローカル)。記号と名前の間の空白を許す
//  - 名前付き引数: `.名前`
//  - 識別子の末尾に `?` を許す (`LoadDocument?`)

import { isIdentPart, isIdentStart, nameKey, normalizeCodeChar } from "./names.ts";

export const RESERVED = new Set([
  "and", "call", "case", "continue", "div", "do", "else", "elseif", "end", "exit", "false",
  "for", "foreach", "function", "if", "in", "is", "let", "like", "loop", "mat", "mod", "next",
  "nil", "not", "off", "on", "or", "private", "rem", "select", "step", "stop", "sub", "text",
  "then", "to", "true", "until", "while",
]);

export type Token =
  | { t: "nl"; line: number }
  | { t: "eof"; line: number }
  | { t: "num"; v: number; line: number }
  | { t: "str"; v: string; line: number }
  | { t: "var"; scope: "$" | "%"; name: string; key: string; line: number }
  | { t: "ident"; name: string; key: string; line: number }
  | { t: "kw"; key: string; line: number }
  | { t: "named"; name: string; key: string; line: number }
  | { t: "op"; v: string; line: number };

export class LexError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(`${line}行: ${message}`);
    this.line = line;
  }
}

const OPS2 = ["<>", "><", "<=", "=<", ">=", "=>"];
const OPS1 = "=<>+-*/^&(){},";

export function tokenize(src: string): Token[] {
  const toks: Token[] = [];
  const chars = Array.from(src);
  let i = 0;
  let line = 1;
  const n = chars.length;

  const peek = (k = 0): string => {
    const c = chars[i + k];
    return c === undefined ? "" : normalizeCodeChar(c);
  };

  const skipToEol = (): void => {
    while (i < n && chars[i] !== "\n") i++;
  };

  const pushNl = (): void => {
    const last = toks[toks.length - 1];
    if (last && last.t !== "nl") toks.push({ t: "nl", line });
  };

  while (i < n) {
    const raw = chars[i];
    const c = normalizeCodeChar(raw);

    if (raw === "\n") {
      pushNl();
      line++;
      i++;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r" || c === "\f" || raw === "\x1a") {
      i++;
      continue;
    }
    if (c === "!" && peek(1) === "!") {
      skipToEol();
      continue;
    }
    if (c === "\\") {
      if (peek(1) === "\\") {
        // 行継続: 後ろが空白・コメントだけなら改行ごと読み飛ばす。
        // 行の途中に現れた場合は空白として扱う (MAIL2.TXT に `&%date&\\"日"` がある)。
        i += 2;
        let k = i;
        while (k < n && (chars[k] === " " || chars[k] === "\t" || chars[k] === "\r")) k++;
        const atComment = normalizeCodeChar(chars[k] ?? "") === "!" && normalizeCodeChar(chars[k + 1] ?? "") === "!";
        if (k >= n || chars[k] === "\n" || atComment) {
          i = k;
          skipToEol();
          if (i < n) {
            i++; // '\n'
            line++;
          }
        }
        continue;
      }
      throw new LexError("不正な文字 \\", line);
    }
    if (c === '"' || c === "'") {
      // 全角の引用符 (” “ ＂) も半角と同じ区切り記号として扱う。開きと閉じが違ってもよい
      // (BUGS.TXT に `"…”`、SOUMU.TXT に `”…"` がある。コーパスでは全角引用符が
      // 文字列の中身として使われている例は無い)。
      const q = c;
      i++;
      let s = "";
      while (i < n && chars[i] !== "\n") {
        const d = chars[i];
        if (normalizeCodeChar(d) === q) break;
        s += d;
        i++;
      }
      if (i >= n || chars[i] === "\n") throw new LexError("文字列が閉じられていません", line);
      i++;
      toks.push({ t: "str", v: s, line });
      continue;
    }
    // 数値
    if (isDigit(c) || (c === "." && isDigit(peek(1)))) {
      let s = "";
      while (isDigit(peek())) s += normalizeCodeChar(chars[i++]);
      if (peek() === "." && isDigit(peek(1))) {
        s += ".";
        i++;
        while (isDigit(peek())) s += normalizeCodeChar(chars[i++]);
      }
      if ((peek() === "e" || peek() === "E") && (isDigit(peek(1)) || ((peek(1) === "+" || peek(1) === "-") && isDigit(peek(2))))) {
        s += "e";
        i++;
        if (peek() === "+" || peek() === "-") s += normalizeCodeChar(chars[i++]);
        while (isDigit(peek())) s += normalizeCodeChar(chars[i++]);
      }
      toks.push({ t: "num", v: Number(s), line });
      continue;
    }
    if (c === "&" && (peek(1) === "H" || peek(1) === "h" || peek(1) === "O" || peek(1) === "o")) {
      const radix = peek(1).toLowerCase() === "h" ? 16 : 8;
      const re = radix === 16 ? /[0-9a-fA-F]/ : /[0-7]/;
      let k = 2;
      let s = "";
      while (re.test(peek(k))) s += peek(k++);
      if (s.length > 0 && !isIdentPart(peek(k) || " ")) {
        i += k;
        let v = parseInt(s, radix);
        // 16 進は 32 ビット符号付きとして扱う (&HFFFFFFFF = -1)
        if (radix === 16 && v > 0x7fffffff) v = v - 0x100000000;
        toks.push({ t: "num", v, line });
        continue;
      }
    }
    if (c === "$" || c === "%") {
      let k = 1;
      while (peek(k) === " " || peek(k) === "\t") k++;
      if (isIdentStart(peek(k))) {
        i += k;
        let name = "";
        while (i < n && isIdentPart(normalizeCodeChar(chars[i]))) name += normalizeCodeChar(chars[i++]);
        toks.push({ t: "var", scope: c, name, key: nameKey(name), line });
        continue;
      }
      throw new LexError(`変数名がありません: ${c}`, line);
    }
    if (c === "." && isIdentStart(peek(1))) {
      i++;
      let name = "";
      while (i < n && isIdentPart(normalizeCodeChar(chars[i]))) name += normalizeCodeChar(chars[i++]);
      toks.push({ t: "named", name, key: nameKey(name), line });
      continue;
    }
    if (isIdentStart(c)) {
      let name = "";
      while (i < n && isIdentPart(normalizeCodeChar(chars[i]))) name += normalizeCodeChar(chars[i++]);
      if (peek() === "?") {
        name += "?";
        i++;
      }
      const key = nameKey(name);
      if (key === "rem") {
        skipToEol();
        continue;
      }
      if (RESERVED.has(key)) toks.push({ t: "kw", key, line });
      else toks.push({ t: "ident", name, key, line });
      continue;
    }
    const two = c + peek(1);
    if (OPS2.includes(two)) {
      toks.push({ t: "op", v: two, line });
      i += 2;
      continue;
    }
    if (OPS1.includes(c)) {
      toks.push({ t: "op", v: c, line });
      i++;
      continue;
    }
    throw new LexError(`不正な文字 ${JSON.stringify(raw)}`, line);
  }
  pushNl();
  toks.push({ t: "eof", line });
  return toks;
}

function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}
