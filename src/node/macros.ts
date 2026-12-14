// マクロのソースを探して読み込む (Node)。
// マクロのディレクトリにある MACNAME.LST (登録マクロ名とファイル名の対応表) を使う。

import * as nfs from "node:fs";
import * as npath from "node:path";
import { nameKey } from "../core/names.ts";
import { builtinNames } from "../core/builtins/index.ts";
import { parse } from "../core/parser.ts";
import type { MacroSource } from "../core/session.ts";
import { decodeSjisText } from "../core/sjis.ts";

export type MacroEntry = { file: string; name: string; caption: string };

/** MACNAME.LST を読む。行の形: `  1 INTRO.TXT    マクロ紹介    まず最初に…` */
export function readMacroList(dir: string): MacroEntry[] {
  const p = findFile(dir, "MACNAME.LST");
  if (!p) return [];
  const text = decodeSjisText(nfs.readFileSync(p));
  const out: MacroEntry[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*\d+\s+(\S+\.\S+)\s+(\S+)\s*(.*)$/.exec(line);
    if (m) out.push({ file: m[1], name: m[2], caption: m[3].trim() });
  }
  return out;
}

/** 大文字小文字を区別しないでファイルを探す。 */
export function findFile(dir: string, name: string): string | null {
  let names: string[];
  try {
    names = nfs.readdirSync(dir);
  } catch {
    return null;
  }
  const hit = names.find((n) => n === name) ?? names.find((n) => n.toUpperCase() === name.toUpperCase());
  return hit ? npath.join(dir, hit) : null;
}

export function loadMacroFile(path: string): MacroSource {
  const src = decodeSjisText(nfs.readFileSync(path));
  return { name: npath.basename(path).toUpperCase(), program: parse(src, { reserved: builtinNames() }) };
}

/** 登録マクロ名・ファイル名 (拡張子は省略可) のどちらでも探す。 */
export function macroLoader(dir: string): (name: string) => Promise<MacroSource | null> {
  return async (name: string) => {
    const list = readMacroList(dir);
    const key = nameKey(name.trim());
    const e = list.find((m) => nameKey(m.name) === key);
    const file = e?.file ?? (/\.\w+$/.test(name) ? name : `${name}.TXT`);
    const p = findFile(dir, file);
    return p ? loadMacroFile(p) : null;
  };
}
