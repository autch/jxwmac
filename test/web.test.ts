// ブラウザ版のうち、DOM なしで確かめられる部分。
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { KeyEvent } from "../src/core/host.ts";
import { KeyboardBridge } from "../src/web/input.ts";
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

describe("キーボードと IME の入力欄", () => {
  function setup() {
    const field = { value: "" };
    const keys: KeyEvent[] = [];
    let aborts = 0;
    const b = new KeyboardBridge(field, { key: (k) => keys.push(k), abort: () => aborts++ });
    let prevented = 0;
    const down = (key: string, mods: Partial<KeyboardLike> = {}) =>
      b.keydown({ ...ev(key, mods), preventDefault: () => prevented++ });
    return { field, keys, b, down, names: () => keys.map((k) => k.key), prevented: () => prevented, aborts: () => aborts };
  }

  it("IME を通らないキーは keydown で渡し、欄に文字を入れさせない", () => {
    const t = setup();
    t.down("a");
    t.down("Enter");
    assert.deepEqual(t.names(), ["a", "{ENTER}"]);
    assert.equal(t.prevented(), 2);
  });

  it("確定した文字列を 1 文字ずつ渡す (compositionend のあとに input が来るブラウザ)", () => {
    const t = setup();
    t.down("Process", { keyCode: 229 });
    t.b.compositionStart();
    t.field.value = "にほんご";
    t.b.input(true);
    t.down("Enter", { isComposing: true, keyCode: 229 }); // 確定の Enter はマクロに渡さない
    t.field.value = "日本語";
    t.b.compositionEnd();
    t.b.input(false);
    assert.deepEqual(t.names(), ["日", "本", "語"]);
    assert.equal(t.keys[0].code, 0x93fa);
    assert.equal(t.field.value, "");
    assert.equal(t.prevented(), 0);
  });

  it("確定の input が compositionend より先に来ても、1 回だけ渡す", () => {
    const t = setup();
    t.b.compositionStart();
    t.field.value = "漢字";
    t.b.input(true);
    t.b.compositionEnd();
    t.b.input(false);
    assert.deepEqual(t.names(), ["漢", "字"]);
  });

  it("Safari: 確定の後に届く Enter (keyCode 229) はマクロに渡さない", () => {
    const t = setup();
    t.b.compositionStart();
    t.field.value = "あ";
    t.b.compositionEnd();
    t.down("Enter", { keyCode: 229 });
    assert.deepEqual(t.names(), ["あ"]);
    t.down("Enter", { keyCode: 13 });
    assert.deepEqual(t.names(), ["あ", "{ENTER}"]);
  });

  it("貼り付けなど keydown を通らない入力も文字キーにする (合成用の濁点は NFC でまとめる)", () => {
    const t = setup();
    t.field.value = "ｶﾞか\u3099";
    t.b.input(false);
    assert.deepEqual(t.names(), ["ｶ", "ﾞ", "が"]);
    assert.equal(t.field.value, "");
  });

  it("Ctrl+C は中断", () => {
    const t = setup();
    t.down("c", { ctrlKey: true });
    assert.equal(t.aborts(), 1);
    assert.deepEqual(t.names(), []);
  });
});
