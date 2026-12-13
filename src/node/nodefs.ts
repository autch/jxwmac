// Node 用の FileSystem 実装。
// DOS のドライブをホストのディレクトリに対応付ける。ドライブには読み取り専用の下層を重ねられる
// (読み込みは「上層 → 下層」の順に探し、書き込みは常に上層へ)。
// ホストのファイル名は大文字小文字を区別しないで照合する。

import * as nfs from "node:fs";
import * as npath from "node:path";
import { PRError } from "../core/errors.ts";
import type { DirEntry, FileSystem } from "../core/fs.ts";

export type DriveMount = { upper: string; lower?: string };

export class NodeFileSystem implements FileSystem {
  private mounts: Map<string, DriveMount>;

  constructor(mounts: Record<string, DriveMount>) {
    this.mounts = new Map(Object.entries(mounts).map(([k, v]) => [k.toUpperCase(), v]));
  }

  drives(): string[] {
    return [...this.mounts.keys()].sort();
  }

  private parse(path: string): { mount: DriveMount; parts: string[] } {
    const m = /^([A-Za-z]):\\?(.*)$/.exec(path);
    if (!m) throw new PRError(308, path);
    const mount = this.mounts.get(m[1].toUpperCase());
    if (!mount) throw new PRError(310, path);
    return { mount, parts: m[2].split("\\").filter(Boolean) };
  }

  /** 大文字小文字を無視して、存在するホストのパスを探す。無ければ null。 */
  private find(root: string, parts: string[]): string | null {
    let cur = root;
    for (const p of parts) {
      let names: string[];
      try {
        names = nfs.readdirSync(cur);
      } catch {
        return null;
      }
      const hit = names.find((n) => n === p) ?? names.find((n) => n.toUpperCase() === p.toUpperCase());
      if (!hit) return null;
      cur = npath.join(cur, hit);
    }
    return cur;
  }

  /** 読み込み用: 上層、なければ下層。 */
  private locate(path: string): string | null {
    const { mount, parts } = this.parse(path);
    return this.find(mount.upper, parts) ?? (mount.lower ? this.find(mount.lower, parts) : null);
  }

  /** 書き込み用: 上層のパス (親ディレクトリは既存のものを大文字小文字無視で探し、無ければ作る)。 */
  private target(path: string): string {
    const { mount, parts } = this.parse(path);
    const existing = this.find(mount.upper, parts);
    if (existing) return existing;
    const dirParts = parts.slice(0, -1);
    let dir = this.find(mount.upper, dirParts);
    if (!dir) {
      const lowerDir = mount.lower ? this.find(mount.lower, dirParts) : null;
      if (!lowerDir && dirParts.length > 0) throw new PRError(307, path);
      dir = npath.join(mount.upper, ...dirParts);
      nfs.mkdirSync(dir, { recursive: true });
    }
    return npath.join(dir, parts[parts.length - 1] ?? "");
  }

  stat(path: string): DirEntry | null {
    const p = this.locate(path);
    if (!p) return null;
    const st = nfs.statSync(p);
    return { name: npath.basename(p), isDir: st.isDirectory(), size: st.size, mtime: st.mtime };
  }

  read(path: string): Uint8Array {
    const p = this.locate(path);
    if (!p) throw new PRError(306, path);
    try {
      return nfs.readFileSync(p);
    } catch {
      throw new PRError(303, path);
    }
  }

  write(path: string, data: Uint8Array): void {
    const p = this.target(path);
    try {
      nfs.writeFileSync(p, data);
    } catch {
      throw new PRError(314, path);
    }
  }

  remove(path: string): void {
    const { mount, parts } = this.parse(path);
    const up = this.find(mount.upper, parts);
    if (up) {
      nfs.rmSync(up);
      return;
    }
    if (mount.lower && this.find(mount.lower, parts)) throw new PRError(305, `${path} (読み取り専用)`);
    throw new PRError(306, path);
  }

  rename(from: string, to: string): void {
    const src = this.locate(from);
    if (!src) throw new PRError(306, from);
    const dst = this.target(to);
    const { mount } = this.parse(from);
    if (mount.lower && src.startsWith(mount.lower)) {
      nfs.copyFileSync(src, dst); // 下層は消せないので複製する
    } else {
      nfs.renameSync(src, dst);
    }
  }

  mkdir(path: string): void {
    nfs.mkdirSync(this.target(path), { recursive: false });
  }

  rmdir(path: string): void {
    const { mount, parts } = this.parse(path);
    const up = this.find(mount.upper, parts);
    if (!up) throw new PRError(307, path);
    nfs.rmdirSync(up);
  }

  list(dir: string): DirEntry[] {
    const { mount, parts } = this.parse(dir);
    const out = new Map<string, DirEntry>();
    for (const root of [mount.lower, mount.upper]) {
      if (!root) continue;
      const d = this.find(root, parts);
      if (!d) continue;
      for (const name of nfs.readdirSync(d)) {
        try {
          const st = nfs.statSync(npath.join(d, name));
          out.set(name.toUpperCase(), { name, isDir: st.isDirectory(), size: st.size, mtime: st.mtime });
        } catch {
          // 壊れたリンクなどは無視
        }
      }
    }
    if (out.size === 0 && !this.find(mount.upper, parts) && !(mount.lower && this.find(mount.lower, parts))) {
      throw new PRError(307, dir);
    }
    return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  freeSpace(drive: string): number {
    const m = this.mounts.get(drive.toUpperCase());
    if (!m) throw new PRError(310);
    const st = nfs.statfsSync(m.upper);
    return Number(st.bavail) * Number(st.bsize);
  }

  totalSpace(drive: string): number {
    const m = this.mounts.get(drive.toUpperCase());
    if (!m) throw new PRError(310);
    const st = nfs.statfsSync(m.upper);
    return Number(st.blocks) * Number(st.bsize);
  }

  volumeLabel(drive: string): string {
    return `JXWMAC_${drive.toUpperCase()}`;
  }
}
