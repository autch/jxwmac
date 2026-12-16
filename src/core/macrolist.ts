// マクロの一覧の作り方と、マクロの探し方。ファイルの読み方はホストごとに違うので、関数で受け取る。
//
// 一太郎はマクロを単独のファイルとして扱わない (システムマクロは .MAC ファイルにある)。jxwmac が動かすのは、
// それをテキストに書き出したもの (*.TXT) だけなので、システムマクロの一覧 (CountMacros・GetMacroTag) と
// マクロ名での起動には、*.TXT の先頭に書かれたマクロ名と見出しを使う。
// 読み方はマクロユーティリティ (MACRO_UT.TXT) がテキストからマクロを登録するときと同じにする。

import { parseOptions } from "./builtins/index.ts";
import { nameKey } from "./names.ts";
import { parse } from "./parser.ts";
import type { MacroSource } from "./session.ts";
import { byteLength, decodeSjisText } from "./sjis.ts";

export type MacroEntry = { file: string; name: string; caption: string };

/** ヘッダを探す行数 */
const HEADER_LINES = 40;
/** マクロ名・見出しの長さ (バイト) */
const HEADER_BYTES = 31;

/** 括弧 (半角・全角) で囲まれた部分。無いか空なら null。31 バイトで切る。 */
function inParens(line: string): string | null {
  const m = /[(（]([^)）]*)[)）]/.exec(line);
  if (!m || m[1] === "") return null;
  let out = "";
  let n = 0;
  for (const ch of m[1]) {
    n += byteLength(ch);
    if (n > HEADER_BYTES) break;
    out += ch;
  }
  return out;
}

/**
 * マクロのソースの先頭 40 行から、マクロ名と見出しを読む。
 * 半角・大文字にそろえた行に「ﾏｸﾛ名」か「MACRONAME」があれば、その行の括弧の中がマクロ名
 * (「見出し」「TITLE」なら見出し)。最初に見つかった行だけを見る (括弧が無くても、その後の行は見ない)。
 *   例: `!!      MacroName(マクロ紹介)`  `!! 【見出し】（トランプ遊びのポーカー）`
 */
export function readMacroHeader(bytes: Uint8Array): { name: string | null; title: string | null } {
  // 先頭 40 行に足りる分だけ読む
  const lines = decodeSjisText(bytes.subarray(0, 16384)).split(/\r?\n/).slice(0, HEADER_LINES);
  let name: string | null | undefined;
  let title: string | null | undefined;
  for (const line of lines) {
    const key = line.normalize("NFKC").toUpperCase();
    if (name === undefined && (key.includes("マクロ名") || key.includes("MACRONAME"))) name = inParens(line);
    if (title === undefined && (key.includes("見出し") || key.includes("TITLE"))) title = inParens(line);
    if (name !== undefined && title !== undefined) break;
  }
  return { name: name ?? null, title: title ?? null };
}

/** 一覧を作るときに渡すファイル。stamp (更新日時と大きさなど) が同じ間は、ヘッダを読み直さない。 */
export type MacroFile = { file: string; stamp: string; read: () => Uint8Array | null };

/**
 * *.TXT からマクロの一覧を作る。マクロ名の書かれたものだけを、ファイル名の順に並べる
 * (マクロユーティリティの「おまかせモード」と同じく、マクロ名の無いテキストはマクロとみなさない)。
 */
export class MacroCatalog {
  private cache = new Map<string, { stamp: string; header: ReturnType<typeof readMacroHeader> }>();

  list(files: MacroFile[]): MacroEntry[] {
    const out: MacroEntry[] = [];
    const txt = files.filter((f) => /\.TXT$/i.test(f.file)).sort((a, b) => (a.file.toUpperCase() < b.file.toUpperCase() ? -1 : 1));
    for (const f of txt) {
      const key = f.file.toUpperCase();
      let c = this.cache.get(key);
      if (!c || c.stamp !== f.stamp) {
        const bytes = f.read();
        c = { stamp: f.stamp, header: bytes ? readMacroHeader(bytes) : { name: null, title: null } };
        this.cache.set(key, c);
      }
      const { name, title } = c.header;
      if (name) out.push({ file: f.file, name, caption: title ?? "" });
    }
    return out;
  }
}

/** マクロのソース (SJIS) を構文解析する。 */
export function parseMacroSource(file: string, bytes: Uint8Array): MacroSource {
  return { name: file.toUpperCase(), program: parse(decodeSjisText(bytes), parseOptions()) };
}

/**
 * マクロ名・ファイル名 (拡張子は省略可) のどちらでも探す。
 * readFile は、大文字小文字を区別せずにファイル名で探し、無ければ null を返す。
 */
export function macroLoader(
  list: () => MacroEntry[],
  readFile: (file: string) => Uint8Array | null,
): (name: string) => Promise<MacroSource | null> {
  return async (name: string) => {
    const key = nameKey(name.trim());
    const e = list().find((m) => nameKey(m.name) === key);
    const file = e?.file ?? (/\.\w+$/.test(name) ? name : `${name}.TXT`);
    const bytes = readFile(file);
    return bytes ? parseMacroSource(file, bytes) : null;
  };
}
