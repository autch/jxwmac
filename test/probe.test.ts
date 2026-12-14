import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { builtinNames } from "../src/core/builtins/index.ts";
import { ParseError, parse } from "../src/core/parser.ts";
import { decodeSjisText } from "../src/core/sjis.ts";
import { parseLog, runProbe } from "../tools/probe.ts";

describe("確認用マクロ", () => {
  for (const [name, count] of [
    ["PROBE", 140],
    ["PROBE2", 22],
    ["PROBE3", 130],
    ["PROBE4", 46],
  ] as const) {
    it(`${name}.TXT が最後まで動き、全項目の結果を書き出す`, async () => {
      const log = await runProbe(name);
      assert.match(log, /^START \|/);
      assert.match(log, /^END\s*$/m);
      assert.equal(parseLog(log).size, count);
    });
  }

  it("PROBE5.TXT は、一太郎と同じく 22 行 (組込関数 Len と同じ名前の関数の定義) で読み込めない", () => {
    const src = decodeSjisText(readFileSync(new URL("../probes/PROBE5.TXT", import.meta.url)));
    assert.throws(
      () => parse(src, { reserved: builtinNames() }),
      (e) => e instanceof ParseError && e.line === 22,
    );
  });
});
