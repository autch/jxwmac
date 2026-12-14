// 組込関数の一覧を作る。

import type { Builtin } from "../interp.ts";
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

let names: ReadonlySet<string> | null = null;

/** 組込関数・命令の名前 (正規化済み)。parse の reserved に渡す。 */
export function builtinNames(): ReadonlySet<string> {
  names ??= new Set(createBuiltins().keys());
  return names;
}
