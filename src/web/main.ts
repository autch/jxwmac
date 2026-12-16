// ブラウザ版のページ。利用者が読み込んだファイルをドライブ A: に置き、マクロを選んで実行する。
//
// マクロ (.TXT) もデータ (JELIZA.DAT など) も同じ A: に置く。マクロの一覧は A: の直下の .TXT の先頭のマクロ名・見出しから作る。
// A: の中身 (読み込んだファイルとマクロが書いたファイル) は IndexedDB に残し、次に開いたときに戻す。
// 開発用サーバ (tools/web.ts) から開いたときは、サーバの --macros・--data のファイルを最初から読み込む
// (マクロが書き換えたファイルは上書きしない)。

import { createBuiltins } from "../core/builtins/index.ts";
import { PRError } from "../core/errors.ts";
import { Interp } from "../core/interp.ts";
import { MacroCatalog, type MacroEntry, macroLoader } from "../core/macrolist.ts";
import { MemoryFileSystem } from "../core/memfs.ts";
import { ParseError } from "../core/parser.ts";
import { Session } from "../core/session.ts";
import { driveFiles, stamp, zipFiles } from "./drive.ts";
import { WebHost } from "./host.ts";
import { IndexedDbStore, PersistentDrive } from "./storage.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("screen");
const cursorEl = $<HTMLElement>("cursor");
const inputEl = $<HTMLInputElement>("ime");
const macroSelect = $<HTMLSelectElement>("macros");
const runButton = $<HTMLButtonElement>("run");
const stopButton = $<HTMLButtonElement>("stop");
const statusEl = $<HTMLElement>("status");
const filesEl = $<HTMLElement>("files");
const clearButton = $<HTMLButtonElement>("clear");
const driveDetails = $<HTMLDetailsElement>("drive");
const driveSummary = $<HTMLElement>("drive-summary");
const driveBody = $<HTMLTableSectionElement>("drive-body");
const zipAllButton = $<HTMLButtonElement>("zip-all");
const zipMacroButton = $<HTMLButtonElement>("zip-macro");
const onlyMacroCheck = $<HTMLInputElement>("only-macro");

const fs = new MemoryFileSystem(["A"]);
/** init() で作る。ファイルを扱う操作は ready を待ってから使う。 */
let drive!: PersistentDrive;
let audio: AudioContext | null = null;
let running: WebHost | null = null;

function status(text: string, error = false): void {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", error);
}

// ---- ファイル ----

/** 相対パス ("DIR/FILE" や "DIR\\FILE") を A: の絶対パスにする。 */
function drivePath(relPath: string): string | null {
  const parts = relPath.split(/[\\/]/).filter(Boolean);
  return parts.length ? `A:\\${parts.join("\\")}` : null;
}

type LoadedFile = { path: string; data: Uint8Array; mtime?: Date };

/** 読み込んだファイルを A: に置く。置いた数を返す。 */
function putFiles(files: LoadedFile[]): number {
  return drive.loadFiles(() => {
    let n = 0;
    for (const f of files) {
      const p = drivePath(f.path);
      if (!p) continue;
      fs.put(p, f.data, f.mtime);
      n++;
    }
    return n;
  });
}

function readFile(name: string): Uint8Array | null {
  return fs.get(`A:\\${name}`) ?? null;
}

const catalog = new MacroCatalog();

/** A: の直下の .TXT のうち、マクロ名の書かれたもの。ヘッダはファイルが変わるまで読み直さない。 */
function macroList(): MacroEntry[] {
  const files = fs.list("A:\\").filter((e) => !e.isDir);
  return catalog.list(files.map((e) => ({ file: e.name, stamp: `${e.mtime.getTime()}:${e.size}`, read: () => readFile(e.name) })));
}

/** 選べるマクロ: マクロ名の書かれた .TXT (マクロ名と見出しを添える) と、そのほかの .TXT。 */
function refreshMacros(): void {
  const listed = macroList();
  const files = fs.list("A:\\").filter((e) => !e.isDir);
  const listedFiles = new Set(listed.map((m) => m.file.toUpperCase()));
  const prev = macroSelect.value;
  macroSelect.replaceChildren();
  for (const m of listed) {
    macroSelect.append(new Option(`${m.name}  (${m.file})  ${m.caption}`, m.file));
  }
  for (const f of files) {
    if (!/\.TXT$/i.test(f.name) || listedFiles.has(f.name.toUpperCase())) continue;
    macroSelect.append(new Option(f.name, f.name));
  }
  if (prev && [...macroSelect.options].some((o) => o.value === prev)) macroSelect.value = prev;
  filesEl.textContent = `A: に ${files.length} 個のファイル`;
  runButton.disabled = running !== null || macroSelect.options.length === 0;
  renderDrive();
}

// ---- A: のファイルの一覧とダウンロード ----

function download(name: string, data: Uint8Array, type = "application/octet-stream"): void {
  const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function currentFiles() {
  return driveFiles(fs.entries(), (k) => drive.writtenByMacro(k));
}

function formatTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 一覧を描き直す。閉じているときは見出しの数だけ。 */
function renderDrive(): void {
  const all = drive ? currentFiles() : [];
  const files = all.filter((f) => !f.entry.isDir);
  const byMacro = files.filter((f) => f.byMacro);
  driveSummary.textContent = `A: のファイル (${files.length} 個、うちマクロが書いたもの ${byMacro.length} 個)`;
  zipAllButton.disabled = files.length === 0;
  zipMacroButton.disabled = byMacro.length === 0;
  if (!driveDetails.open) return;
  const shown = onlyMacroCheck.checked ? byMacro : files;
  const rows = shown.map((f) => {
    const tr = document.createElement("tr");
    const cell = (text: string, cls?: string) => {
      const td = document.createElement("td");
      td.textContent = text;
      if (cls) td.className = cls;
      tr.append(td);
    };
    cell(f.path, "name");
    cell(f.entry.data.length.toLocaleString(), "size");
    cell(formatTime(f.entry.mtime));
    cell(f.byMacro ? "マクロが書いた" : "読み込んだ", f.byMacro ? "macro" : "");
    const td = document.createElement("td");
    const b = document.createElement("button");
    b.textContent = "保存";
    b.addEventListener("click", () => download(f.entry.name, f.entry.data));
    td.append(b);
    tr.append(td);
    return tr;
  });
  driveBody.replaceChildren(...rows);
}

driveDetails.addEventListener("toggle", renderDrive);
onlyMacroCheck.addEventListener("change", renderDrive);
zipAllButton.addEventListener("click", async () => {
  await ready;
  download(`A-${stamp(new Date())}.zip`, zipFiles(currentFiles()), "application/zip");
});
zipMacroButton.addEventListener("click", async () => {
  await ready;
  download(`A-macro-${stamp(new Date())}.zip`, zipFiles(currentFiles().filter((f) => f.byMacro)), "application/zip");
});

async function loadFileList(list: Iterable<File>): Promise<void> {
  await ready;
  const files: LoadedFile[] = [];
  for (const f of list) {
    // フォルダを選んだときは webkitRelativePath が "フォルダ/…" になる。いちばん上のフォルダは外す
    const path = f.webkitRelativePath ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name;
    files.push({ path, data: new Uint8Array(await f.arrayBuffer()), mtime: new Date(f.lastModified) });
  }
  const n = putFiles(files);
  refreshMacros();
  status(`${n} 個のファイルを読み込みました`);
}

/** ドロップされたもの。フォルダはその中身を (フォルダ名を外して) 置く。 */
async function loadDropped(items: DataTransferItemList): Promise<void> {
  // 項目は drop イベントの間しか読めないので、待つ前に取り出す
  const entries = [...items].map((i) => i.webkitGetAsEntry()).filter((e): e is FileSystemEntry => !!e);
  await ready;
  const files: { path: string; file: File }[] = [];
  const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      files.push({ path, file });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (batch.length === 0) break;
      for (const e of batch) await walk(e, path ? `${path}/${e.name}` : e.name);
    }
  };
  for (const e of entries) await walk(e, e.isDirectory ? "" : e.name);
  const loaded = await Promise.all(
    files.map(async ({ path, file }) => ({ path, data: new Uint8Array(await file.arrayBuffer()), mtime: new Date(file.lastModified) })),
  );
  const n = putFiles(loaded);
  refreshMacros();
  status(`${n} 個のファイルを読み込みました`);
}

/**
 * 開発用サーバのファイル。静的に置いたときは無い (404)。
 * マクロが書き換えたファイルは上書きしない。読み込んだ数と、上書きしなかった数を返す。
 */
async function loadLocal(): Promise<{ loaded: number; kept: number } | null> {
  let manifest: string[];
  try {
    const r = await fetch("local/manifest.json");
    if (!r.ok) return null;
    manifest = await r.json();
  } catch {
    return null;
  }
  const keep = manifest.filter((p) => drive.writtenByMacro(drivePath(p) ?? ""));
  const files = await Promise.all(
    manifest
      .filter((p) => !keep.includes(p))
      .map(async (p) => {
        const r = await fetch(`local/files/${p.split("/").map(encodeURIComponent).join("/")}`);
        if (!r.ok) return null;
        const lm = r.headers.get("last-modified");
        return { path: p, data: new Uint8Array(await r.arrayBuffer()), mtime: lm ? new Date(lm) : undefined };
      }),
  );
  const loaded = putFiles(files.filter((f) => f !== null));
  refreshMacros();
  return { loaded, kept: keep.length };
}

// ---- 実行 ----

async function run(file: string): Promise<void> {
  await ready;
  if (running) return;
  audio ??= new AudioContext();
  void audio.resume();
  const loader = macroLoader(macroList, readFile);
  let macro;
  try {
    macro = await loader(file);
  } catch (e) {
    status(e instanceof ParseError ? `構文エラー: ${e.message}` : String(e), true);
    return;
  }
  if (!macro) {
    status(`マクロが見つかりません: ${file}`, true);
    return;
  }

  const host = new WebHost({ canvas, cursor: cursorEl, input: inputEl, audio });
  running = host;
  runButton.disabled = true;
  stopButton.disabled = false;
  clearButton.disabled = true;
  status(`${macro.name} を実行しています`);
  const session = new Session({
    host,
    builtins: createBuiltins(),
    fs,
    loadMacro: loader,
    macroList,
    speed: 1900,
  });
  session.title = macro.name;
  const ip = new Interp(macro.program, session, { name: macro.name });
  host.start();
  let failure: string | null = null;
  try {
    await ip.run();
    session.files?.closeAll();
    const doc = session.doc;
    if (Array.from({ length: doc.lineCount }, (_, i) => doc.lineText(i).trim()).some(Boolean)) {
      session.guidance = "マクロが終了しました。何かキーを押してください";
      session.refresh();
      await host.getKey(true);
    }
  } catch (e) {
    if (e instanceof PRError) failure = `${e.code}: ${e.describe()}`;
    else failure = e instanceof Error ? (e.stack ?? e.message) : String(e);
    try {
      session.files?.closeAll();
    } catch {
      // ファイルを閉じられなくても終了する
    }
  } finally {
    host.stop();
    running = null;
    stopButton.disabled = true;
    clearButton.disabled = false;
    refreshMacros();
    await drive.flush();
  }
  if (failure) status(`マクロを中止しました: ${failure}`, true);
  else status(`${macro.name} が終了しました`);
}

// ---- ページの操作 ----

runButton.addEventListener("click", () => {
  if (macroSelect.value) void run(macroSelect.value);
});
stopButton.addEventListener("click", () => {
  running?.abort();
});
macroSelect.addEventListener("dblclick", () => runButton.click());
for (const id of ["pick-dir", "pick-files"]) {
  const input = $<HTMLInputElement>(id);
  input.addEventListener("change", () => {
    // value を空にすると FileList も空になるので、先に写しておく
    const files = [...(input.files ?? [])];
    input.value = "";
    void loadFileList(files);
  });
}
document.addEventListener("dragover", (e) => {
  e.preventDefault();
  document.body.classList.add("dragging");
});
document.addEventListener("dragleave", () => document.body.classList.remove("dragging"));
document.addEventListener("drop", (e) => {
  e.preventDefault();
  document.body.classList.remove("dragging");
  if (e.dataTransfer) void loadDropped(e.dataTransfer.items);
});

// A: を空にする。押し間違えないよう、もう一度押したときに消す
let clearArmed: ReturnType<typeof setTimeout> | null = null;
const clearLabel = clearButton.textContent;
clearButton.addEventListener("click", async () => {
  await ready;
  if (running) return;
  if (!clearArmed) {
    clearButton.textContent = "もう一度押すと消します";
    clearArmed = setTimeout(() => {
      clearArmed = null;
      clearButton.textContent = clearLabel;
    }, 4000);
    return;
  }
  clearTimeout(clearArmed);
  clearArmed = null;
  clearButton.textContent = clearLabel;
  await drive.clear();
  refreshMacros();
  status("A: を空にしました");
});

// ページを離れるときは、たまっている変化を書く
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void (drive as PersistentDrive | undefined)?.flush();
});
addEventListener("pagehide", () => void (drive as PersistentDrive | undefined)?.flush());

async function init(): Promise<void> {
  const notes: string[] = [];
  let store: IndexedDbStore | null = null;
  try {
    store = await IndexedDbStore.open();
  } catch (e) {
    notes.push(`A: の中身を保存できません (${e instanceof Error ? e.message : e})。ページを閉じると消えます。`);
  }
  drive = new PersistentDrive(fs, store, {
    onError: (e) => status(`A: の中身を保存できませんでした: ${e instanceof Error ? e.message : e}`, true),
  });
  try {
    const n = await drive.restore();
    if (n > 0) notes.push(`保存してあった A: の ${n} 個のファイルを戻しました。`);
  } catch (e) {
    notes.push(`保存してあった A: を読めませんでした (${e instanceof Error ? e.message : e})。`);
  }
  const local = await loadLocal();
  if (local) {
    notes.push(
      `開発用サーバから ${local.loaded} 個のファイルを読み込みました` +
        (local.kept ? ` (マクロが書き換えた ${local.kept} 個はそのまま)。` : "。"),
    );
  }
  refreshMacros();
  if (notes.length) status(notes.join("\n"), !store);
}

const ready = init();
