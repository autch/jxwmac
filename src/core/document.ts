// 文書の代わりに使う文字画面。
//
// 一太郎の文書モデルは再現せず、行 × 桁のグリッドとして扱う。
// - 桁は半角単位 (1 始まり)。全角文字は 2 桁を占め、2 桁目のセルは cont=true
// - 行・桁は無制限 (行末より右や最終行より下へ移動して書くと、空白で埋める)
// - 1 行の表示幅は cols 桁 (既定 80)。それより右は表示しない
// - 文字を書いて一行文字数 (lineWidth 桁) を越えるときは、次の行の先頭へ折り返す。
//   BUGS.TXT は 72 桁 (36 字) で折り返す前提で、行末に続けて書いた情報行が次の行の先頭から始まるとしている

import type { Cell } from "./host.ts";
import { charWidth } from "./sjis.ts";

export type Attr = { color?: number; reverse?: boolean; underline?: boolean; bold?: boolean };

const BLANK: Cell = { ch: " ", wide: false };

function blank(): Cell {
  return { ...BLANK };
}

export class TextDocument {
  lines: Cell[][] = [[]];
  /** 0 始まり */
  row = 0;
  col = 0;
  insertMode = true;
  readonly cols: number;
  /** 一行文字数 (半角桁)。 */
  lineWidth: number;
  /** 範囲指定 */
  rangeMode = 0;
  rangeStart: { row: number; col: number } | null = null;
  range: { r1: number; c1: number; r2: number; c2: number; mode: number } | null = null;
  /** 罫線・斜線モードの始点 */
  keisenStart: { row: number; col: number } | null = null;
  keisenEnd: { row: number; col: number } | null = null;
  keisenHalf = false;
  lastSearch: { needle: string; back: boolean } | null = null;
  /** 表示の先頭行 */
  top = 0;
  dirty = true;

  constructor(cols = 80, lineWidth = 72) {
    this.cols = cols;
    this.lineWidth = lineWidth;
  }

  private line(r: number): Cell[] {
    while (this.lines.length <= r) this.lines.push([]);
    return this.lines[r];
  }

  /** 桁 c まで空白で埋める。 */
  private pad(ln: Cell[], c: number): void {
    while (ln.length < c) ln.push(blank());
  }

  /** c 桁目が全角の 2 桁目なら、その全角文字を空白 2 つに崩す。 */
  private splitAt(ln: Cell[], c: number): void {
    if (c < ln.length && ln[c].cont && c > 0) {
      ln[c - 1] = blank();
      ln[c] = blank();
    }
  }

  get lineCount(): number {
    return this.lines.length;
  }

  lineText(r: number): string {
    const ln = this.lines[r] ?? [];
    return ln
      .filter((c) => !c.cont)
      .map((c) => c.ch)
      .join("");
  }

  /** 末尾の空白を除いた行の長さ (桁)。 */
  lineLength(r: number): number {
    const ln = this.lines[r] ?? [];
    let n = ln.length;
    while (n > 0 && ln[n - 1].ch === " " && !ln[n - 1].keisen && !ln[n - 1].reverse) n--;
    return n;
  }

  cellAt(r: number, c: number): Cell | undefined {
    return this.lines[r]?.[c];
  }

  // ---- 入力 ----

  insert(text: string, attr: Attr = {}): void {
    for (const ch of Array.from(text)) {
      if (ch === "\n") {
        this.insertReturn();
        continue;
      }
      if (ch === "\r") continue;
      this.putChar(ch, attr);
    }
    this.dirty = true;
  }

  private putChar(ch: string, attr: Attr): void {
    const w = charWidth(ch);
    if (this.col + w > this.lineWidth && this.col > 0) {
      this.row++;
      this.col = 0;
    }
    const ln = this.line(this.row);
    // 書いた文字は、カーソル位置にあった文字の飾り (色・反転など) を引き継ぐ。
    // BL.TXT は、カーソル位置の 1 文字に色を付けてから、そこへブロックを書いている。
    const base = this.col < ln.length ? ln[this.col] : undefined;
    const a: Attr = {
      ...(base ? { color: base.color, reverse: base.reverse, underline: base.underline, bold: base.bold } : {}),
      ...attr,
    };
    const cells: Cell[] = [{ ch, wide: w === 2, ...a }];
    if (w === 2) cells.push({ ch: "", wide: false, cont: true, ...a });
    this.pad(ln, this.col);
    this.splitAt(ln, this.col);
    if (this.insertMode) {
      ln.splice(this.col, 0, ...cells);
    } else {
      this.splitAt(ln, this.col + w);
      this.pad(ln, this.col + w);
      ln.splice(this.col, w, ...cells);
    }
    this.col += w;
  }

  insertReturn(n = 1): void {
    for (let i = 0; i < n; i++) {
      const ln = this.line(this.row);
      if (this.insertMode) {
        this.splitAt(ln, this.col);
        const rest = ln.splice(this.col);
        this.lines.splice(this.row + 1, 0, rest);
      }
      this.row++;
      this.col = 0;
      this.line(this.row);
    }
    this.dirty = true;
  }

  /** カーソル位置の文字を削除する (右側を詰める)。 */
  delete(n = 1): void {
    for (let i = 0; i < n; i++) {
      const ln = this.line(this.row);
      if (this.col >= ln.length) {
        // 行末: 次の行をつなげる
        if (this.row + 1 < this.lines.length) {
          this.pad(ln, this.col);
          ln.push(...this.lines[this.row + 1]);
          this.lines.splice(this.row + 1, 1);
        }
        continue;
      }
      this.splitAt(ln, this.col);
      const w = ln[this.col].wide ? 2 : 1;
      ln.splice(this.col, w);
    }
    this.dirty = true;
  }

  deleteLine(n = 1): void {
    for (let i = 0; i < n; i++) {
      if (this.row < this.lines.length) this.lines.splice(this.row, 1);
    }
    if (this.lines.length === 0) this.lines.push([]);
    this.col = 0;
    this.dirty = true;
  }

  deleteAll(): void {
    this.lines = [[]];
    this.row = 0;
    this.col = 0;
    this.top = 0;
    this.range = null;
    this.dirty = true;
  }

  // ---- カーソル ----

  jump(row?: number, col?: number): void {
    if (row !== undefined) this.row = Math.max(0, row);
    if (col !== undefined) this.col = Math.max(0, col);
    // 全角の 2 桁目に来たら 1 桁目へ
    const ln = this.lines[this.row];
    if (ln && ln[this.col]?.cont) this.col--;
    this.dirty = true;
  }

  moveRight(n = 1): void {
    for (let i = 0; i < n; i++) {
      const c = this.lines[this.row]?.[this.col];
      this.col += c?.wide ? 2 : 1;
    }
    this.dirty = true;
  }

  moveLeft(n = 1): void {
    for (let i = 0; i < n; i++) {
      if (this.col === 0) break;
      this.col--;
      if (this.lines[this.row]?.[this.col]?.cont) this.col--;
    }
    this.dirty = true;
  }

  moveUp(n = 1): void {
    this.jump(Math.max(0, this.row - n), this.col);
  }

  moveDown(n = 1): void {
    this.jump(this.row + n, this.col);
  }

  // ---- 属性 ----

  /** (r1,c1)〜(r2,c2) の範囲 (両端を含む) のセルに属性を付ける。block=true なら矩形。 */
  applyAttr(r1: number, c1: number, r2: number, c2: number, block: boolean, f: (c: Cell) => void): void {
    if (r1 > r2 || (r1 === r2 && c1 > c2)) [r1, c1, r2, c2] = [r2, c2, r1, c1];
    for (let r = r1; r <= r2; r++) {
      const ln = this.line(r);
      let from = 0;
      let to = ln.length - 1;
      if (block) {
        from = Math.min(c1, c2);
        to = Math.max(c1, c2);
        this.pad(ln, to + 1);
      } else {
        if (r === r1) from = c1;
        if (r === r2) {
          to = c2;
          this.pad(ln, to + 1);
        }
      }
      // 全角文字の途中で始まる・終わる場合は、その文字全体を含める
      if (ln[from]?.cont && from > 0) from--;
      if (ln[to]?.wide) to++;
      for (let c = from; c <= to && c < ln.length; c++) f(ln[c]);
    }
    this.dirty = true;
  }

  // ---- 罫線 ----

  /** 矩形の枠を罫線文字で描く (全角罫線)。 */
  drawBox(r1: number, c1: number, r2: number, c2: number, color?: number): void {
    if (r1 > r2) [r1, r2] = [r2, r1];
    if (c1 > c2) [c1, c2] = [c2, c1];
    // 全角罫線は偶数桁 (0 始まり) にそろえる
    c1 -= c1 % 2;
    c2 -= c2 % 2;
    const saveIns = this.insertMode;
    const put = (r: number, c: number, ch: string) => {
      const ln = this.line(r);
      this.pad(ln, c + 2);
      this.splitAt(ln, c);
      this.splitAt(ln, c + 2);
      ln[c] = { ch, wide: true, keisen: true, color };
      ln[c + 1] = { ch: "", wide: false, cont: true, keisen: true, color };
    };
    if (r1 === r2) {
      for (let c = c1; c <= c2; c += 2) put(r1, c, "─");
    } else if (c1 === c2) {
      for (let r = r1; r <= r2; r++) put(r, c1, "│");
    } else {
      put(r1, c1, "┌");
      put(r1, c2, "┐");
      put(r2, c1, "└");
      put(r2, c2, "┘");
      for (let c = c1 + 2; c < c2; c += 2) {
        put(r1, c, "─");
        put(r2, c, "─");
      }
      for (let r = r1 + 1; r < r2; r++) {
        put(r, c1, "│");
        put(r, c2, "│");
      }
    }
    this.insertMode = saveIns;
    this.dirty = true;
  }

  /** 矩形の枠の罫線を消す。 */
  eraseBox(r1: number, c1: number, r2: number, c2: number): void {
    if (r1 > r2) [r1, r2] = [r2, r1];
    if (c1 > c2) [c1, c2] = [c2, c1];
    c1 -= c1 % 2;
    c2 -= c2 % 2;
    for (let r = r1; r <= r2; r++) {
      const ln = this.lines[r];
      if (!ln) continue;
      for (let c = c1; c <= c2 + 1 && c < ln.length; c++) {
        const edge = r === r1 || r === r2 || c === c1 || c === c1 + 1 || c === c2 || c === c2 + 1;
        if (edge && ln[c].keisen) ln[c] = blank();
      }
    }
    this.dirty = true;
  }

  /** 文字列を探してカーソルを移す。見つからなければ false。 */
  search(needle: string, back: boolean, fromCursor: boolean): boolean {
    if (needle === "") return false;
    const n = this.lines.length;
    if (!back) {
      for (let r = this.row; r < n; r++) {
        const { text, cols } = this.textWithCols(r);
        const startCol = r === this.row ? this.col + (fromCursor ? 0 : 1) : 0;
        let from = cols.findIndex((c) => c >= startCol);
        if (from < 0) continue;
        const i = text.indexOf(needle, from);
        if (i >= 0) {
          this.jump(r, cols[i]);
          return true;
        }
        from = 0;
      }
    } else {
      for (let r = this.row; r >= 0; r--) {
        const { text, cols } = this.textWithCols(r);
        let limit = text.length;
        if (r === this.row) {
          const idx = cols.findIndex((c) => c >= this.col);
          limit = idx < 0 ? text.length : idx - (fromCursor ? 0 : 1);
          if (fromCursor) limit = Math.max(limit, 0);
        }
        if (limit < 0) continue;
        const i = text.lastIndexOf(needle, limit);
        if (i >= 0) {
          this.jump(r, cols[i]);
          return true;
        }
      }
    }
    return false;
  }

  /** 行の文字列と、各 UTF-16 位置の桁。 */
  private textWithCols(r: number): { text: string; cols: number[] } {
    const ln = this.lines[r] ?? [];
    let text = "";
    const cols: number[] = [];
    ln.forEach((c, i) => {
      if (c.cont) return;
      for (let k = 0; k < c.ch.length; k++) cols.push(i);
      text += c.ch;
    });
    return { text, cols };
  }

  /** 表示用に、top 行目から rows 行分のセルを返す。 */
  view(rows: number): Cell[][] {
    // カーソルが見えるように表示位置を動かす
    if (this.row < this.top) this.top = this.row;
    if (this.row >= this.top + rows) this.top = this.row - rows + 1;
    const out: Cell[][] = [];
    for (let i = 0; i < rows; i++) {
      const ln = this.lines[this.top + i] ?? [];
      const row: Cell[] = [];
      for (let c = 0; c < this.cols; c++) row.push(ln[c] ?? BLANK);
      // 右端で全角が切れる場合
      if (row[this.cols - 1].wide) row[this.cols - 1] = BLANK;
      out.push(row);
    }
    return out;
  }
}
