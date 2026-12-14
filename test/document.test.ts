import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TextDocument } from "../src/core/document.ts";
import { g, runSource } from "./helpers/run.ts";

function text(d: TextDocument): string[] {
  return Array.from({ length: d.lineCount }, (_, i) => d.lineText(i).trimEnd());
}

describe("文字画面の罫線", () => {
  it("重ねて描いた罫線は交点で向きを合わせる", () => {
    const d = new TextDocument();
    d.drawBox(0, 0, 4, 8);
    d.drawBox(2, 0, 2, 8); // 中央の横線
    d.drawBox(0, 4, 4, 4); // 中央の縦線
    assert.deepEqual(text(d), ["┌─┬─┐", "│  │  │", "├─┼─┤", "│  │  │", "└─┴─┘"]);
  });

  it("消すと、ほかの線と交わる向きだけが残る", () => {
    const d = new TextDocument();
    d.drawBox(0, 0, 4, 8);
    d.drawBox(2, 0, 2, 8);
    d.eraseBox(2, 0, 2, 8);
    assert.deepEqual(text(d), ["┌───┐", "│      │", "│      │", "│      │", "└───┘"]);
  });
});

describe("文字画面のクリア", () => {
  it("Clear 1 は範囲の文字と罫線を、飾りごと空白にする", async () => {
    const r = await runSource(`
KeisenMode 1, 1
Jump 1, 1, 1
KeisenStart
Jump 1, 3, 9
KeisenEnd
Keisen 1, 1, 2
Jump 1, 2, 3
InsertMode 2
Insert "赤"
RangeMode 1
Jump 1, 2, 3
RangeStart
RangeEnd 1, 1
Color 3, 2
RangeMode 5
Jump 1, 1, 1
RangeStart
Jump 1, 2, 9
RangeEnd 1, 1
Clear 1
Jump 1, 2, 3
Insert "黒"
`);
    const d = r.session.doc;
    // 2 行目の外枠 (│) は空白 2 つになり、その右に書き直した文字が来る
    assert.deepEqual(text(d), ["", "  黒", "└───┘"]);
    assert.equal(d.cellAt(1, 2)?.color, undefined, "消した文字の色は残らない");
  });
});

describe("配列要素の参照渡し", () => {
  it("呼び出した先で引数に代入すると、配列の要素に書き戻される", async () => {
    const r = await runSource(`
call setv(%a(2))
call setv(%b("x", 1))
$a = %a(2)
$b = %b("x", 1)
$n = Exist(%c(1))
call keep(%c(1))
$m = Exist(%c(1))
sub setv(%v)
  %v = 42
end sub
sub keep(%v)
end sub
`);
    assert.equal(g(r, "a"), 42);
    assert.equal(g(r, "b"), 42);
    assert.equal(g(r, "n"), false);
    assert.equal(g(r, "m"), false, "代入しなければ要素を作らない");
  });
});

describe("罫線と文字 (np21nt で確かめた動作)", () => {
  it("罫線は挿入でも削除でも動かず、手前の空白が増減する", () => {
    const d = new TextDocument();
    d.insert("abcdef");
    d.drawBox(0, 8, 2, 8); // 9 桁目の縦線
    d.jump(0, 0);
    d.insert("xy");
    assert.equal(d.cellAt(0, 8)?.keisen, true);
    assert.equal(d.lineText(0).slice(0, 8), "xyabcdef");
    // 罫線の手前に空白がなければ書かない (確かめていない)
    d.insert("z");
    assert.equal(d.lineText(0).slice(0, 8), "xyabcdef");
    d.jump(1, 0);
    d.insert("ab");
    d.jump(1, 0);
    d.delete();
    assert.equal(d.cellAt(1, 8)?.keisen, true);
    assert.equal(d.lineText(1).slice(0, 8), "b       ");
  });

  it("罫線の上には書けず、罫線を引いた行は一行文字数まで空白で埋まる", () => {
    const d = new TextDocument();
    d.drawBox(0, 8, 2, 8);
    d.insertMode = false;
    d.jump(1, 8);
    d.insert("Z");
    assert.equal(d.cellAt(1, 8)?.keisen, true);
    assert.equal(d.col, 8);
    d.eraseBox(0, 8, 2, 8);
    assert.equal(d.contentLength(1), 72);
  });

  it("上書きモードでは最終行より下に書けない", () => {
    const d = new TextDocument();
    d.insert("abc");
    d.insertMode = false;
    d.jump(3, 0);
    d.insert("xyz");
    assert.equal(d.lineCount, 1);
    assert.equal(d.col, 0);
  });

  it("最終行より下では範囲を指定できず、GetString は 2101 になる", async () => {
    const r = await runSource(`
ErrorBreakMode 0, 0, 0
Insert "abc"
RangeMode 2
Jump 1, 3, 1
RangeStart
$a = ErrorCode()
RangeEnd 1, 1
$b = ErrorCode()
$s = GetString()
$c = ErrorCode()
`);
    assert.deepEqual([g(r, "a"), g(r, "b"), g(r, "c")], [2100, 107, 2101]);
  });
});
