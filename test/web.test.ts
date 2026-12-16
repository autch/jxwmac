// ブラウザ版のうち、DOM なしで確かめられる部分。
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { KeyEvent } from "../src/core/host.ts";
import { MemoryFileSystem } from "../src/core/memfs.ts";
import { type FileStore, PersistentDrive, type StoredEntry } from "../src/web/storage.ts";
import { driveFiles, stamp, zipFiles } from "../src/web/drive.ts";
import { KeyboardBridge } from "../src/web/input.ts";
import { crc32, makeZip } from "../src/web/zip.ts";
import { cellLines } from "../src/web/lines.ts";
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

/** メモリ上の保存先。 */
class FakeStore implements FileStore {
  rows = new Map<string, StoredEntry>();
  applied = 0;
  fail = false;
  async loadAll() {
    return [...this.rows.values()].map((e) => ({ ...e }));
  }
  async apply(puts: StoredEntry[], deletes: string[]) {
    if (this.fail) throw new Error("quota");
    this.applied++;
    for (const k of deletes) this.rows.delete(k);
    for (const e of puts) this.rows.set(e.key, { ...e, data: Uint8Array.from(e.data) });
  }
  async clear() {
    this.rows.clear();
  }
}

describe("A: の保存 (PersistentDrive)", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  const text = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : undefined);

  it("読み込んだファイルとマクロが書いたファイルを書き、次に開いたときに戻す", async () => {
    const store = new FakeStore();
    const fs = new MemoryFileSystem();
    const drive = new PersistentDrive(fs, store, { delayMs: 60_000 });
    drive.loadFiles(() => fs.put("A:\\DATA\\JELIZA.DAT", bytes("loaded")));
    fs.write("A:\\DIARY.TXT", bytes("by macro"));
    fs.mkdir("A:\\WORK");
    assert.equal(store.rows.size, 0, "flush までは書かない");
    await drive.flush();
    assert.deepEqual([...store.rows.keys()].sort(), ["A:\\DATA", "A:\\DATA\\JELIZA.DAT", "A:\\DIARY.TXT", "A:\\WORK"]);

    const fs2 = new MemoryFileSystem();
    const drive2 = new PersistentDrive(fs2, store);
    assert.equal(await drive2.restore(), 2);
    assert.equal(text(fs2.get("A:\\DATA\\JELIZA.DAT")), "loaded");
    assert.equal(text(fs2.get("A:\\DIARY.TXT")), "by macro");
    assert.ok(fs2.stat("A:\\WORK")?.isDir);
    assert.deepEqual(fs2.list("A:\\").map((e) => e.name), ["DATA", "DIARY.TXT", "WORK"]);
    assert.equal(drive2.writtenByMacro("a:\\diary.txt"), true);
    assert.equal(drive2.writtenByMacro("A:\\DATA\\JELIZA.DAT"), false);
  });

  it("マクロが書き直したファイルは、マクロが書いたものになる", async () => {
    const fs = new MemoryFileSystem();
    const drive = new PersistentDrive(fs, new FakeStore(), { delayMs: 60_000 });
    drive.loadFiles(() => fs.put("A:\\JELIZA.DAT", bytes("v1")));
    assert.equal(drive.writtenByMacro("A:\\JELIZA.DAT"), false);
    fs.write("A:\\JELIZA.DAT", bytes("learned"));
    assert.equal(drive.writtenByMacro("A:\\JELIZA.DAT"), true);
    // 利用者が読み込み直せば、読み込んだものに戻る
    drive.loadFiles(() => fs.put("A:\\JELIZA.DAT", bytes("v2")));
    assert.equal(drive.writtenByMacro("A:\\JELIZA.DAT"), false);
  });

  it("flush までの変化はまとめ、消したファイルは保存先からも消す", async () => {
    const store = new FakeStore();
    const fs = new MemoryFileSystem();
    const drive = new PersistentDrive(fs, store, { delayMs: 60_000 });
    fs.write("A:\\A.TXT", bytes("1"));
    fs.write("A:\\A.TXT", bytes("2"));
    fs.write("A:\\TMP.TXT", bytes("x"));
    fs.rename("A:\\A.TXT", "A:\\B.TXT");
    await drive.flush();
    assert.equal(store.applied, 1);
    assert.deepEqual([...store.rows.keys()].sort(), ["A:\\B.TXT", "A:\\TMP.TXT"]);
    assert.equal(text(store.rows.get("A:\\B.TXT")?.data), "2");
    fs.remove("A:\\TMP.TXT");
    await drive.flush();
    assert.deepEqual([...store.rows.keys()], ["A:\\B.TXT"]);
  });

  it("変化してから少し待つと、ひとりでに書く", async () => {
    const store = new FakeStore();
    const fs = new MemoryFileSystem();
    new PersistentDrive(fs, store, { delayMs: 5 });
    fs.write("A:\\X.TXT", bytes("x"));
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(store.rows.has("A:\\X.TXT"));
  });

  it("空にすると、A: も保存先も空になる", async () => {
    const store = new FakeStore();
    const fs = new MemoryFileSystem();
    const drive = new PersistentDrive(fs, store, { delayMs: 60_000 });
    fs.write("A:\\X.TXT", bytes("x"));
    await drive.flush();
    fs.write("A:\\Y.TXT", bytes("y"));
    await drive.clear();
    await drive.flush();
    assert.deepEqual(fs.list("A:\\"), []);
    assert.equal(store.rows.size, 0);
  });

  it("書けなかったときは onError で知らせ、その後も書き続ける", async () => {
    const store = new FakeStore();
    const fs = new MemoryFileSystem();
    const errors: unknown[] = [];
    const drive = new PersistentDrive(fs, store, { delayMs: 60_000, onError: (e) => errors.push(e) });
    store.fail = true;
    fs.write("A:\\X.TXT", bytes("x"));
    await drive.flush();
    assert.equal(errors.length, 1);
    store.fail = false;
    fs.write("A:\\Y.TXT", bytes("y"));
    await drive.flush();
    assert.ok(store.rows.has("A:\\Y.TXT"));
  });

  it("保存先が無いときはメモリだけで動く", async () => {
    const fs = new MemoryFileSystem();
    const drive = new PersistentDrive(fs, null);
    fs.write("A:\\X.TXT", bytes("x"));
    await drive.flush();
    assert.equal(await drive.restore(), 0);
    assert.equal(drive.persistent, false);
    assert.equal(text(fs.get("A:\\X.TXT")), "x");
  });
});

/** テスト用の小さな ZIP の読み取り (中央ディレクトリから、stored だけ)。 */
function readZip(zip: Uint8Array) {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  assert.equal(v.getUint32(end, true), 0x06054b50);
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const out: { name: string; data: Uint8Array; crc: number; flags: number; attr: number; date: number; time: number }[] = [];
  for (let i = 0; i < count; i++) {
    assert.equal(v.getUint32(p, true), 0x02014b50);
    const flags = v.getUint16(p + 8, true);
    const time = v.getUint16(p + 12, true);
    const date = v.getUint16(p + 14, true);
    const crc = v.getUint32(p + 16, true);
    const size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const attr = v.getUint32(p + 38, true);
    const off = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen));
    assert.equal(v.getUint32(off, true), 0x04034b50);
    const dataStart = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
    out.push({ name, data: zip.subarray(dataStart, dataStart + size), crc, flags, attr, date, time });
    p += 46 + nameLen;
  }
  return out;
}

describe("ZIP", () => {
  it("CRC-32", () => {
    assert.equal(crc32(new TextEncoder().encode("hello")), 0x3610a686);
    assert.equal(crc32(new Uint8Array(0)), 0);
  });

  it("ファイルとディレクトリを、名前 (UTF-8)・中身・日時ごと書く", () => {
    const mtime = new Date(2026, 11, 16, 14, 30, 42);
    const sjis = Uint8Array.from([0x82, 0xa0, 0x0d, 0x0a]);
    const zip = makeZip([
      { path: "DIR", mtime, dir: true },
      { path: "DIR/日記.TXT", data: sjis, mtime },
      { path: "EMPTY.DAT", data: new Uint8Array(0), mtime },
    ]);
    const r = readZip(zip);
    assert.deepEqual(r.map((e) => e.name), ["DIR/", "DIR/日記.TXT", "EMPTY.DAT"]);
    assert.deepEqual([...r[1].data], [...sjis]);
    assert.equal(r[1].crc, crc32(sjis));
    assert.ok(r.every((e) => e.flags & 0x0800), "名前は UTF-8");
    assert.equal(r[0].attr, 0x10);
    assert.equal(r[1].date, ((2026 - 1980) << 9) | (12 << 5) | 16);
    assert.equal(r[1].time, (14 << 11) | (30 << 5) | 21);
  });
});

describe("A: の一覧", () => {
  it("パスを置いたときの名前で組み立て、パスの順に並べ、マクロが書いたものに印を付ける", () => {
    const fs = new MemoryFileSystem();
    fs.put("A:\\Data\\jeliza.dat", "x");
    fs.write("A:\\Diary.txt", new TextEncoder().encode("y"));
    fs.put("A:\\BJACK.TXT", "z");
    const files = driveFiles(fs.entries(), (k) => k === "A:\\DIARY.TXT");
    assert.deepEqual(
      files.map((f) => [f.path, f.entry.isDir, f.byMacro]),
      [
        ["BJACK.TXT", false, false],
        ["Data", true, false],
        ["Data\\jeliza.dat", false, false],
        ["Diary.txt", false, true],
      ],
    );
    const names = readZip(zipFiles(files)).map((e) => e.name);
    assert.deepEqual(names, ["BJACK.TXT", "Data/", "Data/jeliza.dat", "Diary.txt"]);
  });

  it("ZIP の名前に使う日時", () => {
    assert.equal(stamp(new Date(2026, 0, 5, 9, 7)), "20260105-0907");
  });
});

describe("斜線を描くセル", () => {
  const all = () => true;
  const cells = (m: Map<number, unknown>, cols: number) =>
    [...m.keys()].sort((a, b) => a - b).map((k) => [Math.floor(k / cols), k % cols]);

  it("線が通るセルと、太さの分だけはみ出すセルを選ぶ", () => {
    // 桁 0.5〜3.5、行 0.5〜1.5 の右下がり
    const m = cellLines([{ x1: 0.5, y1: 0.5, x2: 3.5, y2: 1.5, color: 1 }], 10, 5, 0.1, 0.05, all);
    assert.deepEqual(cells(m, 10), [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [1, 3]]);
  });

  it("水平・垂直の線は、その行・桁のセルだけ。境目の上なら両側", () => {
    const h = cellLines([{ x1: 1.5, y1: 2.5, x2: 4.5, y2: 2.5, color: 1 }], 10, 5, 0.1, 0.05, all);
    assert.deepEqual(cells(h, 10), [[2, 1], [2, 2], [2, 3], [2, 4]]);
    const v = cellLines([{ x1: 3, y1: 1, x2: 3, y2: 2, color: 1 }], 10, 5, 0.1, 0.05, all);
    assert.deepEqual(cells(v, 10), [[0, 2], [0, 3], [1, 2], [1, 3], [2, 2], [2, 3]]);
  });

  it("画面の外は切り捨て、文書のセルでないところには描かない。重なった線は key に並ぶ", () => {
    const a = { x1: -5, y1: 0.5, x2: 2.5, y2: 0.5, color: 1 };
    const b = { x1: 1.5, y1: 0.5, x2: 1.5, y2: 9, color: 3 };
    const m = cellLines([a, b], 4, 3, 0.1, 0.05, (r, c) => !(r === 0 && c === 0));
    assert.deepEqual(cells(m, 4), [[0, 1], [0, 2], [1, 1], [2, 1]]);
    assert.deepEqual(m.get(1)!.lines, [a, b]);
    assert.equal(m.get(1)!.key, "-5,0.5,2.5,0.5,1;1.5,0.5,1.5,9,3");
  });
});
