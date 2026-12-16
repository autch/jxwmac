// キー入力の待ち行列と、KeyEvent を作る関数。端末にもブラウザにも依存しない。
// 端末のエスケープシーケンスの解析は tui/keys.ts、ブラウザの KeyboardEvent の変換はそれぞれのホストで行う。

import type { KeyEvent } from "../core/host.ts";
import { sjisCode } from "../core/sjis.ts";

/** 機能キーの文字コード (GetKey の形式 1 用)。PC-98 のカーソルキーのコードに合わせる。 */
const FUNC_CODES: Record<string, number> = {
  "{ESC}": 0x1b,
  "{ENTER}": 0x0d,
  "{TAB}": 0x09,
  "{BS}": 0x08,
  "{DEL}": 0x7f,
  "{UP}": 0x1e,
  "{DOWN}": 0x1f,
  "{LEFT}": 0x1d,
  "{RIGHT}": 0x1c,
};

export function funcKey(key: string, mods: { shift?: boolean; ctrl?: boolean } = {}): KeyEvent {
  return { key, code: FUNC_CODES[key] ?? 0, kind: 1, shift: !!mods.shift, ctrl: !!mods.ctrl };
}

export function charKey(ch: string): KeyEvent {
  return { key: ch, code: sjisCode(ch) ?? 0, kind: 0, shift: false, ctrl: false };
}

/** 画面のクリック。位置は 80×25 の画面の 0 始まりの行・桁。 */
export type Click = { row: number; col: number };

/** キーかクリック。クリックを受け付けるのはダイアログ・メニュー・メッセージを出している間だけ。 */
export type Input = KeyEvent | { click: Click };

export function isClick(i: Input): i is { click: Click } {
  return "click" in i;
}

/**
 * 受け取ったキーとクリックをためて、マクロの側へ渡す。
 * キーだけを読む側 (next・take・available) には、クリックは見せずに捨てる。
 */
export class KeyQueue {
  private q: Input[] = [];
  private waiters: { res: (i: Input) => void; rej: (e: unknown) => void; clicks: boolean }[] = [];

  push(k: KeyEvent): void {
    this.deliver(k);
  }

  pushClick(c: Click): void {
    this.deliver({ click: c });
  }

  private deliver(i: Input): void {
    const w = this.waiters[0];
    if (w && (w.clicks || !isClick(i))) {
      this.waiters.shift();
      w.res(i);
    } else if (!w || !isClick(i)) this.q.push(i);
    // キーだけを待っているところへのクリックは捨てる
  }

  private dropClicks(): void {
    while (this.q.length && isClick(this.q[0])) this.q.shift();
  }

  available(): boolean {
    this.dropClicks();
    return this.q.length > 0;
  }

  /** キーかクリックがたまっているか。 */
  inputAvailable(): boolean {
    return this.q.length > 0;
  }

  take(): KeyEvent | null {
    this.dropClicks();
    return (this.q.shift() as KeyEvent | undefined) ?? null;
  }

  /** 次のキー。 */
  next(): Promise<KeyEvent> {
    this.dropClicks();
    const k = this.q.shift() as KeyEvent | undefined;
    if (k) return Promise.resolve(k);
    return new Promise((res, rej) => this.waiters.push({ res: res as (i: Input) => void, rej, clicks: false }));
  }

  /** 次のキーかクリック。 */
  nextInput(): Promise<Input> {
    const i = this.q.shift();
    if (i) return Promise.resolve(i);
    return new Promise((res, rej) => this.waiters.push({ res, rej, clicks: true }));
  }

  /** 待っている next() をすべて拒否する (中断時)。 */
  rejectAll(err: unknown): void {
    const ws = this.waiters;
    this.waiters = [];
    for (const w of ws) w.rej(err);
  }

  flush(): void {
    this.q = [];
  }
}
