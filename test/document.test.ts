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

/** 表示の 1 行を文字列にする (全角の 2 桁目は除く)。 */
function viewRow(d: TextDocument, r: number): string {
  return d.view(r + 1)[r].filter((c) => !c.cont).map((c) => c.ch).join("").trimEnd();
}

const isBraille = (s: string) => /^[⠀-⣿]+$/u.test(s);

describe("文字画面の斜線", () => {
  it("斜線は文字ではなく、表示で空白のセルに点字として重なる", () => {
    const d = new TextDocument();
    d.diagonalHalf = true;
    d.drawDiagonal({ row: 0, col: 0 }, { row: 2, col: 4 }, 1);
    assert.deepEqual(text(d), [""], "文書の中身は変わらない");
    for (let r = 0; r <= 2; r++) assert.ok(isBraille(viewRow(d, r).trim()), viewRow(d, r));
    // 左上から右下へ: 1 行目は左端、3 行目は 5 桁目のあたり
    assert.notEqual(d.view(3)[0][0].ch, " ");
    assert.equal(d.view(3)[2][0].ch, " ");
    assert.notEqual(d.view(3)[2][4].ch, " ");
  });

  it("文字のあるセルは文字を見せる", () => {
    const d = new TextDocument();
    d.insert("ABC");
    d.diagonalHalf = true;
    d.drawDiagonal({ row: 0, col: 0 }, { row: 0, col: 9 }, 3);
    const row = d.view(1)[0];
    assert.equal(row.slice(0, 3).map((c) => c.ch).join(""), "ABC");
    assert.ok(isBraille(row.slice(3, 10).map((c) => c.ch).join("")));
    assert.equal(row[5].color, 3);
  });

  it("点字にしないときは、セルはそのままで、線を表示の座標で返す", () => {
    const d = new TextDocument();
    d.diagonalHalf = true;
    d.drawDiagonal({ row: 5, col: 0 }, { row: 7, col: 4 }, 2);
    d.row = 7;
    d.view(3, false);
    assert.equal(d.top, 5);
    assert.ok(d.view(3, false).every((row) => row.every((c) => c.ch === " ")));
    assert.deepEqual(d.viewDiagonals(), [{ x1: 0.5, y1: 0.5, x2: 4.5, y2: 2.5, color: 2 }]);
  });

  it("ホストが線を描けるなら、画面に点字を入れず線を渡す", async () => {
    const src = `
DiagonalMode 2, 1
DiagonalStart
CursorRight 4
DiagonalEnd
Diagonal 1, 1, 5, 0, 0
`;
    const r = await runSource(src, (h) => (h.drawsDiagonals = true));
    const v = r.session.view();
    assert.deepEqual(v.diagonals, [{ x1: 0.5, y1: 0.5, x2: 4.5, y2: 0.5, color: 5 }]);
    assert.equal(v.lines[0].map((c) => c.ch).join("").trim(), "");
    // 端末のホストは点字で受け取る
    const t = (await runSource(src)).session.view();
    assert.equal(t.diagonals, undefined);
    assert.ok(isBraille(t.lines[0].map((c) => c.ch).join("").trim()));
  });

  it("始点・終点が同じ線は向きを問わず消える。DeleteAll ですべて消える", () => {
    const d = new TextDocument();
    d.drawDiagonal({ row: 1, col: 0 }, { row: 3, col: 6 }, 1);
    d.drawDiagonal({ row: 3, col: 6 }, { row: 3, col: 20 }, 1);
    d.eraseDiagonal({ row: 3, col: 6 }, { row: 1, col: 0 });
    assert.equal(d.diagonals.length, 1);
    d.deleteAll();
    assert.equal(d.diagonals.length, 0);
  });

  it("斜線モードの列位置・行位置で線の座標が決まる", async () => {
    const r = await runSource(`
DiagonalMode 2, 1
Jump 1, 2, 3
DiagonalStart
CursorRight 4
DiagonalEnd
Diagonal 1, 1, 3, 0, 0
DiagonalMode 1, 2
DiagonalStart
CursorDown 2
DiagonalEnd
Diagonal
`);
    const d = r.session.doc;
    assert.deepEqual(d.diagonals, [
      // 半角・通常: 桁と行の中央
      { x1: 2.5, y1: 1.5, x2: 6.5, y2: 1.5, color: 3 },
      // 全角・行間: 全角 1 字の中央と、行と次の行の間。色は前の設定
      { x1: 7, y1: 2, x2: 7, y2: 4, color: 3 },
    ]);
  });
});
