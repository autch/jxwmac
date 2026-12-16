// 端末の raw モード入力を KeyEvent とクリックに変換する。
// クリックは xterm の SGR 形式のマウス報告 (ESC [ < ボタン ; 桁 ; 行 M) で受ける。

import type { KeyEvent } from "../core/host.ts";
import { type Click, charKey, funcKey, type Input, isClick } from "../screen/keys.ts";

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

/** マウスの報告を頼む (ボタンを押した・離した、SGR 形式) / やめる。 */
export const MOUSE_ON = "\x1b[?1000h\x1b[?1006h";
export const MOUSE_OFF = "\x1b[?1006l\x1b[?1000l";

/** 端末から読んだ文字列を、キーとクリックに分ける。ESC で終わる断片は pending として返す。 */
export function parseKeys(input: string): { keys: Input[]; pending: string } {
  const keys: Input[] = [];
  let i = 0;
  const s = input;
  while (i < s.length) {
    const c = s[i];
    if (c === "\x1b") {
      if (i + 1 >= s.length) return { keys, pending: s.slice(i) };
      const n = s[i + 1];
      if (n === "[" && s[i + 2] === "<") {
        // SGR のマウス報告。左ボタンを押したときだけクリックにする (離した・ホイール・ドラッグは捨てる)
        const m = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(s.slice(i));
        if (!m) {
          if (/^\x1b\[<[0-9;]*$/.test(s.slice(i))) return { keys, pending: s.slice(i) };
          i += 3;
          continue;
        }
        const b = Number(m[1]);
        if (m[4] === "M" && (b & ~(4 | 8 | 16)) === 0) keys.push({ click: { row: Number(m[3]) - 1, col: Number(m[2]) - 1 } });
        i += m[0].length;
        continue;
      }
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

/** 端末から読んだ文字列を KeyEvent とクリックに分けて渡す。ESC 単独か続きがあるかは少し待って決める。 */
export class TerminalKeyDecoder {
  private pending = "";
  private timer: ReturnType<typeof setTimeout> | null = null;

  private readonly onKey: (k: KeyEvent) => void;
  private readonly onInterrupt: () => void;
  private readonly onClick: (c: Click) => void;

  constructor(onKey: (k: KeyEvent) => void, onInterrupt: () => void, onClick: (c: Click) => void = () => {}) {
    this.onKey = onKey;
    this.onInterrupt = onInterrupt;
    this.onClick = onClick;
  }

  feed(data: string): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const { keys, pending } = parseKeys(this.pending + data);
    this.pending = pending;
    for (const k of keys) this.emit(k);
    if (this.pending) {
      this.timer = setTimeout(() => {
        const p = this.pending;
        this.pending = "";
        this.timer = null;
        // 途中で切れたマウスの報告は捨てる
        if (p.startsWith("\x1b") && !p.startsWith("\x1b[<")) this.emit(funcKey("{ESC}"));
      }, 40);
    }
  }

  private emit(k: Input): void {
    if (isClick(k)) this.onClick(k.click);
    else if (k.ctrl && k.key === "^C") this.onInterrupt();
    else this.onKey(k);
  }
}
