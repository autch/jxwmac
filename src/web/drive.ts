// A: の中身を、一覧の表示とダウンロード (ZIP) の形にする。DOM は使わない。

import type { MemEntry } from "../core/memfs.ts";
import { makeZip } from "./zip.ts";

export type DriveFile = {
  /** A: からの相対パス ("DIR\FILE.TXT")。各段の名前は置いたときの大文字小文字のまま。 */
  path: string;
  entry: MemEntry;
  byMacro: boolean;
};

/**
 * A: のファイルとディレクトリを、パスの順に並べる。
 * キー ("A:\DIR\FILE") は大文字なので、各段の名前はそのディレクトリの name から取る。
 */
export function driveFiles(entries: MemEntry[], byMacro: (key: string) => boolean): DriveFile[] {
  const names = new Map(entries.map((e) => [e.key, e.name]));
  const out: DriveFile[] = [];
  for (const e of entries) {
    const parts = e.key.split("\\").slice(1); // "A:" を外す
    const segs = parts.map((p, i) => names.get(["A:", ...parts.slice(0, i + 1)].join("\\")) || p);
    out.push({ path: segs.join("\\"), entry: e, byMacro: !e.isDir && byMacro(e.key) });
  }
  return out.sort((a, b) => (a.path.toUpperCase() < b.path.toUpperCase() ? -1 : a.path.toUpperCase() > b.path.toUpperCase() ? 1 : 0));
}

/** ZIP にする。中身は A: のバイト列のまま (SJIS のテキストは SJIS のまま)。 */
export function zipFiles(files: DriveFile[]): Uint8Array {
  return makeZip(
    files.map((f) => ({
      path: f.path.split("\\").join("/"),
      data: f.entry.data,
      mtime: f.entry.mtime,
      dir: f.entry.isDir,
    })),
  );
}

/** ZIP の名前に使う日時 ("20261216-1430")。 */
export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
