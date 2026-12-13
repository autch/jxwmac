// 端末の raw モード入力を KeyEvent に変換する。

import type { KeyEvent } from "../core/host.ts";
import { sjisCode } from "../core/sjis.ts";

const CSI_KEYS: Record<string, string> = {
  A: "{UP}",
  B: "{DOWN}",
  C: "{RIGHT}",
  D: "{LEFT}",
  H: "{HOME}",
  F: "{END}",
  Z: "{TAB}", // Shift+Tab (shift を立てる)
  P: "{F1}",
  Q: "{F2}",
  R: "{F3}",
  S: "{F4}",
};

const TILDE_KEYS: Record<string, string> = {
  "1": "{HOME}",
  "2": "{INS}",
  "3": "{DEL}",
  "4": "{END}",
  "5": "{ROLLDOWN}",
  "6": "{ROLLUP}",
  "7": "{HOME}",
  "8": "{END}",
  "11": "{F1}",
  "12": "{F2}",
  "13": "{F3}",
  "14": "{F4}",
  "15": "{F5}",
  "17": "{F6}",
  "18": "{F7}",
  "19": "{F8}",
  "20": "{F9}",
  "21": "{F10}",
};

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

/** 端末から読んだ文字列を KeyEvent に分ける。ESC で終わる断片は pending として返す。 */
export function parseKeys(input: string): { keys: KeyEvent[]; pending: string } {
  const keys: KeyEvent[] = [];
  let i = 0;
  const s = input;
  while (i < s.length) {
    const c = s[i];
    if (c === "\x1b") {
      if (i + 1 >= s.length) return { keys, pending: s.slice(i) };
      const n = s[i + 1];
      if (n === "[" || n === "O") {
        // CSI / SS3
        let j = i + 2;
        while (j < s.length && /[0-9;]/.test(s[j])) j++;
        if (j >= s.length) return { keys, pending: s.slice(i) };
        const params = s.slice(i + 2, j);
        const fin = s[j];
        const mod = Number(params.split(";")[1] ?? "1") - 1;
        const mods = { shift: (mod & 1) !== 0, ctrl: (mod & 4) !== 0 };
        if (fin === "~") {
          const k = TILDE_KEYS[params.split(";")[0]];
          if (k) keys.push(funcKey(k, mods));
        } else if (CSI_KEYS[fin]) {
          keys.push(funcKey(CSI_KEYS[fin], fin === "Z" ? { shift: true } : mods));
        }
        i = j + 1;
        continue;
      }
      if (n === "\x1b") {
        keys.push(funcKey("{ESC}"));
        i += 1;
        continue;
      }
      // Alt+文字 は文字として扱う
      keys.push(funcKey("{ESC}"));
      i += 1;
      continue;
    }
    const cp = s.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    i += ch.length;
    if (c === "\r" || c === "\n") keys.push(funcKey("{ENTER}"));
    else if (c === "\t") keys.push(funcKey("{TAB}"));
    else if (c === "\x7f" || c === "\b") keys.push(funcKey("{BS}"));
    else if (cp < 0x20) {
      const letter = String.fromCharCode(cp + 0x40);
      keys.push({ key: `^${letter}`, code: cp, kind: 0, shift: false, ctrl: true });
    } else keys.push(charKey(ch.normalize("NFC")));
  }
  return { keys, pending: "" };
}

/** stdin から KeyEvent を受け取ってためる。 */
export class KeyQueue {
  private q: KeyEvent[] = [];
  private waiters: { res: (k: KeyEvent) => void; rej: (e: unknown) => void }[] = [];
  private pending = "";
  private timer: NodeJS.Timeout | null = null;
  onInterrupt: () => void = () => {};

  feed(data: string): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const { keys, pending } = parseKeys(this.pending + data);
    this.pending = pending;
    for (const k of keys) this.push(k);
    if (this.pending) {
      // ESC 単独か、続きが来るのかを少し待って判断する
      this.timer = setTimeout(() => {
        const p = this.pending;
        this.pending = "";
        this.timer = null;
        if (p.startsWith("\x1b")) this.push(funcKey("{ESC}"));
      }, 40);
    }
  }

  private push(k: KeyEvent): void {
    if (k.ctrl && k.key === "^C") {
      this.onInterrupt();
      return;
    }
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
