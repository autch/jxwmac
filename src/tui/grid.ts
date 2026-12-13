// 端末に描く 80×25 のセルバッファと差分描画。
//
// PC-98 では SJIS の全角文字は常に 2 桁だったが、端末では Unicode の「幅が曖昧な文字」(○ □ │ など) が
// 1 桁で描かれることがある。レイアウトが崩れないよう、セルごとにカーソル位置を絶対指定して描き、
// 曖昧な文字を 1 桁で描く端末では右側に空白を補う。全角の罫線は 2 桁ぶんの罫線文字に展開する。

import type { Cell } from "../core/host.ts";
import { charWidth, pc98HalfGlyph } from "../core/sjis.ts";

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
};

const BLANK: TCell = { ch: " ", wide: false, cont: false, fg: 0, reverse: false, underline: false, bold: false, keisen: false };

export function blankCell(): TCell {
  return { ...BLANK };
}

/** East Asian Width が A (曖昧) の主な範囲。 */
const AMBIGUOUS: [number, number][] = [
  [0x00a1, 0x00a1], [0x00a4, 0x00a4], [0x00a7, 0x00a8], [0x00aa, 0x00aa], [0x00ad, 0x00ae],
  [0x00b0, 0x00b4], [0x00b6, 0x00ba], [0x00bc, 0x00bf], [0x00c6, 0x00c6], [0x00d0, 0x00d0],
  [0x00d7, 0x00d8], [0x00de, 0x00e1], [0x00e6, 0x00e6], [0x00e8, 0x00ea], [0x00ec, 0x00ed],
  [0x00f0, 0x00f0], [0x00f2, 0x00f3], [0x00f7, 0x00fa], [0x00fc, 0x00fc], [0x00fe, 0x00fe],
  [0x0391, 0x03a9], [0x03b1, 0x03c9], [0x0401, 0x0401], [0x0410, 0x044f], [0x0451, 0x0451],
  [0x2010, 0x2010], [0x2013, 0x2016], [0x2018, 0x2019], [0x201c, 0x201d], [0x2020, 0x2022],
  [0x2024, 0x2027], [0x2030, 0x2030], [0x2032, 0x2033], [0x2035, 0x2035], [0x203b, 0x203b],
  [0x203e, 0x203e], [0x2103, 0x2103], [0x2109, 0x2109], [0x2113, 0x2113], [0x2116, 0x2116],
  [0x2121, 0x2122], [0x212b, 0x212b], [0x2160, 0x216b], [0x2170, 0x2179], [0x2190, 0x2199],
  [0x21d2, 0x21d2], [0x21d4, 0x21d4], [0x2200, 0x22ff], [0x2312, 0x2312], [0x2460, 0x24ff],
  [0x2500, 0x257f], [0x2580, 0x258f], [0x2592, 0x2595], [0x25a0, 0x25ff], [0x2605, 0x2606],
  [0x2609, 0x2609], [0x260e, 0x260f], [0x261c, 0x261c], [0x261e, 0x261e], [0x2640, 0x2640],
  [0x2642, 0x2642], [0x2660, 0x2661], [0x2663, 0x2665], [0x2667, 0x266a], [0x266c, 0x266d],
  [0x266f, 0x266f], [0x3248, 0x324f],
];

export function isAmbiguous(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  let lo = 0;
  let hi = AMBIGUOUS.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (cp < AMBIGUOUS[m][0]) hi = m - 1;
    else if (cp > AMBIGUOUS[m][1]) lo = m + 1;
    else return true;
  }
  return false;
}

/** 全角の罫線を 2 桁で描くときの右半分。 */
function keisenRight(ch: string): string {
  // 右へ線が伸びる文字は ─ (太線は ━)、それ以外は空白
  const heavy = "┏┗┣┳┻╋━┍┕┝┯┷┿";
  const light = "┌└├┬┴┼─┎┖┠┰┸╂";
  if (heavy.includes(ch)) return "━";
  if (light.includes(ch)) return "─";
  return " ";
}

export class Grid {
  readonly cols: number;
  readonly rows: number;
  cells: TCell[][];

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.cells = Array.from({ length: rows }, () => Array.from({ length: cols }, blankCell));
  }

  clear(): void {
    for (const r of this.cells) for (let c = 0; c < r.length; c++) r[c] = blankCell();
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

  /** 中核の Cell を置く。 */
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

export type RenderOptions = {
  /** 幅が曖昧な文字を端末が 2 桁で描くなら true。 */
  ambiguousWide: boolean;
  color: boolean;
};

const FG: Record<number, number> = { 2: 34, 3: 31, 4: 35, 5: 32, 6: 36, 7: 33 };

function sgr(c: TCell, color: boolean): string {
  const p = ["0"];
  if (c.bold) p.push("1");
  if (c.underline) p.push("4");
  if (c.reverse) p.push("7");
  if (color && c.fg && FG[c.fg]) p.push(String(FG[c.fg]));
  return `\x1b[${p.join(";")}m`;
}

function same(a: TCell, b: TCell): boolean {
  return (
    a.ch === b.ch &&
    a.wide === b.wide &&
    a.cont === b.cont &&
    a.fg === b.fg &&
    a.reverse === b.reverse &&
    a.underline === b.underline &&
    a.bold === b.bold &&
    a.keisen === b.keisen
  );
}

/** 前回の内容との差分を、端末へ送る文字列にする。 */
export function diff(prev: Grid | null, next: Grid, opt: RenderOptions): string {
  let out = "";
  let lastSgr = "";
  for (let r = 0; r < next.rows; r++) {
    for (let c = 0; c < next.cols; c++) {
      const cell = next.cells[r][c];
      if (cell.cont) continue;
      const old = prev?.cells[r][c];
      const right = cell.wide ? next.cells[r][c + 1] : undefined;
      const oldRight = cell.wide ? prev?.cells[r][c + 1] : undefined;
      if (old && same(old, cell) && (!cell.wide || (oldRight && same(oldRight, right!)))) continue;
      const s = sgr(cell, opt.color);
      if (s !== lastSgr) {
        out += s;
        lastSgr = s;
      }
      out += `\x1b[${r + 1};${c + 1}H`;
      let ch = cell.ch;
      const glyph = pc98HalfGlyph(ch);
      if (glyph) ch = glyph;
      if (ch === "" || ch < " ") ch = " ";
      if (cell.wide && cell.keisen && !opt.ambiguousWide) {
        // 全角の罫線: 2 桁ぶん描く
        out += ch + keisenRight(ch);
      } else if (cell.wide && isAmbiguous(ch) && !opt.ambiguousWide) {
        out += ch + " ";
      } else {
        out += ch;
      }
    }
  }
  if (out) out += "\x1b[0m";
  return out;
}
