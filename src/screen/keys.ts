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

/** 受け取った KeyEvent をためて、マクロの側へ渡す。 */
export class KeyQueue {
  private q: KeyEvent[] = [];
  private waiters: { res: (k: KeyEvent) => void; rej: (e: unknown) => void }[] = [];

  push(k: KeyEvent): void {
    const w = this.waiters.shift();
    if (w) w.res(k);
    else this.q.push(k);
  }

  available(): boolean {
    return this.q.length > 0;
  }

  take(): KeyEvent | null {
    return this.q.shift() ?? null;
  }

  next(): Promise<KeyEvent> {
    const k = this.q.shift();
    if (k) return Promise.resolve(k);
    return new Promise((res, rej) => this.waiters.push({ res, rej }));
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
