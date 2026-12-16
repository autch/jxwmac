// ブラウザで動くホスト。画面の組み立てやダイアログは ScreenHost が行い、
// ここでは Canvas への描画・カーソル・キーボード・音だけを受け持つ。

import type { Grid } from "../screen/grid.ts";
import { type CursorPos, ScreenHost } from "../screen/host.ts";
import { toKeyEvent } from "./keys.ts";
import { CanvasScreen } from "./render.ts";

export type WebHostOptions = {
  /** 文字画面を描く Canvas。キー入力もここで受ける (tabIndex を持たせておく)。 */
  canvas: HTMLCanvasElement;
  /** カーソル。Canvas と同じ大きさの親要素の中に置き、位置と大きさを % で決める。 */
  cursor: HTMLElement;
  /** Beep を鳴らす。利用者の操作の中で作ったもの (自動再生の制限があるため)。 */
  audio?: AudioContext | null;
};

export class WebHost extends ScreenHost {
  private screen: CanvasScreen;
  private canvas: HTMLCanvasElement;
  private cursorEl: HTMLElement;
  private audio: AudioContext | null;
  private lastGrid: Grid | null = null;
  private channel = new MessageChannel();
  private ticks: (() => void)[] = [];
  private resizeObserver: ResizeObserver;

  private onKeyDown = (e: KeyboardEvent) => {
    const k = toKeyEvent(e);
    if (k === null) return;
    e.preventDefault();
    if (k === "abort") this.abort();
    else this.keys.push(k);
  };

  constructor(o: WebHostOptions) {
    super();
    this.canvas = o.canvas;
    this.cursorEl = o.cursor;
    this.audio = o.audio ?? null;
    this.screen = new CanvasScreen(o.canvas, this.cols, this.rows);
    this.channel.port1.onmessage = () => {
      const ts = this.ticks;
      this.ticks = [];
      for (const t of ts) t();
    };
    this.resizeObserver = new ResizeObserver(() => this.screen.resize());
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.canvas.addEventListener("keydown", this.onKeyDown);
    this.resizeObserver.observe(this.canvas);
    this.canvas.focus();
    this.paint();
  }

  /** キー入力の受け付けをやめる。画面はそのまま残す。 */
  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.canvas.removeEventListener("keydown", this.onKeyDown);
    this.resizeObserver.disconnect();
    this.cursorEl.hidden = true;
    this.channel.port1.close();
  }

  protected present(grid: Grid, cursor: CursorPos | null): void {
    this.lastGrid = grid;
    this.screen.draw(grid);
    this.placeCursor(cursor);
  }

  private placeCursor(cursor: CursorPos | null): void {
    const el = this.cursorEl;
    if (!cursor) {
      el.hidden = true;
      return;
    }
    const wide = this.lastGrid?.cells[cursor.row]?.[cursor.col]?.wide ?? false;
    el.hidden = false;
    el.style.left = `${(cursor.col / this.cols) * 100}%`;
    el.style.top = `${(cursor.row / this.rows) * 100}%`;
    el.style.width = `${((wide ? 2 : 1) / this.cols) * 100}%`;
    el.style.height = `${(1 / this.rows) * 100}%`;
    // 点滅をやり直して、動かした直後に見えるようにする
    el.style.animation = "none";
    void el.offsetWidth;
    el.style.animation = "";
  }

  protected bell(): void {
    this.sound(0.08, 2000);
  }

  protected override tone(seconds: number, freq: number): void {
    this.sound(seconds, freq);
  }

  private sound(seconds: number, freq: number): void {
    const a = this.audio;
    if (!a) return;
    const len = Math.min(Math.max(seconds, 0.03), 5);
    const osc = a.createOscillator();
    const gain = a.createGain();
    osc.type = "square";
    osc.frequency.value = freq > 0 ? freq : 2000;
    gain.gain.value = 0.06;
    osc.connect(gain).connect(a.destination);
    const t = a.currentTime;
    osc.start(t);
    osc.stop(t + len);
  }

  protected macrotask(): Promise<void> {
    // setTimeout(0) は入れ子にすると 4ms 待たされるので、MessageChannel で次のタスクまで待つ
    return new Promise((res) => {
      this.ticks.push(res);
      this.channel.port2.postMessage(0);
    });
  }
}
