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
  /** マクロ名 (ソースの先頭に書かれたもの) かファイル名から、マクロを読み込む。 */
  loadMacro?: (name: string) => Promise<MacroSource | null>;
  clock?: () => Date;
  seed?: number;
  /** システムマクロの一覧 (CountMacros・GetMacroTag) の代わりにする、マクロ (*.TXT) の一覧。 */
  macroList?: () => { name: string; caption: string }[];
  /** GetOptionFile の "マクロ" に返すパス。 */
  macroFile?: string;
  /** 文書の一行文字数 (全角の字数)。既定は 36。 */
  lineChars?: number;
  /**
   * 1 秒あたりに実行する文の数の上限。待ち時間を使わずに画面を動かすマクロ (BUGS・LOGO) の速度を、
   * 当時の機械に近づけるために使う。0 なら制限しない。
   */
  speed?: number;
  /** 速度の制限に使う時計 (ミリ秒)。テスト用。 */
  now?: () => number;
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
  readonly macroList: () => { name: string; caption: string }[];
  readonly clock: () => Date;
  readonly macroFile: string;
  guidance = "";
  commandGuidance = "";
  title = "";
  private rngState: number;
  readonly speed: number;
  readonly yieldEvery: number;
  private paceStart = 0;
  private paceSteps = 0;
  private readonly now: () => number;

  constructor(o: SessionOptions) {
    this.host = o.host;
    this.builtins = o.builtins;
    this.fs = o.fs ?? null;
    this.files = o.fs ? new FileTable(o.fs, this.dos) : null;
    this.doc = new TextDocument(o.host.cols, (o.lineChars ?? 36) * 2);
    this.loadMacro = o.loadMacro ?? (async () => null);
    this.macroList = o.macroList ?? (() => []);
    this.clock = o.clock ?? (() => new Date());
    this.macroFile = o.macroFile ?? "A:\\JXW.MAC";
    this.rngState = (o.seed ?? Date.now()) >>> 0;
    this.speed = o.speed ?? 0;
    this.now = o.now ?? (() => performance.now());
    // 速度を抑えるときは、1/60 秒ぶんの文ごとに描画と待ちを入れる
    this.yieldEvery = this.speed > 0 ? Math.max(1, Math.min(500, Math.round(this.speed / 60))) : 500;
  }

  /**
   * steps 個の文を実行したあとに呼ぶ。速度の上限を越えていれば待ち、そうでなければ入出力の処理だけ行う。
   * ダイアログやキー入力の待ちで遅れた分は取り戻さない (遅れが 0.1 秒を越えたら基準を置き直す)。
   */
  async pace(steps: number): Promise<void> {
    if (this.speed <= 0) {
      await this.host.yield();
      return;
    }
    const now = this.now();
    if (this.paceSteps === 0) this.paceStart = now;
    this.paceSteps += steps;
    const due = this.paceStart + (this.paceSteps / this.speed) * 1000;
    if (due > now) {
      await this.host.sleep(due - now);
    } else {
      if (now - due > 100) this.paceSteps = 0;
      await this.host.yield();
    }
  }

  /** 0 以上 1 未満の擬似乱数 (mulberry32)。一太郎の Rand と同じく 1/32768 刻みにする。 */
  random(): number {
    return Math.floor(this.random32() * 32768) / 32768;
  }

  private random32(): number {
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
    const vector = this.host.drawsDiagonals === true;
    const lines = doc.view(this.host.docRows, !vector);
    const v: ScreenView = {
      cols: this.host.cols,
      lines,
      cursor: { row: doc.row - doc.top, col: doc.col },
      title: this.title,
      guidance: this.guidance,
      commandGuidance: this.commandGuidance,
    };
    // view() で表示位置 (top) が決まってから取る
    if (vector) v.diagonals = doc.viewDiagonals();
    return v;
  }

  /** 画面を描き直す。 */
  refresh(): void {
    this.host.render(this.view());
    this.doc.dirty = false;
  }
}
