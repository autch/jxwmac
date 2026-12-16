import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PRError } from "../src/core/errors.ts";
import type { ScreenView } from "../src/core/host.ts";
import type { Grid } from "../src/screen/grid.ts";
import { type CursorPos, ScreenHost } from "../src/screen/host.ts";
import { charKey, funcKey } from "../src/screen/keys.ts";
import { TerminalKeyDecoder } from "../src/tui/keys.ts";

/** 端末を使わない ScreenHost。描いた画面とベルを記録する。 */
class RecordingHost extends ScreenHost {
  frames: { text: string[]; cursor: CursorPos | null; grid: Grid }[] = [];
  bells = 0;
  tones: [number, number][] = [];

  constructor() {
    super();
    this.active = true;
  }

  press(...keys: string[]): void {
    for (const k of keys) this.keys.push(k.startsWith("{") ? funcKey(k) : charKey(k));
  }

  get screen(): string[] {
    return this.frames.at(-1)!.text;
  }

  protected present(grid: Grid, cursor: CursorPos | null): void {
    this.frames.push({ text: grid.cells.map((r) => r.map((c) => c.ch).join("")), cursor, grid });
  }

  protected bell(): void {
    this.bells++;
  }

  protected override tone(seconds: number, freq: number): void {
    this.tones.push([seconds, freq]);
  }

  protected macrotask(): Promise<void> {
    return new Promise((res) => setTimeout(res, 0));
  }
}

const tick = () => new Promise((r) => setImmediate(r));

describe("ScreenHost", () => {
  it("タイトル・文書・ガイダンスを 80×25 に並べる", () => {
    const h = new RecordingHost();
    const view: ScreenView = {
      cols: 80,
      lines: [[{ ch: "あ", wide: true }, { ch: "", wide: false, cont: true }]],
      cursor: null,
      title: "TEST",
      guidance: "案内",
      commandGuidance: "",
    };
    h.render(view);
    assert.equal(h.screen.length, 25);
    assert.match(h.screen[0], /^ PlayRite TEST/);
    assert.match(h.screen[1], /^あ/);
    assert.match(h.screen[23], /^案内/);
  });

  it("斜線は画面の座標にずらして渡し、重ねたダイアログなどのセルは文書のセルにしない", async () => {
    const h = new RecordingHost();
    const blank = Array.from({ length: 80 }, () => ({ ch: " ", wide: false }));
    h.render({
      cols: 80,
      lines: Array.from({ length: 22 }, () => blank),
      cursor: null,
      title: "",
      guidance: "",
      commandGuidance: "",
      diagonals: [{ x1: 0.5, y1: 0.5, x2: 70.5, y2: 20.5, color: 1 }],
    });
    const g = h.frames.at(-1)!.grid;
    assert.deepEqual(g.lines, [{ x1: 0.5, y1: 1.5, x2: 70.5, y2: 21.5, color: 1 }]);
    assert.equal(g.cells[0][0].doc, undefined, "タイトル");
    assert.equal(g.cells[12][40].doc, true);
    const p = h.message("おしらせ", null);
    await tick();
    const m = h.frames.at(-1)!.grid;
    assert.equal(m.cells[12][40].doc, undefined, "メッセージの枠の中");
    assert.equal(m.cells[3][3].doc, true);
    h.press("{ENTER}");
    await p;
  });

  it("メッセージを重ねて描き、キーで閉じる", async () => {
    const h = new RecordingHost();
    const done = h.message("こんにちは", null);
    await tick();
    assert.ok(h.screen.some((l) => l.includes("こんにちは")));
    h.press("{ENTER}");
    await done;
    assert.ok(!h.screen.some((l) => l.includes("こんにちは")));
  });

  it("ダイアログで受け付けないキーはベルを鳴らす", async () => {
    const h = new RecordingHost();
    const done = h.showDialog({
      x: 1,
      y: 1,
      w: 20,
      h: 1,
      controls: [{ type: "number", name: "n", x: 1, y: 1, width: 3, min: 0, max: 99, value: 0 }],
      disabled: new Set(),
    });
    h.press("{BS}", "a", "4", "2", "{ENTER}");
    const r = await done;
    assert.equal(h.bells, 1);
    assert.equal(r?.get("n"), 42);
  });

  it("Beep は周波数と長さを tone に渡す", async () => {
    const h = new RecordingHost();
    await h.beep(0.01, 440);
    assert.deepEqual(h.tones, [[0.01, 440]]);
  });

  it("abort で、キーを待っているところも以後の操作も中断になる", async () => {
    const h = new RecordingHost();
    const waiting = h.getKey(true);
    h.abort();
    await assert.rejects(waiting, (e) => e instanceof PRError && e.code === 200);
    await assert.rejects(h.sleep(10), (e) => e instanceof PRError && e.code === 200);
  });
});

describe("端末のキー入力", () => {
  it("Ctrl+C はキーとして渡さず、中断を知らせる", () => {
    const keys: string[] = [];
    let interrupted = 0;
    const d = new TerminalKeyDecoder(
      (k) => keys.push(k.key),
      () => interrupted++,
    );
    d.feed("a\x03b");
    assert.deepEqual(keys, ["a", "b"]);
    assert.equal(interrupted, 1);
  });
});
