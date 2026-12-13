// 組込関数を定義するための補助。

import { PRError } from "../errors.ts";
import type { Args, Builtin, Interp } from "../interp.ts";
import { nameKey } from "../names.ts";
import { PRArray, toInt, toNumber, toStr, type Value } from "../values.ts";
import type { Arg } from "../ast.ts";

export type Registry = Map<string, Builtin>;

type Fn = (ip: Interp, args: Args, named: Map<string, Value>) => Value | void | Promise<Value | void>;
type LazyFn = (ip: Interp, args: Arg[]) => Value | void | Promise<Value | void>;

/** names は英語名と別名 (日本語名など)。 */
export function def(reg: Registry, names: string | string[], fn: Fn): void {
  for (const n of Array.isArray(names) ? names : [names]) reg.set(nameKey(n), { fn });
}

export function defLazy(reg: Registry, names: string | string[], fn: LazyFn): void {
  for (const n of Array.isArray(names) ? names : [names]) reg.set(nameKey(n), { lazy: true, fn });
}

/** 何もしない (一太郎の画面設定などで、ここでは意味のないもの)。 */
export function defNoop(reg: Registry, names: string[]): void {
  for (const n of names) def(reg, n, () => null);
}

export function req(args: Args, i: number): Value {
  const v = args[i];
  if (v === undefined) throw new PRError(211, `${i + 1} 番目の引数`);
  return v;
}

export function num(args: Args, i: number, dflt?: number): number {
  const v = args[i];
  if (v === undefined) {
    if (dflt === undefined) throw new PRError(211, `${i + 1} 番目の引数`);
    return dflt;
  }
  return toNumber(v);
}

export function int(args: Args, i: number, dflt?: number): number {
  return Math.trunc(num(args, i, dflt));
}

export function str(args: Args, i: number, dflt?: string): string {
  const v = args[i];
  if (v === undefined) {
    if (dflt === undefined) throw new PRError(211, `${i + 1} 番目の引数`);
    return dflt;
  }
  return toStr(v);
}

export function arr(args: Args, i: number): PRArray {
  const v = req(args, i);
  if (!(v instanceof PRArray)) throw new PRError(212, `${i + 1} 番目の引数は配列`);
  return v;
}

export function optArr(args: Args, i: number): PRArray | undefined {
  const v = args[i];
  if (v === undefined || v === null) return undefined;
  if (!(v instanceof PRArray)) throw new PRError(212, `${i + 1} 番目の引数は配列`);
  return v;
}

export { toInt };

/** 文字列を文字 (コードポイント) の配列にする。 */
export function chars(s: string): string[] {
  return Array.from(s);
}
