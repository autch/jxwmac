// 端末で動くホスト。
//
// 画面の構成 (80×25):
//   0 行目      タイトル
//   1〜22 行目  文書 (文字画面)
//   23 行目     ガイダンスライン
//   24 行目     コマンド表示
// ダイアログ・メニュー・メッセージは、文書の上に重ねて描く。

import { PRError } from "../core/errors.ts";
import type {
  Control,
  DialogResult,
  DialogSpec,
  Host,
  KeyEvent,
  MenuSpec,
  ScreenView,
} from "../core/host.ts";
import { strByteLength, strWidth } from "../core/sjis.ts";
import type { Value } from "../core/values.ts";
import { Grid, diff, type RenderOptions, type TCell } from "./grid.ts";
import { KeyQueue } from "./keys.ts";

export type TuiOptions = Partial<RenderOptions> & {
  input?: NodeJS.ReadStream;
  output?: NodeJS.WriteStream;
};

type Overlay = (g: Grid) => { row: number; col: number } | null;

const DOC_TOP = 1;
const GUIDE_ROW = 23;
const CMD_ROW = 24;

export class TuiHost implements Host {
  readonly cols = 80;
  readonly rows = 25;
  readonly docRows = 22;
  private keys = new KeyQueue();
  private front: Grid | null = null;
  private view: ScreenView | null = null;
  private overlays: Overlay[] = [];
  private opt: RenderOptions;
  private input: NodeJS.ReadStream;
  private output: NodeJS.WriteStream;
  private aborted = false;
  private started = false;
  private onData = (d: Buffer | string) => this.keys.feed(d.toString());
  private onResize = () => {
    this.front = null;
    this.paint();
  };

  constructor(o: TuiOptions = {}) {
    this.opt = { ambiguousWide: o.ambiguousWide ?? false, color: o.color ?? true };
    this.input = o.input ?? process.stdin;
    this.output = o.output ?? process.stdout;
    this.keys.onInterrupt = () => {
      this.aborted = true;
      this.keys.rejectAll(new PRError(200));
    };
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (this.input.isTTY) this.input.setRawMode(true);
    this.input.setEncoding("utf8");
    this.input.on("data", this.onData);
    this.input.resume();
    this.output.on("resize", this.onResize);
    this.output.write("\x1b[?1049h\x1b[?25l\x1b[2J");
    this.paint();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.input.off("data", this.onData);
    this.output.off("resize", this.onResize);
    if (this.input.isTTY) this.input.setRawMode(false);
    this.input.pause();
    this.output.write("\x1b[0m\x1b[?25h\x1b[?1049l");
  }

  private checkAbort(): void {
    if (this.aborted) throw new PRError(200);
  }

  // ---- 描画 ----

  render(view: ScreenView): void {
    this.view = view;
    this.paint();
  }

  /** 文書のカーソルを出すか (MoveCursor? の間だけ) */
  private docCursorVisible = false;

  private compose(): { grid: Grid; cursor: { row: number; col: number } | null } {
    const g = new Grid(this.cols, this.rows);
    const v = this.view;
    g.fill(0, 0, this.cols, { reverse: true });
    g.text(0, 1, `PlayRite ${v?.title ?? ""}`, { reverse: true });
    let cursor: { row: number; col: number } | null = null;
    if (v) {
      v.lines.forEach((ln, r) => {
        ln.forEach((cell, c) => g.putCore(DOC_TOP + r, c, cell));
      });
      g.text(GUIDE_ROW, 0, v.guidance);
      g.fill(CMD_ROW, 0, this.cols, { reverse: true });
      g.text(CMD_ROW, 1, v.commandGuidance, { reverse: true });
      // 文書のカーソルは、マクロの実行中は出さない (実機: PROBE9。斜線モードの中でも外でもキー待ちで見えない)。
      // MoveCursor? で利用者にカーソルを動かしてもらう間だけ出す
      if (this.docCursorVisible && v.cursor && v.cursor.row >= 0 && v.cursor.row < this.docRows && v.cursor.col < this.cols) {
        cursor = { row: DOC_TOP + v.cursor.row, col: v.cursor.col };
      }
    }
    for (const o of this.overlays) {
      const c = o(g);
      cursor = c;
    }
    return { grid: g, cursor };
  }

  private paint(): void {
    if (!this.started) return;
    const { grid, cursor } = this.compose();
    let out = diff(this.front, grid, this.opt);
    this.front = grid;
    if (cursor) out += `\x1b[${cursor.row + 1};${cursor.col + 1}H\x1b[?25h`;
    else out += "\x1b[?25l";
    this.output.write(out);
  }

  private async withOverlay<T>(o: Overlay, f: (repaint: () => void) => Promise<T>): Promise<T> {
    this.overlays.push(o);
    this.paint();
    try {
      return await f(() => this.paint());
    } finally {
      this.overlays.splice(this.overlays.indexOf(o), 1);
      this.paint();
    }
  }

  private async nextKey(): Promise<KeyEvent> {
    this.checkAbort();
    return this.keys.next();
  }

  // ---- メッセージ ----

  async message(text: string, timeoutMs: number | null): Promise<void> {
    const lines = wrap(text, this.cols - 8);
    const w = Math.max(...lines.map(strWidth), 10);
    const h = lines.length;
    const left = Math.floor((this.cols - w - 4) / 2);
    const top = Math.floor((this.rows - h - 2) / 2);
    const overlay: Overlay = (g) => {
      g.box(top, left, top + h + 1, left + w + 3);
      lines.forEach((ln, i) => g.text(top + 1 + i, left + 2, ln));
      return null;
    };
    await this.withOverlay(overlay, async () => {
      if (timeoutMs === null) {
        await this.nextKey();
        return;
      }
      await Promise.race([this.sleepRaw(timeoutMs), this.waitKeyOrNever(timeoutMs)]);
    });
  }

  private async waitKeyOrNever(ms: number): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.keys.available()) {
        this.keys.take();
        return;
      }
      await this.sleepRaw(30);
    }
  }

  // ---- ダイアログ ----

  async showDialog(spec: DialogSpec): Promise<DialogResult | null> {
    this.checkAbort();
    const d = new DialogUI(spec, this.cols, this.rows);
    return this.withOverlay(
      (g) => d.draw(g),
      async (repaint) => {
        for (;;) {
          const k = await this.nextKey();
          const r = d.key(k);
          if (r === "cancel") return null;
          if (r === "beep") this.output.write("\x07");
          if (r instanceof Map) return r;
          repaint();
        }
      },
    );
  }

  async showMenu(spec: MenuSpec): Promise<number | null> {
    this.checkAbort();
    const items = spec.items;
    const labels = items.map((it) => `${accelChar(it.accel) || " "} ${it.label}`);
    const w = Math.max(strWidth(spec.title ?? "") + 2, ...labels.map((l) => strWidth(l) + 2), 12);
    const h = items.length;
    let left: number;
    let top: number;
    if (spec.x > 0 && spec.y > 0) {
      left = Math.min(spec.x - 1, this.cols - w - 2);
      top = Math.max(0, this.rows - 1 - spec.y - h - 1);
    } else {
      left = Math.floor((this.cols - w - 2) / 2);
      top = Math.max(1, Math.floor((this.rows - h - 2) / 2));
    }
    let sel = 0;
    const overlay: Overlay = (g) => {
      g.box(top, left, top + h + 1, left + w + 1);
      if (spec.title) g.text(top, left + 2, spec.title);
      labels.forEach((l, i) => {
        const attr: Partial<TCell> = i === sel ? { reverse: true } : {};
        g.fill(top + 1 + i, left + 1, left + w + 1, attr);
        g.text(top + 1 + i, left + 2, l, attr);
      });
      return null;
    };
    return this.withOverlay(overlay, async (repaint) => {
      for (;;) {
        const k = await this.nextKey();
        if (k.key === "{ESC}") return null;
        if (k.key === "{ENTER}") return items[sel].number;
        if (k.key === "{UP}" || (k.key === "{TAB}" && k.shift)) sel = (sel + h - 1) % h;
        else if (k.key === "{DOWN}" || k.key === "{TAB}" || k.key === " ") sel = (sel + 1) % h;
        else if (k.kind === 0) {
          const i = items.findIndex((it) => accelMatch(it.accel, k.key));
          if (i >= 0) return items[i].number;
        }
        repaint();
      }
    });
  }

  // ---- キー入力・時間 ----

  async getKey(wait: boolean): Promise<KeyEvent | null> {
    this.checkAbort();
    if (!wait) {
      await this.yield();
      return this.keys.take();
    }
    return this.nextKey();
  }

  keyAvailable(): boolean {
    return this.keys.available();
  }

  flushKeys(): void {
    this.keys.flush();
  }

  async beep(seconds: number): Promise<void> {
    this.output.write("\x07");
    await this.sleep(Math.min(seconds, 5) * 1000);
  }

  private sleepRaw(ms: number): Promise<void> {
    return new Promise((res) => setTimeout(res, ms));
  }

  async sleep(ms: number): Promise<void> {
    const end = Date.now() + ms;
    for (;;) {
      this.checkAbort();
      const left = end - Date.now();
      if (left <= 0) break;
      await this.sleepRaw(Math.min(50, left));
    }
  }

  async yield(): Promise<void> {
    this.checkAbort();
    await new Promise((res) => setImmediate(res));
    this.checkAbort();
  }

  async moveCursor(view: () => ScreenView, onKey: (k: KeyEvent) => void): Promise<boolean> {
    this.docCursorVisible = true;
    this.render(view());
    try {
      for (;;) {
        const k = await this.nextKey();
        if (k.key === "{ENTER}") return true;
        if (k.key === "{ESC}") return false;
        onKey(k);
        this.render(view());
      }
    } finally {
      this.docCursorVisible = false;
      this.paint();
    }
  }
}

// ---- ダイアログの部品 ----

function accelChar(accel: string): string {
  return accel.split("/")[0] ?? "";
}

function accelMatch(accel: string, key: string): boolean {
  if (!accel) return false;
  const [a, b] = accel.split("/");
  const k = key.normalize("NFKC").toUpperCase();
  return (!!a && a.normalize("NFKC").toUpperCase() === k) || (!!b && b.normalize("NFKC") === key.normalize("NFKC"));
}

function wrap(text: string, width: number): string[] {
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
            if (c.vertical) r++;
            else col = end + 2;
          });
          break;
        }
        case "check": {
          const [r, col] = this.at(c.x, c.y);
          const on = this.checks.get(c.name);
          g.text(r, col, `[${on ? "x" : " "}]${c.label}`, focused ? { reverse: true } : {}, maxCol);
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
          }
          break;
        }
        case "button": {
          const [r, col] = this.at(c.x, c.y);
          const a = accelChar(c.accel);
          g.text(r, col, `[${a ? a + " " : ""}${c.label}]`, focused ? { reverse: true } : {}, maxCol);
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
