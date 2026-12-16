import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PassThrough } from "node:stream";
import { DialogUI } from "../src/screen/dialog.ts";
import { Grid } from "../src/screen/grid.ts";
import { diff } from "../src/tui/ansi.ts";
import { TuiHost } from "../src/tui/host.ts";
import { parseKeys } from "../src/tui/keys.ts";
import type { ScreenView } from "../src/core/host.ts";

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

describe("ダイアログの描画", () => {
  it("横の直線スタティックは、始点から終点まで 1 桁ずつ途切れずに引く", () => {
    const ui = new DialogUI(
      { x: 1, y: 1, w: 20, h: 3, controls: [{ type: "line", name: "l", x1: 1, y1: 2, x2: 10, y2: 2 }], disabled: new Set() },
      80,
      25,
    );
    const g = new Grid(80, 25);
    ui.draw(g);
    // 線の行の、枠の左端の次の桁から 10 桁が ─ (1 桁幅) で、その次は空白
    const row = g.cells.find((r) => r[1].ch === "─" && r[0].ch === "│");
    assert.ok(row, "線の行がある");
    assert.equal(row.slice(1, 12).map((c) => (c.wide ? "W" : c.ch)).join(""), "─".repeat(10) + " ");
  });
});

describe("文書のカーソル", () => {
  const view: ScreenView = { cols: 80, lines: [], cursor: { row: 2, col: 5 }, title: "T", guidance: "", commandGuidance: "" };
  function host() {
    const input = new PassThrough();
    const output = new PassThrough();
    let out = "";
    output.on("data", (d) => (out += d.toString()));
    const h = new TuiHost({ input: input as unknown as NodeJS.ReadStream, output: output as unknown as NodeJS.WriteStream });
    return { h, input, take: () => [out, (out = "")][0] };
  }

  it("マクロの実行中は出さず、MoveCursor? の間だけ出す", async () => {
    const { h, input, take } = host();
    h.start();
    h.render(view);
    assert.match(take(), /\x1b\[\?25l$/);
    const done = h.moveCursor(() => view, () => {});
    await new Promise((r) => setImmediate(r));
    assert.match(take(), /\x1b\[4;6H\x1b\[\?25h$/);
    input.write("\r");
    assert.equal(await done, true);
    assert.match(take(), /\x1b\[\?25l$/);
    h.stop();
  });
});
