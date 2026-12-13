// マクロの実行環境。RunSystemMacro で呼ばれたマクロとも共有する
// (一太郎の画面・文書・開いているファイル・Common 変数など)。

import { TextDocument } from "./document.ts";
import { DosPath, FileTable, type FileSystem } from "./fs.ts";
import type { Host, ScreenView } from "./host.ts";
import type { Builtin, Slot } from "./interp.ts";
import type { Program } from "./ast.ts";

export type MacroSource = { name: string; program: Program };

export type SessionOptions = {
  host: Host;
  builtins: Map<string, Builtin>;
  fs?: FileSystem;
  /** マクロ名 (MACNAME.LST の見出し) かファイル名から、マクロを読み込む。 */
  loadMacro?: (name: string) => Promise<MacroSource | null>;
  clock?: () => Date;
  seed?: number;
  /** GetOptionFile の "マクロ" に返すパス。 */
  macroFile?: string;
};

export class Session {
  readonly host: Host;
  readonly builtins: Map<string, Builtin>;
  readonly fs: FileSystem | null;
  readonly dos = new DosPath();
  readonly files: FileTable | null;
  readonly doc: TextDocument;
  readonly commons = new Map<string, Slot>();
  readonly loadMacro: (name: string) => Promise<MacroSource | null>;
  readonly clock: () => Date;
  readonly macroFile: string;
  guidance = "";
  commandGuidance = "";
  title = "";
  private rngState: number;

  constructor(o: SessionOptions) {
    this.host = o.host;
    this.builtins = o.builtins;
    this.fs = o.fs ?? null;
    this.files = o.fs ? new FileTable(o.fs, this.dos) : null;
    this.doc = new TextDocument(o.host.cols);
    this.loadMacro = o.loadMacro ?? (async () => null);
    this.clock = o.clock ?? (() => new Date());
    this.macroFile = o.macroFile ?? "A:\\JXW.MAC";
    this.rngState = (o.seed ?? Date.now()) >>> 0;
  }

  /** 0 以上 1 未満の擬似乱数 (mulberry32)。 */
  random(): number {
    let t = (this.rngState = (this.rngState + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  randomize(seed: number): void {
    const f = new Float64Array([seed]);
    const u = new Uint32Array(f.buffer);
    this.rngState = (u[0] ^ u[1] ^ 0x9e3779b9) >>> 0;
  }

  view(): ScreenView {
    const doc = this.doc;
    const lines = doc.view(this.host.docRows);
    return {
      cols: this.host.cols,
      lines,
      cursor: { row: doc.row - doc.top, col: doc.col },
      title: this.title,
      guidance: this.guidance,
      commandGuidance: this.commandGuidance,
    };
  }

  /** 画面を描き直す。 */
  refresh(): void {
    this.host.render(this.view());
    this.doc.dirty = false;
  }
}
