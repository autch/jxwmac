// DOS 風のファイルシステム抽象と、マクロから使うファイル番号の管理。
//
// パスは常に "A:\DIR\FILE.EXT" の形 (ドライブ付き絶対パス) でホストに渡す。
// 大文字小文字は区別しない。

import { PRError } from "./errors.ts";

export type DirEntry = { name: string; isDir: boolean; size: number; mtime: Date };

export interface FileSystem {
  drives(): string[]; // ["A", "B", ...]
  stat(path: string): DirEntry | null;
  read(path: string): Uint8Array;
  write(path: string, data: Uint8Array): void;
  remove(path: string): void;
  rename(from: string, to: string): void;
  mkdir(path: string): void;
  rmdir(path: string): void;
  list(dir: string): DirEntry[];
  freeSpace(drive: string): number;
  totalSpace(drive: string): number;
  volumeLabel(drive: string): string;
}

export class DosPath {
  drive = "A";
  /** ドライブごとのカレントディレクトリ ("\" 始まり、末尾 "\" なし。ルートは "\")。 */
  cwd = new Map<string, string>();

  current(drive = this.drive): string {
    return this.cwd.get(drive) ?? "\\";
  }

  /** 相対パスを絶対パスにする。"." ".." を解決する。 */
  resolve(p: string): string {
    let s = p.normalize("NFKC").replace(/\//g, "\\").trim();
    let drive = this.drive;
    const m = /^([A-Za-z]):/.exec(s);
    if (m) {
      drive = m[1].toUpperCase();
      s = s.slice(2);
    }
    let parts: string[];
    if (s.startsWith("\\")) parts = [];
    else parts = this.current(drive).split("\\").filter(Boolean);
    for (const seg of s.split("\\")) {
      if (seg === "" || seg === ".") continue;
      if (seg === "..") parts.pop();
      else parts.push(seg);
    }
    return `${drive}:\\${parts.join("\\")}`;
  }

  static split(abs: string): { drive: string; dir: string; file: string } {
    const m = /^([A-Za-z]:)(.*)$/.exec(abs);
    const drive = m ? m[1] : "";
    const rest = m ? m[2] : abs;
    const i = rest.lastIndexOf("\\");
    return { drive, dir: rest.slice(0, i + 1), file: rest.slice(i + 1) };
  }
}

/** DOS のワイルドカード (* ?) で照合する。大文字小文字は区別しない。 */
export function wildcardMatch(pattern: string, name: string): boolean {
  const p = pattern.toUpperCase();
  const n = name.toUpperCase();
  // "*.*" は拡張子なしの名前にも一致する
  if (p === "*.*" || p === "*") return true;
  const re = new RegExp(
    "^" + p.replace(/[.+^${}()|[\]\\]/g, (c) => "\\" + c).replace(/\*/g, ".*").replace(/\?/g, ".?") + "$",
  );
  return re.test(n);
}

type OpenFile = {
  path: string;
  mode: "INPUT" | "OUTPUT" | "OUTIN";
  data: Uint8Array;
  len: number;
  pos: number;
  dirty: boolean;
  missing: boolean;
};

/** マクロの Open/Create/Close とファイル番号の対応。内容はメモリに読み込み、Close で書き戻す。 */
export class FileTable {
  private files = new Map<number, OpenFile>();
  /**
   * 直前のファイル操作 (Open/Create/Close) で開けなかったファイル番号。
   * 開いていない番号の Missing は、直前に開けなかった番号なら TRUE、ほかはエラー 214
   * (np21nt: 開けなかった直後の Missing は TRUE。間に別の番号の Open/Close をはさむと 214。
   *  一度も開いていない番号・Close した番号も 214)
   */
  private lastFailed: number | null = null;
  private fs: FileSystem;
  private path: DosPath;

  constructor(fs: FileSystem, path: DosPath) {
    this.fs = fs;
    this.path = path;
  }

  isMissing(n: number): boolean {
    const f = this.files.get(n);
    if (f) return f.missing;
    if (this.lastFailed === n) return true;
    throw new PRError(214, `ファイル番号 ${n} は開いていない`);
  }

  open(n: number, name: string, mode: string): void {
    this.lastFailed = null;
    if (this.files.has(n)) throw new PRError(301);
    if (this.files.size >= 20) {
      this.lastFailed = n;
      return;
    }
    const m = mode.toUpperCase();
    if (m !== "INPUT" && m !== "OUTPUT" && m !== "OUTIN") throw new PRError(214, `入出力属性: ${mode}`);
    const path = this.path.resolve(name);
    const st = this.fs.stat(path);
    if (!st || st.isDir) {
      this.lastFailed = n;
      return;
    }
    const data = this.fs.read(path);
    this.files.set(n, { path, mode: m, data: Uint8Array.from(data), len: data.length, pos: 0, dirty: false, missing: false });
  }

  /** attr: "NEW" (存在すれば失敗) / "OLD" (存在しなければ失敗) / 既定: 作り直す */
  create(n: number, name: string, attr = ""): void {
    this.lastFailed = null;
    if (this.files.has(n)) throw new PRError(301);
    const path = this.path.resolve(name);
    const exists = this.fs.stat(path) !== null;
    const a = attr.toUpperCase();
    if ((a === "NEW" && exists) || (a === "OLD" && !exists)) {
      this.lastFailed = n;
      return;
    }
    if (a === "NEWOLD" && exists) {
      // 存在すれば内容を残して開く
      const data = this.fs.read(path);
      this.files.set(n, { path, mode: "OUTIN", data: Uint8Array.from(data), len: data.length, pos: 0, dirty: false, missing: false });
      return;
    }
    try {
      this.fs.write(path, new Uint8Array(0));
    } catch {
      this.lastFailed = n;
      return;
    }
    this.files.set(n, { path, mode: "OUTIN", data: new Uint8Array(256), len: 0, pos: 0, dirty: true, missing: false });
  }

  close(n: number): void {
    this.lastFailed = null;
    const f = this.files.get(n);
    if (!f) return;
    this.flush(f);
    this.files.delete(n);
  }

  closeAll(): void {
    for (const n of [...this.files.keys()]) this.close(n);
  }

  private get(n: number): OpenFile {
    const f = this.files.get(n);
    if (!f) throw new PRError(302);
    return f;
  }

  private flush(f: OpenFile): void {
    if (!f.dirty) return;
    try {
      this.fs.write(f.path, f.data.subarray(0, f.len));
    } catch {
      throw new PRError(304);
    }
    f.dirty = false;
  }

  /** 1 行読む (CR LF / LF の前まで)。EOF なら null。 */
  readLine(n: number): Uint8Array | null {
    const f = this.get(n);
    if (f.mode === "OUTPUT") throw new PRError(303);
    if (f.pos >= f.len) {
      f.missing = true;
      return null;
    }
    let e = f.pos;
    while (e < f.len && f.data[e] !== 0x0a) e++;
    let line = f.data.subarray(f.pos, e);
    if (line.length > 0 && line[line.length - 1] === 0x0d) line = line.subarray(0, line.length - 1);
    f.pos = e < f.len ? e + 1 : e;
    f.missing = false;
    return line;
  }

  readBytes(n: number, count: number): Uint8Array | null {
    const f = this.get(n);
    if (f.mode === "OUTPUT") throw new PRError(303);
    if (f.pos >= f.len) {
      f.missing = true;
      return null;
    }
    const out = f.data.slice(f.pos, Math.min(f.len, f.pos + count));
    f.pos += out.length;
    f.missing = false;
    return out;
  }

  /** Input 用: カンマか改行までの 1 データ。前後の空白を除く。"…" でくくられていれば外す。 */
  readField(n: number): Uint8Array | null {
    const f = this.get(n);
    if (f.mode === "OUTPUT") throw new PRError(303);
    // 先頭の空白・改行を読み飛ばす
    while (f.pos < f.len && (f.data[f.pos] === 0x20 || f.data[f.pos] === 0x09 || f.data[f.pos] === 0x0d || f.data[f.pos] === 0x0a)) f.pos++;
    if (f.pos >= f.len || f.data[f.pos] === 0x1a) {
      f.missing = true;
      return null;
    }
    let start = f.pos;
    let end: number;
    if (f.data[f.pos] === 0x22) {
      start = ++f.pos;
      while (f.pos < f.len && f.data[f.pos] !== 0x22 && f.data[f.pos] !== 0x0a) f.pos++;
      end = f.pos;
      if (f.data[f.pos] === 0x22) f.pos++;
      while (f.pos < f.len && f.data[f.pos] !== 0x2c && f.data[f.pos] !== 0x0a) f.pos++;
    } else {
      while (f.pos < f.len && f.data[f.pos] !== 0x2c && f.data[f.pos] !== 0x0a && f.data[f.pos] !== 0x0d) f.pos++;
      end = f.pos;
      while (end > start && (f.data[end - 1] === 0x20 || f.data[end - 1] === 0x09)) end--;
    }
    if (f.pos < f.len && f.data[f.pos] === 0x0d) f.pos++;
    if (f.pos < f.len && (f.data[f.pos] === 0x2c || f.data[f.pos] === 0x0a)) f.pos++;
    f.missing = false;
    return f.data.slice(start, end);
  }

  /** 改行まで (データ区切りの行) を読み飛ばしたか。MatInput 用に、直前の区切りが改行だったかを返す。 */
  lastWasEol(n: number): boolean {
    const f = this.get(n);
    return f.pos === 0 || f.pos >= f.len || f.data[f.pos - 1] === 0x0a;
  }

  write(n: number, bytes: Uint8Array): void {
    const f = this.get(n);
    if (f.mode === "INPUT") throw new PRError(304);
    const need = f.pos + bytes.length;
    if (need > f.data.length) {
      const d = new Uint8Array(Math.max(need, f.data.length * 2));
      d.set(f.data.subarray(0, f.len));
      f.data = d;
    }
    f.data.set(bytes, f.pos);
    f.pos += bytes.length;
    if (f.pos > f.len) f.len = f.pos;
    f.dirty = true;
    f.missing = false;
  }

  seek(n: number, pos: number): void {
    const f = this.get(n);
    f.pos = Math.max(0, Math.min(pos, f.len));
  }

  /** ファイルの最後へ移動 (追記用)。 */
  seekEnd(n: number): void {
    const f = this.get(n);
    f.pos = f.len;
  }

  info(n: number, attr: string): string | number | boolean {
    const f = this.get(n);
    switch (attr.toUpperCase()) {
      case "ACCESS":
        return f.mode;
      case "ERASABLE":
        return f.mode !== "INPUT";
      case "NAME":
        return f.path;
      case "POINTER":
        return f.pos;
      case "SIZE":
        return f.len;
      case "ERRORCODE":
        return 0;
    }
    throw new PRError(214, `検査属性: ${attr}`);
  }

  /** Erase: ファイル番号のファイルの現在位置以降を消去する。 */
  erase(n: number): void {
    const f = this.get(n);
    f.len = f.pos;
    f.dirty = true;
  }
}
