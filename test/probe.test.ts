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
    ["PROBE10", 25],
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

  // 実機 (PC-9801NS/A、i486SX) のログ (probes/*-real.LOG) と違うのは、環境で変わる項目 (日付・時刻・乱数・オプションファイル) だけ
  for (const [name, known] of [
    ["PROBE", "B36 B38 B39 B40 S01 S02 S03"],
    ["PROBE2", ""],
    ["PROBE3", ""],
    ["PROBE4", ""],
    ["PROBE6", ""],
    ["PROBE8", "W08"],
    ["PROBE10", ""],
  ] as const) {
    it(`${name}.TXT の結果は、実機のログと既知の項目を除いて一致する`, async () => {
      const theirs = parseLog(readText(fileURLToPath(new URL(`../probes/${name}-real.LOG`, import.meta.url))));
      const mine = parseLog(await runProbe(name));
      assert.deepEqual(differing(theirs, mine), known ? known.split(" ") : []);
    });
  }

  for (const [name, line] of [
    ["PROBE5", 22],
    ["PROBE7", 18],
  ] as const) {
    it(`${name}.TXT は、実機と同じく ${line} 行 (組込関数と同じ名前の手続きの定義) で読み込めない`, () => {
      const src = decodeSjisText(readFileSync(new URL(`../probes/${name}.TXT`, import.meta.url)));
      assert.throws(
        () => parse(src, parseOptions()),
        (e) => e instanceof ParseError && e.line === line,
      );
    });
  }

});
