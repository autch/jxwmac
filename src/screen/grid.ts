// 80×25 の文字画面のセルバッファ。端末にもブラウザにも依存しない。
//
// 全角の文字は 2 セルを使い、右のセルを cont にする。描くのはホストの仕事 (端末は tui/ansi.ts)。

import type { Cell } from "../core/host.ts";
import { charWidth } from "../core/sjis.ts";

export type TCell = {
  ch: string;
  /** 2 桁ぶんの文字 (次のセルは cont) */
  wide: boolean;
  cont: boolean;
  fg: number; // 0:既定 1-7: 一太郎の色番号
  reverse: boolean;
  underline: boolean;
  bold: boolean;
  keisen: boolean;
  /** 文書のセル (斜線を重ねてよい)。ダイアログなどで上書きしたセルは false になる。 */
  doc?: boolean;
};

/** 画面に重ねる線。座標は画面の左上を 0 とする桁・行の単位 (小数)。 */
export type GridLine = { x1: number; y1: number; x2: number; y2: number; color: number };

const BLANK: TCell = { ch: " ", wide: false, cont: false, fg: 0, reverse: false, underline: false, bold: false, keisen: false };

export function blankCell(): TCell {
  return { ...BLANK };
}

export class Grid {
  readonly cols: number;
  readonly rows: number;
  cells: TCell[][];
  /** 文書のセル (doc) の上にだけ見える線 (斜線)。描くのはホスト。 */
  lines: GridLine[] = [];

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.cells = Array.from({ length: rows }, () => Array.from({ length: cols }, blankCell));
  }

  clear(): void {
    for (const r of this.cells) for (let c = 0; c < r.length; c++) r[c] = blankCell();
    this.lines = [];
  }

  /** c 桁に 1 セル置く。全角の途中を壊す場合は空白にする。 */
  set(r: number, c: number, cell: TCell): void {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return;
    const row = this.cells[r];
    if (row[c].cont && c > 0) row[c - 1] = blankCell();
    if (row[c].wide && c + 1 < this.cols) row[c + 1] = blankCell();
    if (cell.wide) {
      if (c + 1 >= this.cols) {
        row[c] = blankCell();
        return;
      }
      if (row[c + 1].wide && c + 2 < this.cols) row[c + 2] = blankCell();
      row[c] = cell;
      row[c + 1] = { ...cell, ch: "", wide: false, cont: true };
    } else {
      row[c] = cell;
    }
  }

  /** 文字列を書く。書き終えた桁を返す。maxCol を越える部分は書かない。 */
  text(r: number, c: number, s: string, attr: Partial<TCell> = {}, maxCol = this.cols): number {
    for (const ch of Array.from(s)) {
      const w = charWidth(ch);
      if (c + w > maxCol) break;
      this.set(r, c, { ...BLANK, ...attr, ch, wide: w === 2, cont: false });
      c += w;
    }
    return c;
  }

  fill(r: number, c1: number, c2: number, attr: Partial<TCell> = {}): void {
    for (let c = c1; c < c2; c++) this.set(r, c, { ...BLANK, ...attr });
  }

  /** 中核の Cell を文書のセルとして置く。 */
  putCore(r: number, c: number, cell: Cell): void {
    if (cell.cont) return;
    this.set(r, c, {
      ch: cell.ch,
      wide: cell.wide,
      cont: false,
      fg: cell.color ?? 0,
      reverse: !!cell.reverse,
      underline: !!cell.underline,
      bold: !!cell.bold,
      keisen: !!cell.keisen,
      doc: true,
    });
  }

  /** 箱を描く (外枠の座標)。中は空白で塗る。 */
  box(top: number, left: number, bottom: number, right: number, attr: Partial<TCell> = {}): void {
    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        let ch = " ";
        if (r === top || r === bottom) ch = "─";
        if (c === left || c === right) ch = "│";
        if (r === top && c === left) ch = "┌";
        if (r === top && c === right) ch = "┐";
        if (r === bottom && c === left) ch = "└";
        if (r === bottom && c === right) ch = "┘";
        this.set(r, c, { ...BLANK, ...attr, ch });
      }
    }
  }
}
