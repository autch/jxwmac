// ドライブ A: (MemoryFileSystem) の中身を IndexedDB に残し、次に開いたときに戻す。
//
// FileSystem は同期のインターフェースなので、変化はまずメモリに入れ、少し後でまとめて
// IndexedDB に書く (flush)。マクロの実行が終わったときと、ページを離れるときにも flush する。
//
// ファイルごとに、マクロが書いたものか (byMacro) を残す。開発用サーバのファイルを自動で
// 読み込むときは、マクロが書いたファイルを上書きしない (CLI で --work の層が --data より先に
// 見えるのと同じ)。利用者が選んで読み込んだファイルは、いつも上書きする。

import type { MemEntry, MemoryFileSystem } from "../core/memfs.ts";

export type StoredEntry = MemEntry & { byMacro: boolean };

/** 保存先。IndexedDB のほか、テストではメモリ上のものを使う。 */
export interface FileStore {
  loadAll(): Promise<StoredEntry[]>;
  /** puts を書き、deletes (key) を消す。1 つのトランザクションで行う。 */
  apply(puts: StoredEntry[], deletes: string[]): Promise<void>;
  clear(): Promise<void>;
}

export type PersistentDriveOptions = {
  /** 変化してから書くまでの時間 (ミリ秒) */
  delayMs?: number;
  /** 書けなかったとき */
  onError?: (e: unknown) => void;
};

export class PersistentDrive {
  private fs: MemoryFileSystem;
  private store: FileStore | null;
  private delayMs: number;
  private onError: (e: unknown) => void;
  private pending = new Map<string, StoredEntry | null>();
  private byMacro = new Set<string>();
  private loading = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();

  /** store が null なら保存しない (IndexedDB が使えないとき)。 */
  constructor(fs: MemoryFileSystem, store: FileStore | null, o: PersistentDriveOptions = {}) {
    this.fs = fs;
    this.store = store;
    this.delayMs = o.delayMs ?? 300;
    this.onError = o.onError ?? (() => {});
    fs.onChange = (key, entry) => this.changed(key, entry);
  }

  get persistent(): boolean {
    return this.store !== null;
  }

  /** 保存してあった中身を戻す。戻したファイルの数を返す。 */
  async restore(): Promise<number> {
    if (!this.store) return 0;
    const entries = await this.store.loadAll();
    this.fs.restore(entries);
    for (const e of entries) if (e.byMacro) this.byMacro.add(e.key);
    return entries.filter((e) => !e.isDir).length;
  }

  /**
   * f の中で置いたファイルは、利用者が読み込んだもの (byMacro でない) とする。
   * f は同期で書く (待つ間にマクロが書いたファイルを読み込んだものと取り違えないため)。
   */
  loadFiles<T>(f: () => T): T {
    this.loading++;
    try {
      return f();
    } finally {
      this.loading--;
    }
  }

  /** マクロが書いたファイルか。path は "A:\..." の形 (大文字小文字は問わない)。 */
  writtenByMacro(path: string): boolean {
    return this.byMacro.has(path.toUpperCase());
  }

  private changed(key: string, entry: MemEntry | null): void {
    if (entry) {
      const byMacro = this.loading === 0;
      if (byMacro) this.byMacro.add(key);
      else this.byMacro.delete(key);
      this.pending.set(key, { ...entry, byMacro });
    } else {
      this.byMacro.delete(key);
      this.pending.set(key, null);
    }
    if (this.store && !this.timer) this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** たまっている変化をすぐ書く。書き終わるまで待つ。 */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const store = this.store;
    if (!store || this.pending.size === 0) return this.chain;
    const puts: StoredEntry[] = [];
    const deletes: string[] = [];
    for (const [k, e] of this.pending) {
      if (e) puts.push(e);
      else deletes.push(k);
    }
    this.pending.clear();
    this.chain = this.chain.then(() => store.apply(puts, deletes)).catch((e) => this.onError(e));
    return this.chain;
  }

  /** A: を空にし、保存してあったものも消す。 */
  async clear(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending.clear();
    this.byMacro.clear();
    this.fs.clear();
    const store = this.store;
    if (store) {
      this.chain = this.chain.then(() => store.clear()).catch((e) => this.onError(e));
      await this.chain;
    }
  }
}

// ---- IndexedDB ----

const DB_NAME = "jxwmac";
const DB_VERSION = 1;
const STORE = "drive";

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error ?? new Error("IndexedDB のトランザクションが中止されました"));
  });
}

export class IndexedDbStore implements FileStore {
  private db: IDBDatabase;

  private constructor(db: IDBDatabase) {
    this.db = db;
  }

  static open(): Promise<IndexedDbStore> {
    return new Promise((res, rej) => {
      if (typeof indexedDB === "undefined") return rej(new Error("IndexedDB が使えません"));
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
      };
      r.onsuccess = () => res(new IndexedDbStore(r.result));
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error("IndexedDB を開けません (ほかのタブが古い版で開いています)"));
    });
  }

  async loadAll(): Promise<StoredEntry[]> {
    const tx = this.db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    await done(tx);
    return req.result as StoredEntry[];
  }

  async apply(puts: StoredEntry[], deletes: string[]): Promise<void> {
    const tx = this.db.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    for (const k of deletes) st.delete(k);
    for (const e of puts) st.put(e, e.key);
    await done(tx);
  }

  async clear(): Promise<void> {
    const tx = this.db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    await done(tx);
  }
}
