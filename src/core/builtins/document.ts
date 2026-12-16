// 文書 (文字画面) を操作する組込関数。行・桁は 1 始まり、桁は半角単位。

import { PRArray } from "../values.ts";
import { PRError } from "../errors.ts";
import type { Interp } from "../interp.ts";
import { def, defNoop, int, str, type Registry } from "./util.ts";

function doc(ip: Interp) {
  return ip.session.doc;
}

/** 文書を書き換える命令のあと、実行が速すぎて画面が追いつかないことがないように描画の機会を作る。 */
function touched(ip: Interp): null {
  doc(ip).dirty = true;
  return null;
}

export function registerDocument(reg: Registry): void {
  // 入力・削除
  def(reg, ["Insert", "挿入"], (ip, a) => {
    const d = doc(ip);
    d.insert(str(a, 0, ""));
    // 上書きで文書のない位置に書こうとした (実機: PROBE10 L05。カーソルは動かない)
    if (d.refusedOutside) {
      touched(ip);
      throw new PRError(2001);
    }
    const after = int(a, 1, 0);
    if (after === 1 || after === 2) d.insertReturn(1);
    return touched(ip);
  });
  def(reg, ["InsertReturn", "改行"], (ip, a) => {
    doc(ip).insertReturn(int(a, 0, 1));
    return touched(ip);
  });
  def(reg, ["InsertMode", "挿入ﾓｰﾄﾞ"], (ip, a) => {
    doc(ip).insertMode = int(a, 0, 1) !== 2;
    return null;
  });
  def(reg, ["Delete", "削除"], (ip, a) => {
    doc(ip).delete(int(a, 0, 1));
    return touched(ip);
  });
  def(reg, ["DeleteLine", "行削除"], (ip, a) => {
    doc(ip).deleteLine(int(a, 0, 1));
    return touched(ip);
  });
  def(reg, ["DeleteAll", "全削除"], (ip) => {
    doc(ip).deleteAll();
    return touched(ip);
  });
  def(reg, ["NewDocument", "新規文書"], (ip) => {
    doc(ip).deleteAll();
    return touched(ip);
  });

  // カーソル
  def(reg, ["Jump", "ｼﾞｬﾝﾌﾟ"], (ip, a) => {
    const d = doc(ip);
    d.jump(a[1] === undefined ? undefined : int(a, 1) - 1, a[2] === undefined ? undefined : int(a, 2) - 1);
    return touched(ip);
  });
  def(reg, ["JumpStart", "文書頭"], (ip) => {
    doc(ip).jump(0, 0);
    return touched(ip);
  });
  def(reg, ["Page", "ﾍﾟｰｼﾞ"], (ip) => {
    doc(ip).jump(0, 0);
    return touched(ip);
  });
  def(reg, ["Row", "行"], (ip, a) => {
    doc(ip).jump(int(a, 0) - 1, undefined);
    return touched(ip);
  });
  def(reg, ["Column", "列"], (ip, a) => {
    doc(ip).jump(undefined, int(a, 0) - 1);
    return touched(ip);
  });
  def(reg, ["CursorUp", "上"], (ip, a) => {
    doc(ip).moveUp(int(a, 0, 1));
    return touched(ip);
  });
  def(reg, ["CursorDown", "下"], (ip, a) => {
    doc(ip).moveDown(int(a, 0, 1));
    return touched(ip);
  });
  def(reg, ["CursorLeft", "左"], (ip, a) => {
    doc(ip).moveLeft(int(a, 0, 1));
    return touched(ip);
  });
  def(reg, ["CursorRight", "右"], (ip, a) => {
    doc(ip).moveRight(int(a, 0, 1));
    return touched(ip);
  });
  // この処理系の文書はページに分けないので、いつも 1 ページ目 (GetRow は文書の先頭からの行)
  def(reg, "GetPage", () => 1);
  def(reg, ["NextLine", "次行"], (ip, a) => {
    const d = doc(ip);
    d.jump(d.row + int(a, 0, 1), 0);
    return touched(ip);
  });
  def(reg, ["StartOfLine", "行頭"], (ip) => {
    const d = doc(ip);
    d.jump(d.row, 0);
    return touched(ip);
  });
  // タブは次のタブ位置 (8 桁ごと) までの空白で表す
  def(reg, ["Tab", "ﾀﾌﾞ"], (ip, a) => {
    const d = doc(ip);
    for (let i = int(a, 0, 1); i > 0; i--) d.insert(" ".repeat(8 - (d.col % 8)));
    return touched(ip);
  });
  def(reg, "GetRow", (ip) => doc(ip).row + 1);
  def(reg, "GetColumn", (ip) => doc(ip).col + 1);
  def(reg, "GetCharacterType", (ip) => {
    const d = doc(ip);
    const c = d.cellAt(d.row, d.col);
    // 改行マークは全角で行末の 2 桁を占める (実機: PROBE6 K46)
    if (d.onReturnMark()) return 10;
    if (!c || d.col >= d.contentLength(d.row)) return c?.keisen ? (c.wide ? 30 : 31) : 0;
    if (c.keisen) return c.wide ? 30 : 31;
    if (c.ch === " " || c.ch === "　") return 20;
    return 21;
  });
  def(reg, "GetCharacter", (ip) => {
    const d = doc(ip);
    if (d.col >= d.contentLength(d.row)) return "";
    let c = d.col;
    if (d.cellAt(d.row, c)?.cont && c > 0) c--;
    const cell = d.cellAt(d.row, c);
    // 罫線は文字ではない (np21nt: 罫線の上では NIL)
    if (cell?.kb) return null;
    return cell?.ch ?? "";
  });
  // 範囲の文字列を 1 行 1 要素の配列で返す。範囲の決め方は飾りを付けるときと同じ。
  // 罫線は結果に含まれない (その桁は詰まる)。行末の空白も行の一部として返る (np21nt)
  def(reg, "GetString", (ip) => {
    const d = doc(ip);
    const r = d.range;
    if (!r) {
      // 解除したあとの最初の 1 回だけ 2102 (実機: PROBE6 K48)
      const cancelled = d.rangeCancelled;
      d.rangeCancelled = false;
      throw new PRError(cancelled ? 2102 : 2101);
    }
    let { r1, c1, r2, c2 } = r;
    if (r1 > r2 || (r1 === r2 && c1 > c2)) [r1, c1, r2, c2] = [r2, c2, r1, c1];
    const lines = r.mode === 2 || r.mode === 3 || r.mode === 4;
    const out: string[] = [];
    for (let row = r1; row <= r2; row++) {
      const len = d.contentLength(row);
      let from = 0;
      let to = len - 1;
      if (r.mode === 5) {
        from = Math.min(c1, c2);
        to = Math.max(c1, c2);
      } else if (!lines) {
        if (row === r1) from = c1;
        if (row === r2) to = c2;
      }
      let s = "";
      for (let c = from; c <= to && c < len; c++) {
        const cell = d.cellAt(row, c);
        if (!cell) break;
        if (cell.cont) {
          const head = c > 0 ? d.cellAt(row, c - 1) : undefined;
          if (c === from && head && !head.kb) s += head.ch;
          continue;
        }
        if (cell.kb) continue;
        s += cell.ch;
      }
      out.push(s);
    }
    return PRArray.from(out);
  });
  defNoop(reg, ["Mark", "ﾏｰｸ", "JumpLockField", "ﾛｯｸ枠ｼﾞｬﾝﾌﾟ"]);
  def(reg, "MoveCursor?", async (ip) => {
    const d = doc(ip);
    ip.session.refresh();
    const ok = await ip.host.moveCursor(
      () => ip.session.view(),
      (k) => {
        if (k.key === "{UP}") d.moveUp();
        else if (k.key === "{DOWN}") d.moveDown();
        else if (k.key === "{LEFT}") d.moveLeft();
        else if (k.key === "{RIGHT}") d.moveRight();
      },
    );
    if (!ok) throw new PRError(201);
    return null;
  });

  // 範囲指定・罫線などのモードを抜ける。指定した範囲もなくなる (np21nt: CancelMode のあとの GetString は 2101)
  def(reg, ["CancelMode", "ｷｬﾝｾﾙ"], (ip) => {
    const d = doc(ip);
    d.rangeMode = 0;
    d.rangeStart = null;
    d.range = null;
    d.keisenStart = null;
    d.keisenEnd = null;
    return null;
  });

  // 範囲指定と飾り
  def(reg, ["RangeMode", "範囲ﾓｰﾄﾞ"], (ip, a) => {
    const d = doc(ip);
    d.rangeMode = int(a, 0, 1);
    d.rangeStart = null;
    d.range = null;
    return null;
  });
  // 文書のない位置 (最終行より下・行末より右) では範囲の始点・終点を置けない: エラー 2100 で範囲指定をやめる (np21nt)
  def(reg, ["RangeStart", "範囲始点"], (ip) => {
    const d = doc(ip);
    if (d.outsideText()) {
      d.rangeMode = 0;
      d.rangeStart = null;
      throw new PRError(2100);
    }
    if (!d.rangeMode) d.rangeMode = 1;
    d.rangeStart = { row: d.row, col: d.col };
    return null;
  });
  def(reg, ["RangeEnd", "範囲終点"], (ip, a) => {
    const d = doc(ip);
    if (!d.rangeStart) {
      // 範囲指定中でない (np21nt: 始点が 2100 で失敗したあとの RangeEnd は 107。実機: 始点なしの RangeEnd 1, 0 も 107 (PROBE6 K53))
      d.rangeMode = 0;
      throw new PRError(107);
    }
    d.rangeCancelled = false;
    if (int(a, 1, 1) === 0) {
      // 解除。次の GetString は 2102 になる。RangeMode・CancelMode・RangeStart では消えない (実機: PROBE6 K49〜K52)
      d.range = null;
      d.rangeStart = null;
      d.rangeCancelled = true;
    } else if (d.outsideText()) {
      d.range = null;
      d.rangeMode = 0;
      d.rangeStart = null;
      throw new PRError(2100);
    } else {
      const s = d.rangeStart;
      d.range = { r1: s.row, c1: s.col, r2: d.row, c2: d.col, mode: d.rangeMode || 1 };
    }
    d.rangeMode = 0;
    d.rangeStart = null;
    return null;
  });
  const decorate = (ip: Interp, f: (c: import("../host.ts").Cell) => void) => {
    const d = doc(ip);
    const r = d.range;
    if (!r) return null;
    if (r.mode === 2 || r.mode === 3 || r.mode === 4) {
      const r1 = Math.min(r.r1, r.r2);
      const r2 = Math.max(r.r1, r.r2);
      d.applyAttr(r1, 0, r2, Math.max(0, ...rowsLen(d, r1, r2)) , false, f);
    } else if (r.mode === 5) {
      d.applyAttr(r.r1, r.c1, r.r2, r.c2, true, f);
    } else {
      // 文字単位: 終点の文字を含む
      d.applyAttr(r.r1, r.c1, r.r2, r.c2, false, f);
    }
    return touched(ip);
  };
  def(reg, ["Reverse", "反転"], (ip, a) => {
    const color = int(a, 0, 1);
    return decorate(ip, (c) => {
      c.reverse = color !== 0;
      if (color > 1) c.color = color;
    });
  });
  def(reg, ["Bold", "強調"], (ip, a) => {
    const color = int(a, 0, 1);
    return decorate(ip, (c) => {
      c.bold = color !== 0;
      if (color > 1) c.color = color;
    });
  });
  def(reg, ["Color", "文字色"], (ip, a) => {
    const color = int(a, 0, 1);
    return decorate(ip, (c) => {
      c.color = color === 0 ? undefined : color;
    });
  });
  def(reg, ["ClearStyle", "飾り消去"], (ip) =>
    decorate(ip, (c) => {
      c.color = undefined;
      c.reverse = undefined;
      c.underline = undefined;
      c.bold = undefined;
    }),
  );
  // 範囲の文字・罫線を空白にする (1:全部 2:文字のみ 3:罫線のみ)。消した文字の飾りも消える
  def(reg, ["Clear", "ｸﾘｱ"], (ip, a) => {
    const what = int(a, 0, 2);
    return decorate(ip, (c) => {
      const target = c.keisen ? what === 1 || what === 3 : what === 1 || what === 2;
      if (!target) return;
      for (const k of Object.keys(c)) delete (c as Record<string, unknown>)[k];
      Object.assign(c, { ch: " ", wide: false });
    });
  });

  // 罫線 (矩形の枠だけ)
  def(reg, ["KeisenMode", "罫線ﾓｰﾄﾞ"], (ip, a) => {
    const d = doc(ip);
    if (a[0] !== undefined) d.keisenHalf = int(a, 0) === 2;
    d.keisenStart = null;
    d.keisenEnd = null;
    return null;
  });
  def(reg, ["KeisenStart", "罫線始点"], (ip) => {
    const d = doc(ip);
    d.keisenStart = { row: d.row, col: d.col };
    return null;
  });
  def(reg, ["KeisenEnd", "罫線終点"], (ip) => {
    const d = doc(ip);
    d.keisenEnd = { row: d.row, col: d.col };
    return null;
  });
  def(reg, ["Keisen", "罫線"], (ip, a) => {
    const d = doc(ip);
    const s = d.keisenStart;
    const e = d.keisenEnd ?? { row: d.row, col: d.col };
    if (!s) return null;
    const mode = int(a, 0, 1);
    const color = a[2] === undefined ? undefined : int(a, 2);
    if (mode === 0) d.eraseBox(s.row, s.col, e.row, e.col);
    else d.drawBox(s.row, s.col, e.row, e.col, color);
    d.keisenStart = null;
    d.keisenEnd = null;
    return touched(ip);
  });
  // 斜線。文字の上に重ねる線として持ち、表示では線 (ブラウザ) か点字 (端末) で描く。線種・矢印は描き分けない
  def(reg, ["DiagonalMode", "斜線ﾓｰﾄﾞ"], (ip, a) => {
    const d = doc(ip);
    if (a[0] !== undefined) d.diagonalHalf = int(a, 0) === 2;
    if (a[1] !== undefined) d.diagonalGap = int(a, 1) === 2;
    d.keisenStart = null;
    d.keisenEnd = null;
    return null;
  });
  def(reg, ["DiagonalStart", "斜線始点"], (ip) => {
    const d = doc(ip);
    d.keisenStart = { row: d.row, col: d.col };
    return null;
  });
  def(reg, ["DiagonalEnd", "斜線終点"], (ip) => {
    const d = doc(ip);
    d.keisenEnd = { row: d.row, col: d.col };
    return null;
  });
  def(reg, ["Diagonal", "斜線"], (ip, a) => {
    const d = doc(ip);
    const s = d.keisenStart;
    const e = d.keisenEnd ?? { row: d.row, col: d.col };
    if (!s) return null;
    if (a[2] !== undefined) d.diagonalColor = int(a, 2);
    if (int(a, 0, 1) === 0) d.eraseDiagonal(s, e);
    else d.drawDiagonal(s, e, d.diagonalColor);
    d.keisenStart = null;
    d.keisenEnd = null;
    return touched(ip);
  });

  // 検索
  def(reg, ["SearchString", "文字検索"], (ip, a) => {
    const d = doc(ip);
    const needle = str(a, 0);
    const back = int(a, 1, 1) === 2;
    const fromCursor = int(a, 4, 0) === 1;
    d.lastSearch = { needle, back };
    if (!d.search(needle, back, fromCursor)) throw new PRError(1001, needle);
    return touched(ip);
  });
  def(reg, ["ContinueSearch", "検索継続"], (ip, a) => {
    const d = doc(ip);
    if (!d.lastSearch) throw new PRError(1001);
    const back = a[0] === undefined ? d.lastSearch.back : int(a, 0) === 2;
    if (!d.search(d.lastSearch.needle, back, false)) throw new PRError(1001, d.lastSearch.needle);
    return touched(ip);
  });

  def(reg, ["LoadDocument", "文書読込"], (_ip, a) => {
    throw new PRError(303, `文書の読み込みには対応していません: ${str(a, 0)}`);
  });
}

function rowsLen(d: import("../document.ts").TextDocument, r1: number, r2: number): number[] {
  const out: number[] = [];
  for (let r = r1; r <= r2; r++) out.push(d.lineLength(r) - 1);
  return out;
}
