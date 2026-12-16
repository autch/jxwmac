// セルバッファを Canvas に描く。
//
// 1 セルは PC-98 の文字画面と同じ 8×16 ドット (80×25 で 640×400) を単位にして、表示の大きさに合わせて拡大する。
// 文字はフォントで描き、セルの幅に収まらなければ横に縮める。
// 罫線 (U+2500..U+254B) と点字 (U+2800..U+28FF、斜線を描くのに使う) はフォントに頼らず線と点で描く。
// こうするとフォントによらず隣のセルと途切れずにつながる。

import { pc98HalfGlyph } from "../core/sjis.ts";
import type { Grid, TCell } from "../screen/grid.ts";

export const CELL_W = 8;
export const CELL_H = 16;

const BG = "#000000";
/** 一太郎の色番号 (0 は既定)。1:白 2:青 3:赤 4:紫 5:緑 6:水色 7:黄。PC-98 のデジタル 8 色。 */
const PALETTE = ["#ffffff", "#ffffff", "#3050ff", "#ff2020", "#ff30ff", "#20ff20", "#20ffff", "#ffff20"];

export const FONT_FAMILY = `"BIZ UDGothic", "MS Gothic", "Osaka-Mono", "Noto Sans Mono CJK JP", "Noto Sans CJK JP", "Migu 1M", monospace`;

/**
 * 罫線の腕の太さ。U+2500 からの順に、上・右・下・左を 0 (なし) 1 (細) 2 (太) で表す。
 * 2504..250B は点線 (d3: 3 つに切る、d4: 4 つに切る)。
 */
const BOX: string[] = [
  "0101", "0202", "1010", "2020", "0101d3", "0202d3", "1010d3", "2020d3",
  "0101d4", "0202d4", "1010d4", "2020d4", "0110", "0210", "0120", "0220",
  "0011", "0012", "0021", "0022", "1100", "1200", "2100", "2200",
  "1001", "1002", "2001", "2002", "1110", "1210", "2110", "1120",
  "2120", "2210", "1220", "2220", "1011", "1012", "2011", "1021",
  "2021", "2012", "1022", "2022", "0111", "0112", "0211", "0212",
  "0121", "0122", "0221", "0222", "1101", "1102", "1201", "1202",
  "2101", "2102", "2201", "2202", "1111", "1112", "1211", "1212",
  "2111", "1121", "2121", "2112", "2211", "1122", "1221", "2212",
  "1222", "2122", "2221", "2222",
];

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

export class CanvasScreen {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cols: number;
  private rows: number;
  /** 1 ドット (640×400 の座標) あたりの画素数 */
  private scale = 1;
  private front: Grid | null = null;
  private last: Grid | null = null;

  constructor(canvas: HTMLCanvasElement, cols: number, rows: number) {
    this.canvas = canvas;
    this.cols = cols;
    this.rows = rows;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D が使えません");
    this.ctx = ctx;
    this.resize();
  }

  /** 表示の大きさが変わったら呼ぶ。全体を描き直す。 */
  resize(): void {
    const dpr = globalThis.devicePixelRatio || 1;
    const cssW = this.canvas.clientWidth || this.cols * CELL_W;
    this.scale = Math.max(1, (cssW * dpr) / (this.cols * CELL_W));
    this.canvas.width = Math.round(this.cols * CELL_W * this.scale);
    this.canvas.height = Math.round(this.rows * CELL_H * this.scale);
    const ctx = this.ctx;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.font = `${Math.round(CELL_H * this.scale * 0.94)}px ${FONT_FAMILY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    this.front = null;
    if (this.last) this.draw(this.last);
  }

  /** 前回との差分だけ描く。 */
  draw(next: Grid): void {
    const prev = this.front;
    for (let r = 0; r < next.rows; r++) {
      const row = next.cells[r];
      for (let c = 0; c < next.cols; c++) {
        const cell = row[c];
        if (cell.cont) continue;
        if (prev) {
          const old = prev.cells[r][c];
          if (same(old, cell) && (!cell.wide || same(prev.cells[r][c + 1], row[c + 1]))) continue;
        }
        this.drawCell(r, c, cell, cell.wide ? 2 : 1);
      }
    }
    this.front = next;
    this.last = next;
  }

  private x(c: number): number {
    return Math.round(c * CELL_W * this.scale);
  }

  private y(r: number): number {
    return Math.round(r * CELL_H * this.scale);
  }

  private drawCell(r: number, c: number, cell: TCell, span: number): void {
    const ctx = this.ctx;
    const x = this.x(c);
    const y = this.y(r);
    const w = this.x(c + span) - x;
    const h = this.y(r + 1) - y;
    let fg = PALETTE[cell.fg] ?? PALETTE[0];
    let bg = BG;
    if (cell.reverse) [fg, bg] = [bg, fg];
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = fg;

    let ch = cell.ch;
    const glyph = pc98HalfGlyph(ch);
    if (glyph) ch = glyph;
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x2500 && cp < 0x2500 + BOX.length) this.drawBox(BOX[cp - 0x2500], x, y, w, h);
    else if (cp >= 0x2800 && cp <= 0x28ff) this.drawBraille(cp - 0x2800, x, y, w, h);
    else if (cp > 0x20) this.drawGlyph(ch, x, y, w, h, cell.bold);
    if (cell.underline) {
      const t = Math.max(1, Math.round(this.scale));
      ctx.fillRect(x, y + h - t, w, t);
    }
  }

  private drawGlyph(ch: string, x: number, y: number, w: number, h: number, bold: boolean): void {
    const ctx = this.ctx;
    const mw = ctx.measureText(ch).width;
    const sx = mw > w ? w / mw : 1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.translate(x + w / 2, y + h / 2 + this.scale * 0.5);
    ctx.scale(sx, 1);
    ctx.fillText(ch, 0, 0);
    if (bold) ctx.fillText(ch, Math.max(1, this.scale * 0.6), 0);
    ctx.restore();
  }

  private drawBox(spec: string, x: number, y: number, w: number, h: number): void {
    const ctx = this.ctx;
    const thin = Math.max(1, Math.round(this.scale));
    const thick = Math.max(2, Math.round(this.scale * 2));
    const t = (k: string) => (k === "2" ? thick : k === "1" ? thin : 0);
    const [up, right, down, left] = [t(spec[0]), t(spec[1]), t(spec[2]), t(spec[3])];
    const cx = x + Math.floor(w / 2);
    const cy = y + Math.floor(h / 2);
    // 交わる所が欠けないよう、腕を中心の向こうまで (縦横の太い方の半分) 伸ばす
    const hw = Math.max(up, down);
    const vw = Math.max(left, right);
    const dashes = spec.length > 4 ? Number(spec[5]) : 0;
    const hline = (x0: number, x1: number, th: number) => {
      if (!dashes) return ctx.fillRect(x0, cy - Math.floor(th / 2), x1 - x0, th);
      const seg = (x1 - x0) / dashes;
      for (let i = 0; i < dashes; i++) ctx.fillRect(Math.round(x0 + i * seg), cy - Math.floor(th / 2), Math.round(seg * 0.6), th);
    };
    const vline = (y0: number, y1: number, th: number) => {
      if (!dashes) return ctx.fillRect(cx - Math.floor(th / 2), y0, th, y1 - y0);
      const seg = (y1 - y0) / dashes;
      for (let i = 0; i < dashes; i++) ctx.fillRect(cx - Math.floor(th / 2), Math.round(y0 + i * seg), th, Math.round(seg * 0.6));
    };
    if (dashes) {
      if (left) hline(x, x + w, left);
      if (up) vline(y, y + h, up);
      return;
    }
    if (left) hline(x, cx + Math.ceil(hw / 2), left);
    if (right) hline(cx - Math.floor(hw / 2), x + w, right);
    if (up) vline(y, cy + Math.ceil(vw / 2), up);
    if (down) vline(cy - Math.floor(vw / 2), y + h, down);
  }

  /** 点字の 8 点 (左列 1,2,3,7、右列 4,5,6,8) を、セルを 2×4 に分けた升目として塗る。 */
  private drawBraille(bits: number, x: number, y: number, w: number, h: number): void {
    const dots: [number, number][] = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]];
    dots.forEach(([dc, dr], i) => {
      if (!(bits & (1 << i))) return;
      const x0 = x + Math.round((w * dc) / 2);
      const x1 = x + Math.round((w * (dc + 1)) / 2);
      const y0 = y + Math.round((h * dr) / 4);
      const y1 = y + Math.round((h * (dr + 1)) / 4);
      this.ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    });
  }
}
