// メモリ上の FileSystem。テストと、ブラウザのホストで使う。
// パスは "A:\DIR\FILE" の形。大文字小文字は区別しない。

import { PRError } from "./errors.ts";
import type { DirEntry, FileSystem } from "./fs.ts";

type Node = { name: string; isDir: boolean; data: Uint8Array; mtime: Date };

/** ファイルかディレクトリ 1 つ。key は大文字にした絶対パス ("A:\DIR\FILE")。 */
export type MemEntry = Node & { key: string };

export class MemoryFileSystem implements FileSystem {
  private nodes = new Map<string, Node>();
  private driveList: string[];
  /**
   * 中身が変わったときに呼ぶ (ブラウザ版の保存に使う)。entry が null なら消えた。
   * ドライブのルートは知らせない。
   */
  onChange: ((key: string, entry: MemEntry | null) => void) | null = null;

  private setNode(k: string, n: Node): void {
    this.nodes.set(k, n);
    this.onChange?.(k, { ...n, key: k });
  }

  private deleteNode(k: string): void {
    if (this.nodes.delete(k)) this.onChange?.(k, null);
  }

  /** ドライブのルートを除く、すべてのファイルとディレクトリ。 */
  entries(): MemEntry[] {
    return [...this.nodes].filter(([k]) => !k.endsWith("\\")).map(([key, n]) => ({ ...n, key }));
  }

  /** entries() で書き出したものを戻す。onChange は呼ばない。 */
  restore(entries: Iterable<MemEntry>): void {
    for (const e of entries) {
      const k = this.key(e.key);
      if (k.endsWith("\\")) continue;
      this.nodes.set(k, { name: e.name, isDir: e.isDir, data: e.data, mtime: e.mtime });
    }
  }

  /** ドライブのルートだけにする。onChange は呼ばない。 */
  clear(): void {
    for (const k of [...this.nodes.keys()]) if (!k.endsWith("\\")) this.nodes.delete(k);
  }

  constructor(drives: string[] = ["A"]) {
    this.driveList = drives.map((d) => d.toUpperCase());
    for (const d of this.driveList) this.nodes.set(`${d}:\\`, { name: "", isDir: true, data: new Uint8Array(), mtime: new Date() });
  }

  private key(path: string): string {
    const k = path.toUpperCase().replace(/\\+$/, "");
    return /^[A-Z]:$/.test(k) ? k + "\\" : k;
  }

  private parent(path: string): string {
    const k = this.key(path);
    const i = k.lastIndexOf("\\");
    return i <= 2 ? k.slice(0, 3) : k.slice(0, i);
  }

  /** ファイルを置く (親ディレクトリも作る)。mtime は省略すると今。 */
  put(path: string, data: Uint8Array | string, mtime: Date = new Date()): void {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    const k = this.key(path);
    const parts = k.split("\\");
    // 途中のディレクトリの名前は、渡されたパスの大文字小文字のままにする
    const names = path.replace(/\\+$/, "").split("\\");
    for (let i = 2; i < parts.length; i++) {
      const dk = parts.slice(0, i).join("\\");
      if (!this.nodes.has(dk)) this.setNode(dk, { name: names[i - 1], isDir: true, data: new Uint8Array(), mtime: new Date() });
    }
    const name = path.replace(/\\+$/, "").split("\\").pop()!;
    this.setNode(k, { name, isDir: false, data: bytes, mtime });
  }

  get(path: string): Uint8Array | undefined {
    return this.nodes.get(this.key(path))?.data;
  }

  drives(): string[] {
    return [...this.driveList];
  }

  stat(path: string): DirEntry | null {
    const n = this.nodes.get(this.key(path));
    return n ? { name: n.name, isDir: n.isDir, size: n.data.length, mtime: n.mtime } : null;
  }

  read(path: string): Uint8Array {
    const n = this.nodes.get(this.key(path));
    if (!n || n.isDir) throw new PRError(306, path);
    return n.data;
  }

  write(path: string, data: Uint8Array): void {
    const p = this.nodes.get(this.parent(path));
    if (!p || !p.isDir) throw new PRError(307, path);
    const name = path.split("\\").pop()!;
    const old = this.nodes.get(this.key(path));
    if (old?.isDir) throw new PRError(314, path);
    this.setNode(this.key(path), { name: old?.name ?? name, isDir: false, data: Uint8Array.from(data), mtime: new Date() });
  }

  remove(path: string): void {
    const n = this.nodes.get(this.key(path));
    if (!n || n.isDir) throw new PRError(306, path);
    this.deleteNode(this.key(path));
  }

  rename(from: string, to: string): void {
    const n = this.nodes.get(this.key(from));
    if (!n) throw new PRError(306, from);
    this.deleteNode(this.key(from));
    this.setNode(this.key(to), { ...n, name: to.split("\\").pop()! });
  }

  mkdir(path: string): void {
    if (this.nodes.has(this.key(path))) throw new PRError(314, path);
    this.setNode(this.key(path), { name: path.split("\\").pop()!, isDir: true, data: new Uint8Array(), mtime: new Date() });
  }

  rmdir(path: string): void {
    const k = this.key(path);
    if ([...this.nodes.keys()].some((x) => x.startsWith(k + "\\"))) throw new PRError(305, path);
    this.deleteNode(k);
  }

  list(dir: string): DirEntry[] {
    const k = this.key(dir);
    const n = this.nodes.get(k);
    if (!n || !n.isDir) throw new PRError(307, dir);
    const prefix = k.endsWith("\\") ? k : k + "\\";
    const out: DirEntry[] = [];
    for (const [p, node] of this.nodes) {
      if (p === k || !p.startsWith(prefix)) continue;
      if (p.slice(prefix.length).includes("\\")) continue;
      out.push({ name: node.name, isDir: node.isDir, size: node.data.length, mtime: node.mtime });
    }
    return out.sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  freeSpace(): number {
    return 100 * 1024 * 1024;
  }

  totalSpace(): number {
    return 200 * 1024 * 1024;
  }

  volumeLabel(drive: string): string {
    return `MEM_${drive.toUpperCase()}`;
  }
}
