import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Grid, diff } from "../src/tui/grid.ts";
import { parseKeys } from "../src/tui/keys.ts";

describe("キー入力の解析", () => {
  it("文字・機能キー・エスケープシーケンス", () => {
    const { keys, pending } = parseKeys("a\r\x1b[A\x1b[3~\x7fあ\x1b[Z");
    assert.deepEqual(
      keys.map((k) => k.key),
      ["a", "{ENTER}", "{UP}", "{DEL}", "{BS}", "あ", "{TAB}"],
    );
    assert.equal(keys[5].code, 0x82a0);
    assert.equal(keys[6].shift, true);
    assert.equal(pending, "");
  });

  it("末尾の ESC は続きを待つ", () => {
    assert.equal(parseKeys("x\x1b").pending, "\x1b");
    assert.equal(parseKeys("\x1b[1").pending, "\x1b[1");
  });
});

describe("セルバッファの描画", () => {
  it("幅が曖昧な全角文字は、1 桁で描く端末向けに空白を補う", () => {
    const g = new Grid(10, 1);
    g.text(0, 0, "○あ");
    const narrow = diff(null, g, { ambiguousWide: false, color: false });
    assert.match(narrow, /○ \x1b/);
    const wide = diff(null, g, { ambiguousWide: true, color: false });
    assert.doesNotMatch(wide, /○ /);
    // CJK の全角文字は補わない
    assert.doesNotMatch(narrow, /あ /);
  });

  it("全角の罫線は 2 桁ぶん描く", () => {
    const g = new Grid(10, 1);
    g.set(0, 0, { ch: "┌", wide: true, cont: false, fg: 0, reverse: false, underline: false, bold: false, keisen: true });
    assert.match(diff(null, g, { ambiguousWide: false, color: false }), /┌─/);
  });

  it("変わっていないセルは送らない", () => {
    const a = new Grid(10, 2);
    a.text(0, 0, "abc");
    const b = new Grid(10, 2);
    b.text(0, 0, "abd");
    const out = diff(a, b, { ambiguousWide: false, color: false });
    assert.equal(out.replace(/\x1b\[[0-9;]*m/g, ""), "\x1b[1;3Hd");
  });
});
