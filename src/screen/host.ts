// 80×25 の文字画面で動くホストの共通部分。端末 (tui/host.ts) とブラウザのホストがこれを継ぐ。
//
// 画面の構成 (80×25):
//   0 行目      タイトル
//   1〜22 行目  文書 (文字画面)
//   23 行目     ガイダンスライン
//   24 行目     コマンド表示
// ダイアログ・メニュー・メッセージは、文書の上に重ねて描く。
//
// 画面の組み立て・ダイアログ・メニュー・キー待ち・時間・中断はここで行う。
// 派生クラスが受け持つのは、組み上がった画面を描くこと (present)、ベル (bell)、
// 入出力に処理を譲ること (macrotask)、キーを keys へ入れること、クリックを click() へ渡すことだけ。
// クリックはダイアログ・メニュー・メッセージを出している間だけ受け付ける (その間 mouseMode(true) になる)。

import { PRError } from "../core/errors.ts";
import type { DialogResult, DialogSpec, Host, KeyEvent, MenuSpec, ScreenView } from "../core/host.ts";
import { strWidth } from "../core/sjis.ts";
import { DialogUI, accelChar, accelMatch, wrap } from "./dialog.ts";
import { Grid, type TCell } from "./grid.ts";
import { type Input, isClick, KeyQueue } from "./keys.ts";

export type CursorPos = { row: number; col: number };

/** 文書の上に重ねて描くもの。カーソルを置く位置を返す。 */
type Overlay = (g: Grid) => CursorPos | null;

const DOC_TOP = 1;
const GUIDE_ROW = 23;
const CMD_ROW = 24;

export abstract class ScreenHost implements Host {
  readonly cols = 80;
  readonly rows = 25;
  readonly docRows = 22;
  /** 派生クラスは、受け取ったキーをここへ push する。 */
  protected readonly keys = new KeyQueue();
  /** false の間は描かない (端末を開く前など)。 */
  protected active = false;
  private view: ScreenView | null = null;
  private overlays: Overlay[] = [];
  private aborted = false;
  /** 文書のカーソルを出すか (MoveCursor? の間だけ) */
  private docCursorVisible = false;

  /** 組み上がった画面を描く。cursor が null ならカーソルを出さない。 */
  protected abstract present(grid: Grid, cursor: CursorPos | null): void;
  /** ダイアログで受け付けないキーを押したときなどに鳴らす。 */
  protected abstract bell(): void;
  /** 入出力のイベントを処理させてから戻る (マイクロタスクではなく、次のマクロタスクまで待つ)。 */
  protected abstract macrotask(): Promise<void>;

  /** クリックを受け付ける間 true になる。端末はこの間だけマウスの報告を頼む。 */
  protected mouseMode(_on: boolean): void {}

  /** 画面の (row, col) をクリックした。ダイアログ・メニュー・メッセージを出していなければ捨てる。 */
  click(row: number, col: number): void {
    if (this.overlays.length === 0) return;
    this.keys.pushClick({ row, col });
  }

  /** Beep の音。既定はベル (周波数と長さは使わない)。 */
  protected tone(_seconds: number, _freq: number): void {
    this.bell();
  }

  /** マクロを中断する (端末の Ctrl+C など)。以後、キー待ち・時間待ちは PRError(200) になる。 */
  abort(): void {
    this.aborted = true;
    this.keys.rejectAll(new PRError(200));
  }

  protected checkAbort(): void {
    if (this.aborted) throw new PRError(200);
  }

  // ---- 描画 ----

  render(view: ScreenView): void {
    this.view = view;
    this.paint();
  }

  protected compose(): { grid: Grid; cursor: CursorPos | null } {
    const g = new Grid(this.cols, this.rows);
    const v = this.view;
    g.fill(0, 0, this.cols, { reverse: true });
    g.text(0, 1, `PlayRite ${v?.title ?? ""}`, { reverse: true });
    let cursor: CursorPos | null = null;
    if (v) {
      v.lines.forEach((ln, r) => {
        ln.forEach((cell, c) => g.putCore(DOC_TOP + r, c, cell));
      });
      g.lines = (v.diagonals ?? []).map((l) => ({ ...l, y1: l.y1 + DOC_TOP, y2: l.y2 + DOC_TOP }));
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

  protected paint(): void {
    if (!this.active) return;
    const { grid, cursor } = this.compose();
    this.present(grid, cursor);
  }

  private async withOverlay<T>(o: Overlay, f: (repaint: () => void) => Promise<T>): Promise<T> {
    this.overlays.push(o);
    if (this.overlays.length === 1) this.mouseMode(true);
    this.paint();
    try {
      return await f(() => this.paint());
    } finally {
      this.overlays.splice(this.overlays.indexOf(o), 1);
      if (this.overlays.length === 0) this.mouseMode(false);
      this.paint();
    }
  }

  private async nextKey(): Promise<KeyEvent> {
    this.checkAbort();
    return this.keys.next();
  }

  private async nextInput(): Promise<Input> {
    this.checkAbort();
    return this.keys.nextInput();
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
      // キーかクリックで閉じる
      if (timeoutMs === null) {
        await this.nextInput();
        return;
      }
      await Promise.race([this.sleepRaw(timeoutMs), this.waitKeyOrNever(timeoutMs)]);
    });
  }

  private async waitKeyOrNever(ms: number): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.keys.inputAvailable()) {
        await this.keys.nextInput();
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
          const i = await this.nextInput();
          const r = isClick(i) ? d.click(i.click.row, i.click.col) : d.key(i);
          if (r === "cancel") return null;
          if (r === "beep") this.bell();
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
        const k = await this.nextInput();
        if (isClick(k)) {
          // 項目をクリックしたら、それを選んで確定する
          const { row, col } = k.click;
          const i = row - top - 1;
          if (i >= 0 && i < h && col > left && col <= left + w) return items[i].number;
          continue;
        }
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

  async beep(seconds: number, freq: number): Promise<void> {
    this.tone(seconds, freq);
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
    await this.macrotask();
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
