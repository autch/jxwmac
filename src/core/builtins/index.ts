// 組込関数の一覧を作る。

import type { Builtin } from "../interp.ts";
import { nameKey } from "../names.ts";
import type { ParseOptions } from "../parser.ts";
import { registerBasic } from "./basic.ts";
import { registerDialog } from "./dialog.ts";
import { registerDocument } from "./document.ts";
import { registerEnv } from "./env.ts";
import { registerFile } from "./file.ts";

export function createBuiltins(): Map<string, Builtin> {
  const reg = new Map<string, Builtin>();
  registerBasic(reg);
  registerDialog(reg);
  registerFile(reg);
  registerDocument(reg);
  registerEnv(reg);
  return reg;
}

/**
 * 省略できない引数の数。一太郎は読み込みのときに調べる。
 * 確かめたものだけを書く (ほかの組込関数は、実行時に引数がなければエラー 211)。
 */
const MIN_ARGS: Record<string, number> = {
  Mid: 3, // np21nt: PROBE4 の Mid("abc", 2)
  MidB: 3, // Mid にそろえた (確かめていない)
};

let names: ReadonlySet<string> | null = null;

/** parse に渡す、組込関数についての情報。 */
export function parseOptions(): ParseOptions {
  return {
    reserved: builtinNames(),
    minArgs: new Map(Object.entries(MIN_ARGS).map(([k, v]) => [nameKey(k), v])),
  };
}

/** 組込関数・命令の名前 (正規化済み)。 */
export function builtinNames(): ReadonlySet<string> {
  names ??= new Set(createBuiltins().keys());
  return names;
}
