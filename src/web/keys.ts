// ブラウザの KeyboardEvent を KeyEvent に変換する。
// 割り当ては端末 (tui/keys.ts) と同じにする: PageUp → ROLLDOWN、PageDown → ROLLUP、Ctrl+C → 中断。

import type { KeyEvent } from "../core/host.ts";
import { charKey, funcKey } from "../screen/keys.ts";

const FUNC: Record<string, string> = {
  Escape: "{ESC}",
  Enter: "{ENTER}",
  Tab: "{TAB}",
  Backspace: "{BS}",
  Delete: "{DEL}",
  Insert: "{INS}",
  ArrowUp: "{UP}",
  ArrowDown: "{DOWN}",
  ArrowLeft: "{LEFT}",
  ArrowRight: "{RIGHT}",
  Home: "{HOME}",
  End: "{END}",
  PageUp: "{ROLLDOWN}",
  PageDown: "{ROLLUP}",
  F1: "{F1}",
  F2: "{F2}",
  F3: "{F3}",
  F4: "{F4}",
  F5: "{F5}",
  F6: "{F6}",
  F7: "{F7}",
  F8: "{F8}",
  F9: "{F9}",
  F10: "{F10}",
};

/** KeyboardEvent のうち、使う項目 (テストで DOM なしに作れるように)。 */
export type KeyboardLike = {
  key: string;
  isComposing: boolean;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  /** IME が受け取ったキーは 229 になる (Safari では確定の Enter も) */
  keyCode?: number;
};

/**
 * KeyEvent にする。"abort" は中断 (Ctrl+C・Pause)。null はマクロに渡さないキー
 * (IME の変換中、修飾キーだけ、Alt や Meta との組み合わせなど。ブラウザの操作に任せる)。
 */
export function toKeyEvent(e: KeyboardLike): KeyEvent | "abort" | null {
  if (e.isComposing || e.keyCode === 229 || e.key === "Process" || e.key === "Unidentified") return null;
  if (e.altKey || e.metaKey) return null;
  if (e.key === "Pause" || (e.ctrlKey && (e.key === "c" || e.key === "C"))) return "abort";
  const f = FUNC[e.key];
  if (f) return funcKey(f, { shift: e.shiftKey, ctrl: e.ctrlKey });
  if (e.ctrlKey) {
    if (!/^[a-zA-Z]$/.test(e.key)) return null;
    const letter = e.key.toUpperCase();
    const code = letter.charCodeAt(0) - 0x40;
    return { key: `^${letter}`, code, kind: 0, shift: false, ctrl: true };
  }
  if ([...e.key].length === 1) return charKey(e.key.normalize("NFC"));
  return null;
}
