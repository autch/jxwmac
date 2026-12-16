// 文書の代わりに使う文字画面。
//
// 一太郎の文書モデルは再現せず、行 × 桁のグリッドとして扱う。
// - 桁は半角単位 (1 始まり)。全角文字は 2 桁を占め、2 桁目のセルは cont=true
// - 行・桁は無制限 (行末より右や最終行より下へ移動して書くと、空白で埋める)
// - 1 行の表示幅は cols 桁 (既定 80)。それより右は表示しない
// - 罫線は全角 2 桁のセルで、文字を置き換えて描く。挿入・削除では動かず、罫線の上には文字を書けない
// - 文字を書いて一行文字数 (lineWidth 桁) を越えるときは、次の行の先頭へ折り返す。
//   BUGS.TXT は 72 桁 (36 字) で折り返す前提で、行末に続けて書いた情報行が次の行の先頭から始まるとしている

import type { Cell } from "./host.ts";
import { charWidth } from "./sjis.ts";

export type Attr = { color?: number; reverse?: boolean; underline?: boolean; bold?: boolean };

const BLANK: Cell = { ch: " ", wide: false };

/** 罫線の向き */
export const K = { U: 1, D: 2, L: 4, R: 8 } as const;

const KEISEN_CHARS: Record<number, string> = {
  [K.L]: "─", [K.R]: "─", [K.L | K.R]: "─",
  [K.U]: "│", [K.D]: "│", [K.U | K.D]: "│",
  [K.D | K.R]: "┌", [K.D | K.L]: "┐", [K.U | K.R]: "└", [K.U | K.L]: "┘",
  [K.U | K.D | K.R]: "├", [K.U | K.D | K.L]: "┤",
  [K.L | K.R | K.D]: "┬", [K.L | K.R | K.U]: "┴",
  [K.U | K.D | K.L | K.R]: "┼",
};

/**
 * 斜線。文字ではなく文字の上に重ねる線なので、セルとは別に持つ。
 * 座標は半角桁・行を単位とする 0 始まりの位置で、小数をとる (桁 c の中央は c + 0.5)。
 */
export type DiagonalLine = { x1: number; y1: number; x2: number; y2: number; color: number };

// 点字 (U+2800〜) の 1 文字は横 2 × 縦 4 のドット。ドット (x, y) のビット
const BRAILLE_BITS = [
  [0x01, 0x02, 0x04, 0x40],
  [0x08, 0x10, 0x20, 0x80],
];

export function keisenChar(bits: number): string {
  return KEISEN_CHARS[bits] ?? " ";
}

function blank(): Cell {
  return { ...BLANK };
}

/** 行末より右に書くときに間を埋める空白。行の中身には数えない。 */
function filler(): Cell {
  return { ...BLANK, fill: true };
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
  /** RangeEnd の確定モード 0 (解除) で範囲をやめたところ。GetString は 2101 でなく 2102 になる (np21nt: PROBE4 K36)。 */
  rangeCancelled = false;

  /** 改行で終わる行か (最後の行には改行マークがない)。 */
  hasReturn(r: number): boolean {
    return r < this.lines.length - 1;
  }

  /** カーソルが改行マーク (行末の全角 2 桁) の上にあるか。 */
  onReturnMark(): boolean {
    const n = this.contentLength(this.row);
    return this.hasReturn(this.row) && (this.col === n || this.col === n + 1);
  }

  /** 文書のない位置か: 最終行より下か、行末より右 (np21nt: PROBE3 G 項目、PROBE4 K35)。 */
  outsideText(): boolean {
    return this.row >= this.lines.length || this.col > this.contentLength(this.row);
  }
  /** 罫線・斜線モードの始点 */
  keisenStart: { row: number; col: number } | null = null;
  keisenEnd: { row: number; col: number } | null = null;
  keisenHalf = false;
  /** 斜線モードの列位置 (true: 半角、false: 全角) と行位置 (true: 行間、false: 通常) */
  diagonalHalf = false;
  diagonalGap = false;
  /** 斜線の色 (省略したときは前の設定) */
  diagonalColor = 1;
  diagonals: DiagonalLine[] = [];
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
    while (ln.length < c) ln.push(filler());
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

  /**
   * 行の中身の長さ (桁)。書いた空白や罫線を引いたときに足された空白は数え、
   * 行末より右へ移って書いたときに埋めた空白は数えない。GetString が返す範囲。
   */
  contentLength(r: number): number {
    const ln = this.lines[r] ?? [];
    let n = ln.length;
    while (n > 0 && ln[n - 1].fill) n--;
    return n;
  }

  cellAt(r: number, c: number): Cell | undefined {
    return this.lines[r]?.[c];
  }

  // ---- 入力 ----

  /**
   * 直前の insert で、文書のない位置 (最終行より下・行末より右・改行マークの上) へ上書きしようとして書けなかった文字があるか。
   * Insert はエラー 2001 を返す (実機: PROBE10 L05。最後の行の行末より右。ほかの位置で 2001 になるかは確かめていない)
   */
  refusedOutside = false;

  insert(text: string, attr: Attr = {}): void {
    this.refusedOutside = false;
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

  /** c 桁目以降で最初の罫線のセルの位置。なければ -1。 */
  private nextKeisen(ln: Cell[], c: number): number {
    for (let i = c; i < ln.length; i++) if (ln[i].keisen) return i;
    return -1;
  }

  private putChar(ch: string, attr: Attr): void {
    const w = charWidth(ch);
    // 上書きモードでは、最終行より下 (文書のない位置) には書けない。カーソルも動かない (np21nt)
    // 行末より右にも書けない (np21nt: PROBE4 K27・K28。"abc" の行の 10 桁目に上書きした Z は残らず、カーソルも動かない)
    // 改行マークの上にも書けない (実機: PROBE6 K41。"abc" の行の 4 桁目に上書きした Z は残らない)。
    // 改行マークのない最後の行の行末には書ける (実機: PROBE10 L01・L04・L06・L07)
    if (
      !this.insertMode &&
      (this.row >= this.lines.length || this.col > this.contentLength(this.row) || this.onReturnMark())
    ) {
      this.refusedOutside = true;
      return;
    }
    if (this.col + w > this.lineWidth && this.col > 0) {
      if (!this.insertMode && this.row + 1 >= this.lines.length) return;
      this.row++;
      this.col = 0;
    }
    const ln = this.line(this.row);
    // 罫線の上には書けない (np21nt: 縦線の上に上書きした文字は残らない)
    for (let i = 0; i < (this.insertMode ? 1 : w); i++) if (ln[this.col + i]?.keisen) return;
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
      // 罫線は動かない。右にある罫線の手前の空白を詰めて場所を作る (np21nt: 縦線の左に挿入しても縦線は同じ桁に残る)。
      // 空白が足りないときは書かない (確かめていない)
      const k = this.nextKeisen(ln, this.col);
      if (k >= 0) {
        for (let i = 1; i <= w; i++) {
          const c = ln[k - i];
          if (k - i < this.col || !c || c.ch !== " " || c.cont || c.keisen) return;
        }
        ln.splice(k - w, w);
      }
      ln.splice(this.col, 0, ...cells);
      // 罫線のある行は一行文字数までの空白で埋まっている。右に罫線がない位置に挿入したときは、はみ出した空白を落とす
      if (k < 0 && this.nextKeisen(ln, 0) >= 0) {
        while (ln.length > this.lineWidth && ln[ln.length - 1].ch === " " && !ln[ln.length - 1].keisen) ln.pop();
      }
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
      // 罫線は Delete で消えない (確かめていない)
      if (ln[this.col].keisen) continue;
      this.splitAt(ln, this.col);
      const w = ln[this.col].wide ? 2 : 1;
      // 罫線は動かない。右にある罫線の手前に空白を足す (np21nt: 縦線の左で Delete しても縦線は同じ桁に残る)
      const k = this.nextKeisen(ln, this.col + w);
      if (k >= 0) ln.splice(k, 0, ...Array.from({ length: w }, blank));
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
    this.diagonals = [];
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
    // 改行マークも全角で、その 2 桁目に来たら 1 桁目 (行末) へ (実機: PROBE6 K42)
    if (this.hasReturn(this.row) && this.col === this.contentLength(this.row) + 1) this.col--;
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

  /**
   * 矩形の枠を全角罫線で描く。始点と終点が同じ行 (列) なら横線 (縦線) を引く。
   * 罫線のセルは上下左右の向きを持ち、既存の罫線と重なると向きを合わせる (交点が ├ ┼ などになる)。
   */
  drawBox(r1: number, c1: number, r2: number, c2: number, color?: number): void {
    this.boxCells(r1, c1, r2, c2, (r, c, bits) => {
      const ln = this.line(r);
      // 罫線を引いた行は一行文字数まで空白で埋まる (np21nt: GetString で罫線のある行が 72 桁ぶん返り、
      // 罫線を消しても空白が残る)
      for (const cell of ln) if (cell.fill) delete cell.fill;
      while (ln.length < Math.max(c + 2, this.lineWidth)) ln.push(blank());
      const old = ln[c];
      const kb = (old?.keisen && old.wide ? (old.kb ?? 0) : 0) | bits;
      this.splitAt(ln, c);
      this.splitAt(ln, c + 2);
      const ch = keisenChar(kb);
      ln[c] = { ch, wide: true, keisen: true, kb, color: color ?? old?.color };
      ln[c + 1] = { ch: "", wide: false, cont: true, keisen: true, color: color ?? old?.color };
    });
    this.dirty = true;
  }

  /** 矩形の枠 (または線) の罫線を消す。ほかの線と交わる部分の向きは残す。 */
  eraseBox(r1: number, c1: number, r2: number, c2: number): void {
    this.boxCells(r1, c1, r2, c2, (r, c, bits) => {
      const ln = this.lines[r];
      const cell = ln?.[c];
      if (!cell?.keisen || !cell.wide) return;
      const kb = (cell.kb ?? 0) & ~bits;
      if (kb === 0) {
        ln[c] = blank();
        ln[c + 1] = blank();
      } else {
        cell.kb = kb;
        cell.ch = keisenChar(kb);
      }
    });
    this.dirty = true;
  }

  /** 枠を構成するセルと、そのセルでの線の向きを列挙する。全角罫線は偶数桁 (0 始まり) にそろえる。 */
  private boxCells(r1: number, c1: number, r2: number, c2: number, f: (r: number, c: number, bits: number) => void): void {
    if (r1 > r2) [r1, r2] = [r2, r1];
    if (c1 > c2) [c1, c2] = [c2, c1];
    c1 -= c1 % 2;
    c2 -= c2 % 2;
    if (r1 === r2 && c1 === c2) return;
    if (r1 === r2) {
      for (let c = c1; c <= c2; c += 2) f(r1, c, (c > c1 ? K.L : 0) | (c < c2 ? K.R : 0));
      return;
    }
    if (c1 === c2) {
      for (let r = r1; r <= r2; r++) f(r, c1, (r > r1 ? K.U : 0) | (r < r2 ? K.D : 0));
      return;
    }
    for (let c = c1; c <= c2; c += 2) {
      const h = (c > c1 ? K.L : 0) | (c < c2 ? K.R : 0);
      f(r1, c, h | (c === c1 || c === c2 ? K.D : 0));
      f(r2, c, h | (c === c1 || c === c2 ? K.U : 0));
    }
    for (let r = r1 + 1; r < r2; r++) {
      f(r, c1, K.U | K.D);
      f(r, c2, K.U | K.D);
    }
  }

  // ---- 斜線 ----

  /**
   * カーソル位置 (行・桁) を斜線の座標にする。半角は桁の中央、全角は全角 1 字 (偶数桁から 2 桁) の中央。
   * 通常は行の中央、行間はその行と次の行の間 (実機: PROBE9)。
   */
  private diagonalPoint(p: { row: number; col: number }): { x: number; y: number } {
    const x = this.diagonalHalf ? p.col + 0.5 : p.col - (p.col % 2) + 1;
    const y = this.diagonalGap ? p.row + 1 : p.row + 0.5;
    return { x, y };
  }

  private findDiagonal(a: { x: number; y: number }, b: { x: number; y: number }): number {
    return this.diagonals.findIndex(
      (l) =>
        (l.x1 === a.x && l.y1 === a.y && l.x2 === b.x && l.y2 === b.y) ||
        (l.x1 === b.x && l.y1 === b.y && l.x2 === a.x && l.y2 === a.y),
    );
  }

  /** 始点から終点へ斜線を引く。同じ線がすでにあれば色だけ変える。 */
  drawDiagonal(s: { row: number; col: number }, e: { row: number; col: number }, color: number): void {
    const a = this.diagonalPoint(s);
    const b = this.diagonalPoint(e);
    const i = this.findDiagonal(a, b);
    if (i >= 0) this.diagonals.splice(i, 1);
    this.diagonals.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, color });
    this.dirty = true;
  }

  /** 始点・終点が同じ (向きは問わない) 斜線を消す。一部だけ重なる線は消さない (確かめていない)。 */
  eraseDiagonal(s: { row: number; col: number }, e: { row: number; col: number }): void {
    const i = this.findDiagonal(this.diagonalPoint(s), this.diagonalPoint(e));
    if (i >= 0) this.diagonals.splice(i, 1);
    this.dirty = true;
  }

  /**
   * 斜線を、top 行目から rows 行 × cols 桁の範囲の点字で表す。キーは「行,桁」(表示上の位置)。
   * 半角 1 桁が横 2 × 縦 4 ドットになる。
   */
  private rasterDiagonals(rows: number): Map<string, { bits: number; color: number }> {
    const out = new Map<string, { bits: number; color: number }>();
    const plot = (X: number, Y: number, color: number) => {
      const r = Math.floor(Y / 4) - this.top;
      const c = Math.floor(X / 2);
      if (r < 0 || r >= rows || c < 0 || c >= this.cols) return;
      const k = `${r},${c}`;
      const cur = out.get(k) ?? { bits: 0, color };
      cur.bits |= BRAILLE_BITS[X - c * 2][Y - Math.floor(Y / 4) * 4];
      cur.color = color;
      out.set(k, cur);
    };
    for (const l of this.diagonals) {
      // ブレゼンハムの線分
      let x = Math.floor(l.x1 * 2);
      let y = Math.floor(l.y1 * 4);
      const x2 = Math.floor(l.x2 * 2);
      const y2 = Math.floor(l.y2 * 4);
      const dx = Math.abs(x2 - x);
      const dy = -Math.abs(y2 - y);
      const sx = x < x2 ? 1 : -1;
      const sy = y < y2 ? 1 : -1;
      let err = dx + dy;
      for (;;) {
        plot(x, y, l.color);
        if (x === x2 && y === y2) break;
        const e2 = 2 * err;
        if (e2 >= dy) {
          err += dy;
          x += sx;
        }
        if (e2 <= dx) {
          err += dx;
          y += sy;
        }
      }
    }
    return out;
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

  /** 斜線を、表示の座標 (top 行目を 0 とする) で返す。view() の後に呼ぶ。 */
  viewDiagonals(): DiagonalLine[] {
    return this.diagonals.map((l) => ({ ...l, y1: l.y1 - this.top, y2: l.y2 - this.top }));
  }

  /** 表示用に、top 行目から rows 行分のセルを返す。braille なら斜線を点字で重ねる。 */
  view(rows: number, braille = true): Cell[][] {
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
    // 斜線は空白のセルにだけ点字で重ねる。文字・罫線のあるセルは文字を見せる
    if (braille && this.diagonals.length) {
      for (const [k, { bits, color }] of this.rasterDiagonals(rows)) {
        const [r, c] = k.split(",").map(Number);
        const row = out[r];
        const cell = row[c];
        if (cell.keisen) continue;
        if (cell.ch === "　" || (cell.cont && row[c - 1]?.ch === "　")) {
          // 全角空白は半角 2 つに分けて、片方に重ねる
          const h = cell.cont ? c - 1 : c;
          const base = { ...row[h], ch: " ", wide: false, cont: undefined };
          row[h] = { ...base };
          row[h + 1] = { ...base };
        } else if (cell.ch !== " " || cell.cont) continue;
        row[c] = { ...row[c], ch: String.fromCodePoint(0x2800 + bits), color: color === 1 ? row[c].color : color };
      }
    }
    return out;
  }
}
