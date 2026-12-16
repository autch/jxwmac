// マクロのソースを探して読み込む (Node)。
// マクロの一覧は、マクロのディレクトリにある *.TXT の先頭のマクロ名・見出しから作る (core/macrolist.ts)。

import * as nfs from "node:fs";
import * as npath from "node:path";
import { MacroCatalog, type MacroEntry, macroLoader as loaderOf, parseMacroSource } from "../core/macrolist.ts";
import type { MacroSource } from "../core/session.ts";

export type { MacroEntry };

/** ディレクトリのマクロの一覧を返す関数。ヘッダは、ファイルが変わるまで読み直さない。 */
export function macroLister(dir: string): () => MacroEntry[] {
  const catalog = new MacroCatalog();
  return () => {
    let names: string[];
    try {
      names = nfs.readdirSync(dir);
    } catch {
      return [];
    }
    const files = names.flatMap((name) => {
      const p = npath.join(dir, name);
      let st: nfs.Stats;
      try {
        st = nfs.statSync(p);
      } catch {
        return [];
      }
      if (!st.isFile()) return [];
      return [{ file: name, stamp: `${st.mtimeMs}:${st.size}`, read: () => nfs.readFileSync(p) }];
    });
    return catalog.list(files);
  };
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

/** マクロ名・ファイル名 (拡張子は省略可) のどちらでも探す。list は macroLister(dir) で作ったもの。 */
export function macroLoader(dir: string, list: () => MacroEntry[] = macroLister(dir)): (name: string) => Promise<MacroSource | null> {
  return loaderOf(list, (file) => {
    const p = findFile(dir, file);
    return p ? nfs.readFileSync(p) : null;
  });
}
