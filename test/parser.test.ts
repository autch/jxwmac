import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../src/core/parser.ts";
import { parseOptions } from "../src/core/builtins/index.ts";
import { tokenize } from "../src/core/lexer.ts";

const first = (src: string) => parse(src).main[0];

test("全角の記号・空白は半角として扱う", () => {
  const s = first("%a ＝ 1 ＆ \"x\"　！！comment\n");
  assert.equal(s.k, "assign");
});

test("THEN は省略できる", () => {
  const s = first("if %a = 1\n  beep\nend if\n");
  assert.equal(s.k, "if");
});

test("単独の END は IF を閉じる", () => {
  const p = parse("if %a\n exit sub\nend\nbeep\n");
  assert.equal(p.main.length, 2);
});

test("行継続 \\\\ と配列リテラル", () => {
  const s = first('$a = {\\\\\n "x", ,\\\\\n {1,2}}\n');
  assert.ok(s.k === "assign" && s.e.k === "array" && s.e.items.length === 3 && s.e.items[1] === null);
});

test("文の呼び出し: 括弧つき・括弧なし・省略引数・名前付き引数", () => {
  const a = first('Message("x", 0)\n');
  assert.ok(a.k === "call" && a.args.length === 2);
  const b = first("CreateTextField %d,\"f\", 25, 1, 20,,,1\n");
  assert.ok(b.k === "call" && b.args.length === 8 && b.args[5].k === "pos" && b.args[5].expr === null);
  const c = first("ScreenItem .画面ﾓｰﾄﾞ=1, .改行ﾏｰｸ=0\n");
  assert.ok(c.k === "call" && c.args[0].k === "named" && c.args[0].key === "画面モード");
  const d = first("Insert (%a) & \"x\", 1\n");
  assert.ok(d.k === "call" && d.args.length === 2 && d.args[0].k === "pos" && d.args[0].expr?.k === "binary");
});

test("式中の IF(c, a, b)", () => {
  const s = first("%x = if(%a = 1, 2, 3)\n");
  assert.ok(s.k === "assign" && s.e.k === "call" && s.e.key === "if" && s.e.args.length === 3);
});

test("SELECT CASE の各形式", () => {
  const s = first("select case %k\ncase 0, 2\ncase 3 to 5\ncase is >= 24\ncase else\nend select\n");
  assert.ok(s.k === "select" && s.cases.length === 3 && s.else !== null);
});

test("16 進数・<> の別表記", () => {
  const t = tokenize("&H1A >< =<");
  assert.deepEqual(t.slice(0, 3).map((x) => (x.t === "num" ? x.v : x.t === "op" ? x.v : x.t)), [26, "><", "=<"]);
});

test("関数の中で関数名をかっこなしで読むと文法の誤り (代入とかっこ付きの呼び出しはよい)", () => {
  assert.throws(() => parse("function f()\n  f = 1\n  f = f + 1\nend function\n"));
  assert.doesNotThrow(() => parse("function f(%n)\n  f = 1\n  if %n > 0 then\n    f = f(%n - 1) + 1\n  end if\nend function\n"));
});

test("組込関数と同じ名前の SUB / FUNCTION は文法の誤り (大文字小文字・全角半角を区別しない)", () => {
  const reserved = new Set(["len", "message"]);
  assert.throws(() => parse("end\nfunction LEN(%s)\n  LEN = 1\nend function\n", { reserved }), /2行/);
  assert.throws(() => parse("end\nsub Ｍｅｓｓａｇｅ\nend sub\n", { reserved }));
  assert.doesNotThrow(() => parse("end\nfunction Len2(%s)\n  Len2 = 1\nend function\n", { reserved }));
});

test("組込関数の省略できない引数が欠けていると、読み込みで誤りになる (np21nt: Mid)", () => {
  const o = parseOptions();
  assert.throws(() => parse('$a = 1\n$v = Mid("abc", 2)\n', o), /2行: 引数の数に誤りがあります/);
  assert.throws(() => parse('$v = Mid("abc", 2, )\n', o));
  assert.throws(() => parse('$v = MidB("abc", , 1)\n', o));
  assert.doesNotThrow(() => parse('$v = Mid("abc", 2, 1)\n', o));
  // 関数の中から呼ぶときも同じ
  assert.throws(() => parse('end\nsub s\n  Message Mid("abc", 2)\nend sub\n', o));
});
