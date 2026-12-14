// JSDOC の全マクロが構文解析できること。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodeSjisText } from "../src/core/sjis.ts";
import { builtinNames } from "../src/core/builtins/index.ts";
import { parse } from "../src/core/parser.ts";

const dir = fileURLToPath(new URL("../JSDOC/", import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith(".TXT")).sort();

test("JSDOC には 73 本のマクロがある", () => {
  assert.equal(files.length, 73);
});

for (const f of files) {
  test(`parse ${f}`, () => {
    const prog = parse(decodeSjisText(readFileSync(dir + f)), { reserved: builtinNames() });
    assert.ok(prog.main.length + prog.procs.size > 0);
  });
}
