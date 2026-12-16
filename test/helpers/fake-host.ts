// テスト用のホスト。画面の記録と、ダイアログ・キー入力への応答を台本で与える。

import type { DialogResult, DialogSpec, Host, KeyEvent, MenuSpec, ScreenView } from "../../src/core/host.ts";
import type { Value } from "../../src/core/values.ts";

export type Answer =
  | { dialog: (spec: DialogSpec) => DialogResult | null }
  | { menu: (spec: MenuSpec) => number | null };

export class FakeHost implements Host {
  readonly cols = 80;
  readonly rows = 25;
  readonly docRows = 22;
  /** true にすると、斜線を点字でなく ScreenView.diagonals で受け取る (ブラウザのホストと同じ)。 */
  drawsDiagonals = false;
  readonly log: string[] = [];
  readonly dialogs: DialogSpec[] = [];
  readonly menus: MenuSpec[] = [];
  readonly messages: string[] = [];
  last: ScreenView | null = null;
  answers: Answer[] = [];
  keys: KeyEvent[] = [];
  sleptMs = 0;
  /** getKey のたびに記録した画面 (キーを待つ直前の状態)。 */
  readonly snapshots: ScreenView[] = [];

  render(view: ScreenView): void {
    this.last = view;
  }

  async message(text: string): Promise<void> {
    this.messages.push(text);
    this.log.push(`message: ${text}`);
  }

  async showDialog(spec: DialogSpec): Promise<DialogResult | null> {
    this.dialogs.push(spec);
    const a = this.answers.shift();
    if (!a) {
      this.log.push("dialog: (no answer, cancel)");
      return null;
    }
    if (!("dialog" in a)) throw new Error("dialog expected");
    return a.dialog(spec);
  }

  async showMenu(spec: MenuSpec): Promise<number | null> {
    this.menus.push(spec);
    const a = this.answers.shift();
    if (!a) return null;
    if (!("menu" in a)) throw new Error("menu expected");
    return a.menu(spec);
  }

  async getKey(wait: boolean): Promise<KeyEvent | null> {
    if (this.last) this.snapshots.push({ ...this.last, lines: this.last.lines.map((ln) => ln.map((c) => ({ ...c }))) });
    const k = this.keys.shift();
    if (!k && wait) throw new Error("no more keys");
    return k ?? null;
  }

  keyAvailable(): boolean {
    return this.keys.length > 0;
  }

  flushKeys(): void {
    this.keys = [];
  }

  async beep(): Promise<void> {
    this.log.push("beep");
  }

  async sleep(ms: number): Promise<void> {
    this.sleptMs += ms;
  }

  async yield(): Promise<void> {}

  async moveCursor(): Promise<boolean> {
    return true;
  }

  /** 文書領域を文字列で返す (行末の空白は除く)。 */
  screenText(view: ScreenView | null = this.last): string {
    if (!view) return "";
    return view.lines
      .map((ln) =>
        ln
          .filter((c) => !c.cont)
          .map((c) => c.ch)
          .join("")
          .trimEnd(),
      )
      .join("\n")
      .trimEnd();
  }
}

/** ダイアログの値を指定して確定する応答。 */
export function confirm(values: Record<string, Value> = {}): Answer {
  return {
    dialog: (spec) => {
      const m = new Map<string, Value>();
      for (const c of spec.controls) {
        if (c.type === "static" || c.type === "line") continue;
        if (c.type === "button") m.set(c.name, 0);
        else m.set(c.name, c.value as Value);
      }
      for (const [k, v] of Object.entries(values)) m.set(k, v);
      return m;
    },
  };
}

export function cancel(): Answer {
  return { dialog: () => null };
}

export function pick(n: number | null): Answer {
  return { menu: () => n };
}

export function key(k: string): KeyEvent {
  if (k.startsWith("{")) return { key: k, code: 0, kind: 1, shift: false, ctrl: false };
  return { key: k, code: k.charCodeAt(0), kind: 0, shift: false, ctrl: false };
}
