// ブラウザ版のページ。利用者が読み込んだファイルをドライブ A: に置き、マクロを選んで実行する。
//
// マクロ (.TXT と MACNAME.LST) もデータ (JELIZA.DAT など) も同じ A: に置く。
// マクロが書いたファイルはページを開いている間だけ残る。
// 開発用サーバ (tools/web.ts) から開いたときは、サーバの --macros・--data のファイルを最初から読み込む。

import { createBuiltins } from "../core/builtins/index.ts";
import { PRError } from "../core/errors.ts";
import { Interp } from "../core/interp.ts";
import { type MacroEntry, macroLoader, parseMacroList } from "../core/macrolist.ts";
import { MemoryFileSystem } from "../core/memfs.ts";
import { ParseError } from "../core/parser.ts";
import { Session } from "../core/session.ts";
import { decodeSjisText } from "../core/sjis.ts";
import { WebHost } from "./host.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("screen");
const cursorEl = $<HTMLElement>("cursor");
const inputEl = $<HTMLInputElement>("ime");
const macroSelect = $<HTMLSelectElement>("macros");
const runButton = $<HTMLButtonElement>("run");
const stopButton = $<HTMLButtonElement>("stop");
const statusEl = $<HTMLElement>("status");
const filesEl = $<HTMLElement>("files");

const fs = new MemoryFileSystem(["A"]);
let audio: AudioContext | null = null;
let running: WebHost | null = null;

function status(text: string, error = false): void {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", error);
}

// ---- ファイル ----

/** パスの区切りを DOS の形にして A: に置く。 */
function putFile(relPath: string, data: Uint8Array): void {
  const parts = relPath.split(/[\\/]/).filter(Boolean);
  if (parts.length === 0) return;
  fs.put(`A:\\${parts.join("\\")}`, data);
}

function readFile(name: string): Uint8Array | null {
  return fs.get(`A:\\${name}`) ?? null;
}

function macroList(): MacroEntry[] {
  const lst = readFile("MACNAME.LST");
  return lst ? parseMacroList(decodeSjisText(lst)) : [];
}

/** 選べるマクロ: MACNAME.LST に載っているものと、A: の直下にある .TXT。 */
function refreshMacros(): void {
  const listed = macroList();
  const files = fs.list("A:\\").filter((e) => !e.isDir);
  const listedFiles = new Set(listed.map((m) => m.file.toUpperCase()));
  const prev = macroSelect.value;
  macroSelect.replaceChildren();
  for (const m of listed) {
    if (!readFile(m.file)) continue;
    macroSelect.append(new Option(`${m.name}  (${m.file})  ${m.caption}`, m.file));
  }
  for (const f of files) {
    if (!/\.TXT$/i.test(f.name) || listedFiles.has(f.name.toUpperCase())) continue;
    macroSelect.append(new Option(f.name, f.name));
  }
  if (prev && [...macroSelect.options].some((o) => o.value === prev)) macroSelect.value = prev;
  filesEl.textContent = `A: に ${files.length} 個のファイル`;
  runButton.disabled = running !== null || macroSelect.options.length === 0;
}

async function loadFileList(list: Iterable<File>): Promise<void> {
  let n = 0;
  for (const f of list) {
    // フォルダを選んだときは webkitRelativePath が "フォルダ/…" になる。いちばん上のフォルダは外す
    const rel = f.webkitRelativePath ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name;
    putFile(rel, new Uint8Array(await f.arrayBuffer()));
    n++;
  }
  refreshMacros();
  status(`${n} 個のファイルを読み込みました`);
}

/** ドロップされたもの。フォルダはその中身を (フォルダ名を外して) 置く。 */
async function loadDropped(items: DataTransferItemList): Promise<void> {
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
  const entries = [...items].map((i) => i.webkitGetAsEntry()).filter((e): e is FileSystemEntry => !!e);
  for (const e of entries) await walk(e, e.isDirectory ? "" : e.name);
  for (const { path, file } of files) putFile(path, new Uint8Array(await file.arrayBuffer()));
  refreshMacros();
  status(`${files.length} 個のファイルを読み込みました`);
}

/** 開発用サーバのファイル。静的に置いたときは無い (404)。 */
async function loadLocal(): Promise<void> {
  let manifest: string[];
  try {
    const r = await fetch("local/manifest.json");
    if (!r.ok) return;
    manifest = await r.json();
  } catch {
    return;
  }
  await Promise.all(
    manifest.map(async (p) => {
      const r = await fetch(`local/files/${p.split("/").map(encodeURIComponent).join("/")}`);
      if (r.ok) putFile(p, new Uint8Array(await r.arrayBuffer()));
    }),
  );
  refreshMacros();
  status(`開発用サーバから ${manifest.length} 個のファイルを読み込みました`);
}

// ---- 実行 ----

async function run(file: string): Promise<void> {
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
    refreshMacros();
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

refreshMacros();
void loadLocal();
