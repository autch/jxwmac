// テストでマクロを実行するための補助。

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { builtinNames, createBuiltins } from "../../src/core/builtins/index.ts";
import type { FileSystem } from "../../src/core/fs.ts";
import { Interp } from "../../src/core/interp.ts";
import { parse } from "../../src/core/parser.ts";
import { Session, type SessionOptions } from "../../src/core/session.ts";
import { decodeSjisText } from "../../src/core/sjis.ts";
import { FakeHost } from "./fake-host.ts";

export const JSDOC = fileURLToPath(new URL("../../JSDOC/", import.meta.url));

export function jsdoc(name: string): string {
  return decodeSjisText(readFileSync(JSDOC + name));
}

export type RunResult = { host: FakeHost; ip: Interp; session: Session };

export async function runSource(
  src: string,
  setup: (host: FakeHost) => void = () => {},
  opts: Partial<SessionOptions> & { fs?: FileSystem } = {},
): Promise<RunResult> {
  const host = new FakeHost();
  setup(host);
  const session = new Session({
    host,
    builtins: createBuiltins(),
    clock: () => new Date(2026, 11, 14, 12, 34, 56),
    seed: 1,
    ...opts,
  });
  const ip = new Interp(parse(src, { reserved: builtinNames() }), session, { name: "test" });
  await ip.run();
  return { host, ip, session };
}

/** グローバル変数の値を読む。 */
export function g(r: RunResult, name: string) {
  return r.ip.globals.get(name.replace(/^\$/, "").normalize("NFKC").toLowerCase())?.v ?? null;
}
