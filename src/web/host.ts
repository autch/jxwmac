// ブラウザで動くホスト。画面の組み立てやダイアログは ScreenHost が行い、
// ここでは Canvas への描画 (斜線も線で描く)・カーソル・キーボードと IME・マウス・音だけを受け持つ。

import { strWidth } from "../core/sjis.ts";
import type { Grid } from "../screen/grid.ts";
import { type CursorPos, ScreenHost } from "../screen/host.ts";
import { KeyboardBridge } from "./input.ts";
import { CanvasScreen, FONT_FAMILY } from "./render.ts";

export type WebHostOptions = {
  /** 文字画面を描く Canvas */
  canvas: HTMLCanvasElement;
  /** カーソル。Canvas と同じ大きさの親要素の中に置き、位置と大きさを % で決める。 */
  cursor: HTMLElement;
  /**
   * キーと IME の入力を受ける欄。cursor と同じ親要素の中に置く。カーソルの位置へ動かし、
   * IME で変換している間だけ見えるようにする (class "composing" を付ける)。
   */
  input: HTMLInputElement;
  /** Beep を鳴らす。利用者の操作の中で作ったもの (自動再生の制限があるため)。 */
  audio?: AudioContext | null;
};

export class WebHost extends ScreenHost {
  /** 斜線は点字にせず、Canvas に線で描く */
  readonly drawsDiagonals = true;
  private screen: CanvasScreen;
  private canvas: HTMLCanvasElement;
  private cursorEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private bridge: KeyboardBridge;
  private audio: AudioContext | null;
  private lastGrid: Grid | null = null;
  private channel = new MessageChannel();
  private ticks: (() => void)[] = [];
  private resizeObserver: ResizeObserver;

  private onKeyDown = (e: KeyboardEvent) => this.bridge.keydown(e);
  private onCompositionStart = () => {
    this.bridge.compositionStart();
    this.inputEl.classList.add("composing");
  };
  private onCompositionEnd = () => {
    this.bridge.compositionEnd();
    this.inputEl.classList.remove("composing");
    this.fitInput();
  };
  private onInput = (e: Event) => {
    this.bridge.input((e as InputEvent).isComposing);
    this.fitInput();
  };
  private onCanvasDown = (e: MouseEvent) => {
    // 画面を押したら入力欄にフォーカスを戻す。左ボタンならその位置のセルをクリックしたことにする
    e.preventDefault();
    this.inputEl.focus();
    if (e.button !== 0) return;
    const r = this.canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    const col = Math.floor(((e.clientX - r.left) / r.width) * this.cols);
    const row = Math.floor(((e.clientY - r.top) / r.height) * this.rows);
    if (row >= 0 && row < this.rows && col >= 0 && col < this.cols) this.click(row, col);
  };

  constructor(o: WebHostOptions) {
    super();
    this.canvas = o.canvas;
    this.cursorEl = o.cursor;
    this.inputEl = o.input;
    this.inputEl.style.fontFamily = FONT_FAMILY;
    this.bridge = new KeyboardBridge(o.input, { key: (k) => this.keys.push(k), abort: () => this.abort() });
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
    const el = this.inputEl;
    el.value = "";
    el.classList.remove("composing");
    el.addEventListener("keydown", this.onKeyDown);
    el.addEventListener("compositionstart", this.onCompositionStart);
    el.addEventListener("compositionend", this.onCompositionEnd);
    el.addEventListener("input", this.onInput);
    this.canvas.addEventListener("mousedown", this.onCanvasDown);
    this.resizeObserver.observe(this.canvas);
    this.paint();
    el.focus();
  }

  /** キー入力の受け付けをやめる。画面はそのまま残す。 */
  stop(): void {
    if (!this.active) return;
    this.active = false;
    const el = this.inputEl;
    el.removeEventListener("keydown", this.onKeyDown);
    el.removeEventListener("compositionstart", this.onCompositionStart);
    el.removeEventListener("compositionend", this.onCompositionEnd);
    el.removeEventListener("input", this.onInput);
    this.canvas.removeEventListener("mousedown", this.onCanvasDown);
    el.blur();
    el.value = "";
    el.classList.remove("composing");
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
    this.placeInput(cursor);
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

  /**
   * 入力欄をカーソルの位置へ動かす (変換中の文字と変換候補の窓がそこに出る)。
   * カーソルが無いときはガイダンスラインの左端に置く。
   */
  private placeInput(cursor: CursorPos | null): void {
    const pos = cursor ?? { row: this.rows - 2, col: 0 };
    this.inputCol = pos.col;
    const el = this.inputEl;
    el.style.left = `${(pos.col / this.cols) * 100}%`;
    el.style.top = `${(pos.row / this.rows) * 100}%`;
    el.style.height = `${(1 / this.rows) * 100}%`;
    this.fitInput();
  }

  private inputCol = 0;

  /** 入力欄の幅を、変換中の文字列の幅 (と次の 1 桁) にする。右端は越えない。下の画面を隠しすぎないため。 */
  private fitInput(): void {
    const w = Math.min(this.cols - this.inputCol, strWidth(this.inputEl.value) + 1);
    this.inputEl.style.width = `${(Math.max(1, w) / this.cols) * 100}%`;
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
