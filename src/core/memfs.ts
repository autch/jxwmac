// メモリ上の FileSystem。テストと、ブラウザのホストで使う。
// パスは "A:\DIR\FILE" の形。大文字小文字は区別しない。

import { PRError } from "./errors.ts";
import type { DirEntry, FileSystem } from "./fs.ts";

type Node = { name: string; isDir: boolean; data: Uint8Array; mtime: Date };

export class MemoryFileSystem implements FileSystem {
  private nodes = new Map<string, Node>();
  private driveList: string[];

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

  /** ファイルを置く (親ディレクトリも作る)。 */
  put(path: string, data: Uint8Array | string): void {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    const k = this.key(path);
    const parts = k.split("\\");
    for (let i = 2; i < parts.length; i++) {
      const dk = parts.slice(0, i).join("\\");
      if (!this.nodes.has(dk)) this.nodes.set(dk, { name: parts[i - 1], isDir: true, data: new Uint8Array(), mtime: new Date() });
    }
    const name = path.replace(/\\+$/, "").split("\\").pop()!;
    this.nodes.set(k, { name, isDir: false, data: bytes, mtime: new Date() });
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
    this.nodes.set(this.key(path), { name: old?.name ?? name, isDir: false, data: Uint8Array.from(data), mtime: new Date() });
  }

  remove(path: string): void {
    const n = this.nodes.get(this.key(path));
    if (!n || n.isDir) throw new PRError(306, path);
    this.nodes.delete(this.key(path));
  }

  rename(from: string, to: string): void {
    const n = this.nodes.get(this.key(from));
    if (!n) throw new PRError(306, from);
    this.nodes.delete(this.key(from));
    this.nodes.set(this.key(to), { ...n, name: to.split("\\").pop()! });
  }

  mkdir(path: string): void {
    if (this.nodes.has(this.key(path))) throw new PRError(314, path);
    this.nodes.set(this.key(path), { name: path.split("\\").pop()!, isDir: true, data: new Uint8Array(), mtime: new Date() });
  }

  rmdir(path: string): void {
    const k = this.key(path);
    if ([...this.nodes.keys()].some((x) => x.startsWith(k + "\\"))) throw new PRError(305, path);
    this.nodes.delete(k);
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
