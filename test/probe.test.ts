import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseOptions } from "../src/core/builtins/index.ts";
import { ParseError, parse } from "../src/core/parser.ts";
import { decodeSjisText } from "../src/core/sjis.ts";
import { differing, parseLog, readText, runProbe } from "../tools/probe.ts";

describe("確認用マクロ", () => {
  for (const [name, count] of [
    ["PROBE", 140],
    ["PROBE2", 22],
    ["PROBE3", 130],
    ["PROBE4", 45],
    ["PROBE6", 40],
    ["PROBE8", 8],
  ] as const) {
    it(`${name}.TXT が最後まで動き、全項目の結果を書き出す`, async () => {
      const log = await runProbe(name);
      assert.match(log, /^START \|/);
      assert.match(log, /^END\s*$/m);
      assert.equal(parseLog(log).size, count);
    });
  }

  // np21nt のログ (probes/*.LOG) と違うのは、エミュレータの浮動小数点演算の問題 (^ と Round) と、
  // 環境で変わる項目 (時刻・乱数・オプションファイル) だけ
  for (const [name, known] of [
    ["PROBE", "B21 B38 B39 B40 S01 S02 S03 V18"],
    ["PROBE2", ""],
    ["PROBE3", "E02 E03 E04 E05 E08 E10 E16 E17 R01 R02 R03 R04 R05 R06 R10 R11 R12 R13 R16 R17 R18 R19 R20"],
    ["PROBE4", ""],
  ] as const) {
    it(`${name}.TXT の結果は、np21nt のログと既知の項目を除いて一致する`, async () => {
      const theirs = parseLog(readText(fileURLToPath(new URL(`../probes/${name}.LOG`, import.meta.url))));
      const mine = parseLog(await runProbe(name));
      assert.deepEqual(differing(theirs, mine), known ? known.split(" ") : []);
    });
  }

  it("PROBE5.TXT は、一太郎と同じく 22 行 (組込関数 Len と同じ名前の関数の定義) で読み込めない", () => {
    const src = decodeSjisText(readFileSync(new URL("../probes/PROBE5.TXT", import.meta.url)));
    assert.throws(
      () => parse(src, parseOptions()),
      (e) => e instanceof ParseError && e.line === 22,
    );
  });
});
