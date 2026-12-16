// セルバッファ (screen/grid.ts) を端末へ差分で描く。
//
// PC-98 では SJIS の全角文字は常に 2 桁だったが、端末では Unicode の「幅が曖昧な文字」(○ □ │ など) が
// 1 桁で描かれることがある。レイアウトが崩れないよう、セルごとにカーソル位置を絶対指定して描き、
// 曖昧な文字を 1 桁で描く端末では右側に空白を補う。全角の罫線は 2 桁ぶんの罫線文字に展開する。

import { pc98HalfGlyph } from "../core/sjis.ts";
import type { Grid, TCell } from "../screen/grid.ts";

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
