// マクロのソースを探して読み込む (Node)。
// マクロのディレクトリにある MACNAME.LST (登録マクロ名とファイル名の対応表) を使う。

import * as nfs from "node:fs";
import * as npath from "node:path";
import { type MacroEntry, macroLoader as loaderOf, parseMacroList, parseMacroSource } from "../core/macrolist.ts";
import type { MacroSource } from "../core/session.ts";
import { decodeSjisText } from "../core/sjis.ts";

export type { MacroEntry };

/** ディレクトリの MACNAME.LST を読む。 */
export function readMacroList(dir: string): MacroEntry[] {
  const p = findFile(dir, "MACNAME.LST");
  return p ? parseMacroList(decodeSjisText(nfs.readFileSync(p))) : [];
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
  return parseMacroSource(npath.basename(path), nfs.readFileSync(path));
}

/** 登録マクロ名・ファイル名 (拡張子は省略可) のどちらでも探す。 */
export function macroLoader(dir: string): (name: string) => Promise<MacroSource | null> {
  return loaderOf(
    () => readMacroList(dir),
    (file) => {
      const p = findFile(dir, file);
      return p ? nfs.readFileSync(p) : null;
    },
  );
}
