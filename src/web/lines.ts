// 斜線を、どのセルに描くかに振り分ける。
//
// Canvas はセルの差分だけ描き直すので、線もセルごとに (セルの矩形で切り抜いて) 描く。
// セルの背景を塗った後・文字を描く前に線を引くと、文字が線の上に乗る (PC-98 のテキスト画面がグラフィックの上に重なるのと同じ)。
// ここではセルごとに「重なる線」を求め、前回と変わったセルを描き直せるよう、その並びを文字列 (key) にもする。

import type { GridLine } from "../screen/grid.ts";

export type CellLines = { lines: GridLine[]; key: string };

/**
 * 線が重なるセル (行 * cols + 桁) ごとに、その線を集める。
 * padX, padY (桁・行の単位) だけ線を太らせて数える。線の太さの半分とアンチエイリアスでにじむ分。
 * 文書のセルでないところ (isDoc が false) には描かない。
 */
export function cellLines(
  lines: GridLine[],
  cols: number,
  rows: number,
  padX: number,
  padY: number,
  isDoc: (r: number, c: number) => boolean,
): Map<number, CellLines> {
  const out = new Map<number, CellLines>();
  for (const l of lines) {
    const id = `${l.x1},${l.y1},${l.x2},${l.y2},${l.color}`;
    const add = (r: number, c: number) => {
      if (!isDoc(r, c)) return;
      const k = r * cols + c;
      const cur = out.get(k);
      if (cur) {
        cur.lines.push(l);
        cur.key += `;${id}`;
      } else out.set(k, { lines: [l], key: id });
    };
    const r0 = Math.max(0, Math.floor(Math.min(l.y1, l.y2) - padY));
    const r1 = Math.min(rows - 1, Math.floor(Math.max(l.y1, l.y2) + padY));
    for (let r = r0; r <= r1; r++) {
      // 行 r の帯 (上下に pad を足す) に入る部分の、横の範囲
      const lo = r - padY;
      const hi = r + 1 + padY;
      let t0 = 0;
      let t1 = 1;
      if (l.y1 === l.y2) {
        if (l.y1 < lo || l.y1 > hi) continue;
      } else {
        const ta = (lo - l.y1) / (l.y2 - l.y1);
        const tb = (hi - l.y1) / (l.y2 - l.y1);
        t0 = Math.max(0, Math.min(ta, tb));
        t1 = Math.min(1, Math.max(ta, tb));
        if (t0 > t1) continue;
      }
      const xa = l.x1 + (l.x2 - l.x1) * t0;
      const xb = l.x1 + (l.x2 - l.x1) * t1;
      const c0 = Math.max(0, Math.floor(Math.min(xa, xb) - padX));
      const c1 = Math.min(cols - 1, Math.floor(Math.max(xa, xb) + padX));
      for (let c = c0; c <= c1; c++) add(r, c);
    }
  }
  return out;
}
