// ダイアログの状態・描画・キー操作。端末にもブラウザにも依存しない (Grid に描き、KeyEvent を受ける)。

import type { Control, DialogResult, DialogSpec, KeyEvent } from "../core/host.ts";
import { strByteLength, strWidth } from "../core/sjis.ts";
import type { Value } from "../core/values.ts";
import type { Grid, TCell } from "./grid.ts";

/** ボタン・ラジオボタン・メニュー項目に表示する頭文字 (accel の "/" より前)。 */
export function accelChar(accel: string): string {
  return accel.split("/")[0] ?? "";
}

export function accelMatch(accel: string, key: string): boolean {
  if (!accel) return false;
  const [a, b] = accel.split("/");
  const k = key.normalize("NFKC").toUpperCase();
  return (!!a && a.normalize("NFKC").toUpperCase() === k) || (!!b && b.normalize("NFKC") === key.normalize("NFKC"));
}

/** メッセージを width 桁で折り返す。 */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const ch of Array.from(para)) {
      if (strWidth(line + ch) > width) {
        out.push(line);
        line = "";
      }
      line += ch;
    }
    out.push(line);
  }
  return out;
}

type Field = { text: string; pos: number; scroll: number };

/** クリックで反応する所。draw で描いた位置を覚える。item はラジオボタン・リストの項目 (1 始まり)。 */
type Hit = { row: number; c1: number; c2: number; control: number; item?: number };

export class DialogUI {
  private spec: DialogSpec;
  private top: number;
  private left: number;
  private innerTop: number;
  private innerLeft: number;
  private focusable: number[];
  private focus = 0;
  private fields = new Map<string, Field>();
  private sel = new Map<string, number>();
  private listTop = new Map<string, number>();
  private checks = new Map<string, number>();
  private hits: Hit[] = [];

  constructor(spec: DialogSpec, cols: number, rows: number) {
    this.spec = spec;
    const w = Math.min(spec.w, cols - 2);
    const h = Math.min(spec.h, rows - 3);
    // (x, y) はダイアログの左下。x=1 が画面左端、y=1 が画面下から 2 行目
    let left = spec.x - 1;
    if (left + w + 1 >= cols) left = cols - w - 2;
    let bottom = rows - 1 - spec.y;
    let top = bottom - h - 1;
    if (top < 1) {
      top = 1;
      bottom = top + h + 1;
    }
    this.top = top;
    this.left = Math.max(0, left);
    this.innerTop = top + 1;
    this.innerLeft = this.left + 1;
    this.w = w;
    this.h = h;
    this.focusable = [];
    spec.controls.forEach((c, i) => {
      if (c.type === "static" || c.type === "line") return;
      if (spec.disabled.has(c.name)) return;
      this.focusable.push(i);
      if (c.type === "text") this.fields.set(c.name, { text: c.value, pos: Array.from(c.value).length, scroll: 0 });
      if (c.type === "number" || c.type === "float") {
        const t = String(c.value);
        this.fields.set(c.name, { text: t, pos: t.length, scroll: 0 });
      }
      if (c.type === "radio") this.sel.set(c.name, Math.max(1, Math.min(c.items.length, c.value)));
      if (c.type === "list") {
        this.sel.set(c.name, Math.max(1, Math.min(c.items.length, c.value)));
        this.listTop.set(c.name, 0);
      }
      if (c.type === "check") this.checks.set(c.name, c.value ? 1 : 0);
    });
    // リストにつながった文字フィールドへ初期値を入れる
    for (const c of spec.controls) if (c.type === "list" && c.link) this.syncLink(c);
  }

  private w: number;
  private h: number;

  private at(x: number, y: number): [number, number] {
    return [this.innerTop + y - 1, this.innerLeft + x - 1];
  }

  private get current(): Control | undefined {
    return this.spec.controls[this.focusable[this.focus]];
  }

  draw(g: Grid): { row: number; col: number } | null {
    g.box(this.top, this.left, this.innerTop + this.h, this.innerLeft + this.w);
    const maxCol = this.innerLeft + this.w;
    let cursor: { row: number; col: number } | null = null;
    this.hits = [];
    const hit = (row: number, c1: number, c2: number, control: number, item?: number) => {
      if (this.focusable.includes(control)) this.hits.push({ row, c1, c2: Math.min(c2, maxCol), control, item });
    };
    this.spec.controls.forEach((c, i) => {
      const focused = this.focusable[this.focus] === i;
      if ("title" in c && c.title) {
        const [r, col] = this.at(c.title.x, c.title.y);
        g.text(r, col, c.title.text, {}, maxCol);
      }
      switch (c.type) {
        case "static": {
          const [r, col] = this.at(c.x, c.y);
          g.text(r, col, c.text, {}, maxCol);
          break;
        }
        case "line": {
          if (c.y1 === c.y2) {
            const [r, c1] = this.at(Math.min(c.x1, c.x2), c.y1);
            // 1 桁ずつ半角の線で塗る (全角幅の文字で書くと、隣に書いた文字が前の文字を崩す)
            g.fill(r, c1, Math.min(c1 + Math.abs(c.x2 - c.x1) + 1, maxCol), { ch: "─" });
          } else {
            const [r1, col] = this.at(c.x1, Math.min(c.y1, c.y2));
            for (let k = 0; k <= Math.abs(c.y2 - c.y1); k++) g.text(r1 + k, col, "│", {}, maxCol);
          }
          break;
        }
        case "text":
        case "number":
        case "float": {
          const width = c.type === "float" ? 17 : c.width;
          const [r, col] = this.at(c.x, c.y);
          const f = this.fields.get(c.name)!;
          const chars = Array.from(f.text);
          // カーソルが見えるようにずらす
          if (f.pos < f.scroll) f.scroll = f.pos;
          // 欄がちょうど埋まっているときは、カーソルを欄のすぐ右に置く (ずらさない)
          while (strWidth(chars.slice(f.scroll, f.pos).join("")) > width) f.scroll++;
          const shown = chars.slice(f.scroll).join("");
          g.fill(r, col, Math.min(col + width, maxCol), { underline: true });
          g.text(r, col, shown, { underline: true }, Math.min(col + width, maxCol));
          hit(r, col, col + width, i);
          if (focused) cursor = { row: r, col: col + strWidth(chars.slice(f.scroll, f.pos).join("")) };
          break;
        }
        case "radio": {
          let [r, col] = this.at(c.x, c.y);
          const s = this.sel.get(c.name)!;
          c.items.forEach((it, k) => {
            const label = `(${k + 1 === s ? "*" : " "})${it.label}`;
            const attr: Partial<TCell> = focused && k + 1 === s ? { reverse: true } : {};
            const end = g.text(r, col, label, attr, maxCol);
            hit(r, col, end, i, k + 1);
            if (c.vertical) r++;
            else col = end + 2;
          });
          break;
        }
        case "check": {
          const [r, col] = this.at(c.x, c.y);
          const on = this.checks.get(c.name);
          const end = g.text(r, col, `[${on ? "x" : " "}]${c.label}`, focused ? { reverse: true } : {}, maxCol);
          hit(r, col, end, i);
          break;
        }
        case "list": {
          const [r, col] = this.at(c.x, c.y);
          const s = this.sel.get(c.name)!;
          let topIdx = this.listTop.get(c.name)!;
          if (s - 1 < topIdx) topIdx = s - 1;
          if (s - 1 >= topIdx + c.height) topIdx = s - c.height;
          this.listTop.set(c.name, topIdx);
          for (let k = 0; k < c.height; k++) {
            const it = c.items[topIdx + k];
            const attr: Partial<TCell> = topIdx + k + 1 === s ? (focused ? { reverse: true } : { underline: true }) : {};
            g.fill(r + k, col, Math.min(col + c.width, maxCol), attr);
            if (it) g.text(r + k, col, it.label, attr, Math.min(col + c.width, maxCol));
            if (it) hit(r + k, col, col + c.width, i, topIdx + k + 1);
          }
          break;
        }
        case "button": {
          const [r, col] = this.at(c.x, c.y);
          const a = accelChar(c.accel);
          const end = g.text(r, col, `[${a ? a + " " : ""}${c.label}]`, focused ? { reverse: true } : {}, maxCol);
          hit(r, col, end, i);
          break;
        }
      }
    });
    return cursor;
  }

  private syncLink(list: Extract<Control, { type: "list" }>): void {
    if (!list.link) return;
    const f = this.fields.get(list.link);
    const it = list.items[(this.sel.get(list.name) ?? 1) - 1];
    if (f && it) {
      f.text = it.label;
      f.pos = Array.from(f.text).length;
      f.scroll = 0;
    }
  }

  private moveFocus(d: number): void {
    const n = this.focusable.length;
    if (n === 0) return;
    this.focus = (this.focus + d + n) % n;
  }

  private result(pressed: string | null): DialogResult | "beep" {
    const m = new Map<string, Value>();
    for (const c of this.spec.controls) {
      switch (c.type) {
        case "text":
          m.set(c.name, this.fields.get(c.name)?.text ?? c.value);
          break;
        case "number":
        case "float": {
          const t = (this.fields.get(c.name)?.text ?? "").trim();
          const v = t === "" ? 0 : Number(t);
          if (!Number.isFinite(v)) return "beep";
          if (c.type === "number" && (v < c.min || v > c.max || !Number.isInteger(v))) return "beep";
          m.set(c.name, v);
          break;
        }
        case "radio":
          m.set(c.name, this.sel.get(c.name) ?? c.value);
          break;
        case "check":
          m.set(c.name, this.checks.get(c.name) ?? c.value);
          break;
        case "list": {
          const it = c.items[(this.sel.get(c.name) ?? 1) - 1];
          m.set(c.name, it ? it.key : null);
          break;
        }
        case "button":
          m.set(c.name, c.name === pressed ? c.number : 0);
          break;
      }
    }
    return m;
  }

  key(k: KeyEvent): DialogResult | "cancel" | "beep" | null {
    const c = this.current;
    if (k.key === "{ESC}") return "cancel";
    if (k.key === "{ENTER}") {
      if (c?.type === "button") return this.result(c.name);
      return this.result(null);
    }
    if (k.key === "{TAB}") {
      this.moveFocus(k.shift ? -1 : 1);
      return null;
    }
    // フィールドの編集
    if (c && (c.type === "text" || c.type === "number" || c.type === "float")) {
      const f = this.fields.get(c.name)!;
      const chars = Array.from(f.text);
      switch (k.key) {
        case "{LEFT}":
          f.pos = Math.max(0, f.pos - 1);
          return null;
        case "{RIGHT}":
          f.pos = Math.min(chars.length, f.pos + 1);
          return null;
        case "{HOME}":
          f.pos = 0;
          return null;
        case "{END}":
          f.pos = chars.length;
          return null;
        case "{BS}":
          if (f.pos > 0) {
            chars.splice(f.pos - 1, 1);
            f.pos--;
            f.text = chars.join("");
          }
          return null;
        case "{DEL}":
          chars.splice(f.pos, 1);
          f.text = chars.join("");
          return null;
        case "{UP}":
          this.moveFocus(-1);
          return null;
        case "{DOWN}":
          this.moveFocus(1);
          return null;
      }
      if (k.kind === 0 && !k.ctrl) {
        const ins = Array.from(k.key);
        if (c.type !== "text" && !/^[0-9+\-.eE]$/.test(k.key)) return "beep";
        const next = [...chars.slice(0, f.pos), ...ins, ...chars.slice(f.pos)].join("");
        const limit = c.type === "text" ? c.maxLen : c.type === "number" ? c.width + 1 : 17;
        if (strByteLength(next) > limit) return "beep";
        f.text = next;
        f.pos += ins.length;
        return null;
      }
      return null;
    }
    if (c?.type === "list") {
      const s = this.sel.get(c.name)!;
      if (k.key === "{UP}" && s > 1) this.sel.set(c.name, s - 1);
      else if (k.key === "{DOWN}" && s < c.items.length) this.sel.set(c.name, s + 1);
      else if (k.key === "{ROLLUP}") this.sel.set(c.name, Math.min(c.items.length, s + c.height));
      else if (k.key === "{ROLLDOWN}") this.sel.set(c.name, Math.max(1, s - c.height));
      else if (k.key === "{UP}" || k.key === "{DOWN}") return null;
      else return this.common(k);
      this.syncLink(c);
      return null;
    }
    if (c?.type === "radio") {
      const s = this.sel.get(c.name)!;
      const n = c.items.length;
      const prev = c.vertical ? "{UP}" : "{LEFT}";
      const next = c.vertical ? "{DOWN}" : "{RIGHT}";
      if (k.key === prev) {
        this.sel.set(c.name, s > 1 ? s - 1 : n);
        return null;
      }
      if (k.key === next || k.key === " ") {
        this.sel.set(c.name, s < n ? s + 1 : 1);
        return null;
      }
    }
    // 頭文字は、フォーカスのあるラジオボタンの項目を優先する (POKER は 5 組とも N/Y)
    if (c?.type === "radio" && k.kind === 0 && !k.ctrl) {
      const i = c.items.findIndex((it) => accelMatch(it.accel, k.key));
      if (i >= 0) {
        this.sel.set(c.name, i + 1);
        return null;
      }
    }
    if (c?.type === "check" && k.key === " ") {
      this.checks.set(c.name, this.checks.get(c.name) ? 0 : 1);
      return null;
    }
    return this.common(k);
  }

  /**
   * 画面の (row, col) をクリックしたとき。そのコントロールにフォーカスを移し、
   * 文字の欄ならカーソルをそこへ、ラジオボタン・リストならその項目を選び、チェックボックスは切り替え、
   * ボタンは押したことにする。コントロールのない所は何もしない。
   */
  click(row: number, col: number): DialogResult | "beep" | null {
    const h = this.hits.find((x) => x.row === row && col >= x.c1 && col < x.c2);
    if (!h) return null;
    this.focus = this.focusable.indexOf(h.control);
    const c = this.spec.controls[h.control];
    switch (c.type) {
      case "text":
      case "number":
      case "float": {
        const f = this.fields.get(c.name)!;
        const chars = Array.from(f.text);
        // クリックした桁にかかる文字の前へ。文字より右なら末尾へ
        let pos = f.scroll;
        let x = h.c1;
        while (pos < chars.length && x + strWidth(chars[pos]) <= col) x += strWidth(chars[pos++]);
        f.pos = pos;
        return null;
      }
      case "radio":
        this.sel.set(c.name, h.item!);
        return null;
      case "list":
        this.sel.set(c.name, h.item!);
        this.syncLink(c);
        return null;
      case "check":
        this.checks.set(c.name, this.checks.get(c.name) ? 0 : 1);
        return null;
      case "button":
        return this.result(c.name);
    }
    return null;
  }

  /** 移動と頭文字。 */
  private common(k: KeyEvent): DialogResult | "cancel" | "beep" | null {
    if (k.key === "{UP}" || k.key === "{LEFT}") {
      this.moveFocus(-1);
      return null;
    }
    if (k.key === "{DOWN}" || k.key === "{RIGHT}") {
      this.moveFocus(1);
      return null;
    }
    if (k.kind !== 0 || k.ctrl) return null;
    for (let fi = 0; fi < this.focusable.length; fi++) {
      const c = this.spec.controls[this.focusable[fi]];
      if (c.type === "button" && accelMatch(c.accel, k.key)) return this.result(c.name);
      if (c.type === "radio") {
        const i = c.items.findIndex((it) => accelMatch(it.accel, k.key));
        if (i >= 0) {
          this.sel.set(c.name, i + 1);
          this.focus = fi;
          return null;
        }
      }
    }
    return null;
  }
}
