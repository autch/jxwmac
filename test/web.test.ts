// ブラウザ版のうち、DOM なしで確かめられる部分。
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type KeyboardLike, toKeyEvent } from "../src/web/keys.ts";

function ev(key: string, mods: Partial<KeyboardLike> = {}): KeyboardLike {
  return { key, isComposing: false, altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, ...mods };
}

describe("ブラウザのキー入力", () => {
  it("文字・機能キーを端末と同じ表記にする", () => {
    const k = (key: string, mods?: Partial<KeyboardLike>) => {
      const r = toKeyEvent(ev(key, mods));
      return r && r !== "abort" ? r.key : r;
    };
    assert.deepEqual(
      ["a", "あ", "Enter", "Escape", "Backspace", "ArrowUp", "PageUp", "PageDown", "F10"].map((x) => k(x)),
      ["a", "あ", "{ENTER}", "{ESC}", "{BS}", "{UP}", "{ROLLDOWN}", "{ROLLUP}", "{F10}"],
    );
    const a = toKeyEvent(ev("あ"));
    assert.ok(a && a !== "abort");
    assert.equal(a.code, 0x82a0);
    const tab = toKeyEvent(ev("Tab", { shiftKey: true }));
    assert.ok(tab && tab !== "abort" && tab.shift);
  });

  it("Ctrl+文字は ^X、Ctrl+C と Pause は中断", () => {
    const x = toKeyEvent(ev("x", { ctrlKey: true }));
    assert.ok(x && x !== "abort");
    assert.deepEqual([x.key, x.code, x.ctrl], ["^X", 0x18, true]);
    assert.equal(toKeyEvent(ev("c", { ctrlKey: true })), "abort");
    assert.equal(toKeyEvent(ev("Pause")), "abort");
  });

  it("IME の変換中・修飾キーだけ・Alt や Meta との組み合わせはマクロに渡さない", () => {
    assert.equal(toKeyEvent(ev("a", { isComposing: true })), null);
    assert.equal(toKeyEvent(ev("Process")), null);
    assert.equal(toKeyEvent(ev("Shift", { shiftKey: true })), null);
    assert.equal(toKeyEvent(ev("r", { metaKey: true })), null);
    assert.equal(toKeyEvent(ev("f", { altKey: true })), null);
  });
});
