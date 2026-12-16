// MACNAME.LST (登録マクロ名とファイル名の対応表) の読み方と、マクロの探し方。
// ファイルの読み方はホストごとに違うので、readFile として受け取る。

import { parseOptions } from "./builtins/index.ts";
import { nameKey } from "./names.ts";
import { parse } from "./parser.ts";
import type { MacroSource } from "./session.ts";
import { decodeSjisText } from "./sjis.ts";

export type MacroEntry = { file: string; name: string; caption: string };

/** MACNAME.LST の中身を読む。行の形: `  1 INTRO.TXT    マクロ紹介    まず最初に…` */
export function parseMacroList(text: string): MacroEntry[] {
  const out: MacroEntry[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*\d+\s+(\S+\.\S+)\s+(\S+)\s*(.*)$/.exec(line);
    if (m) out.push({ file: m[1], name: m[2], caption: m[3].trim() });
  }
  return out;
}

/** マクロのソース (SJIS) を構文解析する。 */
export function parseMacroSource(file: string, bytes: Uint8Array): MacroSource {
  return { name: file.toUpperCase(), program: parse(decodeSjisText(bytes), parseOptions()) };
}

/**
 * 登録マクロ名・ファイル名 (拡張子は省略可) のどちらでも探す。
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
