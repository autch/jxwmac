import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLog, runProbe } from "../tools/probe.ts";

describe("確認用マクロ", () => {
  for (const [name, count] of [
    ["PROBE", 140],
    ["PROBE2", 22],
    ["PROBE3", 130],
    ["PROBE4", 46],
    ["PROBE5", 1],
  ] as const) {
    it(`${name}.TXT が最後まで動き、全項目の結果を書き出す`, async () => {
      const log = await runProbe(name);
      assert.match(log, /^START \|/);
      assert.match(log, /^END\s*$/m);
      assert.equal(parseLog(log).size, count);
    });
  }
});
