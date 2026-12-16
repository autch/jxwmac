// 中核とホスト (TUI / ブラウザ) の境界。
// 中核は UI を持たず、画面の状態 (ScreenView) を渡して描画を依頼し、
// モーダルな操作 (メッセージ・ダイアログ・メニュー・キー入力) は Promise で待つ。

import type { Value } from "./values.ts";

/** 画面の 1 セル。wide の文字は次のセルを cont=true にする。 */
export type Cell = {
  ch: string;
  wide: boolean;
  cont?: boolean;
  color?: number; // 1:黒白 2:青 3:赤 4:紫 5:緑 6:水色 7:黄
  reverse?: boolean;
  underline?: boolean;
  bold?: boolean;
  keisen?: boolean; // 罫線で描いたセル
  kb?: number; // 罫線の向き (上 1・下 2・左 4・右 8)
  fill?: boolean; // 行末より右へ移って書いたときに埋めた空白 (文書の中身ではない)
};

export type ScreenView = {
  cols: number;
  /** 文書領域の行 (表示する分だけ)。 */
  lines: Cell[][];
  cursor: { row: number; col: number } | null; // 文書領域内の 0 始まり座標
  title: string;
  guidance: string;
  commandGuidance: string;
  /**
   * 斜線。Host.drawsDiagonals のときだけ渡し、lines には点字で入れない。
   * 座標は文書領域の左上を 0 とする半角桁・行の単位で、小数をとる (桁 c の中央は c + 0.5)。
   */
  diagonals?: { x1: number; y1: number; x2: number; y2: number; color: number }[];
};

export type KeyEvent = {
  /** キー表記。文字キーはその文字、機能キーは "{ESC}" "{ENTER}" "{UP}" など。 */
  key: string;
  /** 文字コード (SJIS)。機能キーは 0。 */
  code: number;
  kind: 0 | 1 | 2; // 0:文字キー 1:機能キー 2:テンキー
  shift: boolean;
  ctrl: boolean;
};

// ---- ダイアログ ----
export type Choice = { label: string; accel: string };

export type Control =
  | { type: "static"; name: string; x: number; y: number; text: string }
  | { type: "line"; name: string; x1: number; y1: number; x2: number; y2: number }
  | { type: "text"; name: string; x: number; y: number; width: number; maxLen: number; value: string; title?: Title }
  | { type: "number"; name: string; x: number; y: number; width: number; min: number; max: number; value: number; title?: Title }
  | { type: "float"; name: string; x: number; y: number; value: number; title?: Title }
  | { type: "radio"; name: string; x: number; y: number; items: Choice[]; vertical: boolean; value: number; title?: Title }
  | { type: "check"; name: string; x: number; y: number; label: string; value: number; title?: Title }
  | { type: "list"; name: string; x: number; y: number; width: number; height: number; items: { key: Value; label: string }[]; value: number; link?: string; title?: Title }
  | { type: "button"; name: string; x: number; y: number; label: string; accel: string; number: number };

export type Title = { x: number; y: number; text: string };

/** 位置は文字単位。x=1 が画面左端、y=1 が画面下から 2 行目 (ダイアログの下端)。w,h は内側の大きさ。 */
export type DialogSpec = {
  x: number;
  y: number;
  w: number;
  h: number;
  controls: Control[];
  disabled: Set<string>;
};

/** 確定時: コントロール名 -> 値 (押したボタンはボタン番号、ほかのボタンは 0)。取消し時: null。 */
export type DialogResult = Map<string, Value>;

export type MenuSpec = {
  x: number;
  y: number;
  w: number | null;
  h: number | null;
  type: 1 | 2; // 1:縦並び 2:マトリックス
  title?: string;
  items: { label: string; accel: string; number: number; disabled: boolean }[];
};

export interface Host {
  readonly cols: number;
  readonly rows: number;
  /** 文書領域の行数。 */
  readonly docRows: number;
  /** 斜線を自分で線として描くか。false なら斜線は文書の空白のセルに点字で入る。 */
  readonly drawsDiagonals?: boolean;

  render(view: ScreenView): void;
  /** Message。timeoutMs が null ならキー入力を待つ。 */
  message(text: string, timeoutMs: number | null): Promise<void>;
  showDialog(spec: DialogSpec): Promise<DialogResult | null>;
  showMenu(spec: MenuSpec): Promise<number | null>;
  /** wait=false なら入力が無いとき null。 */
  getKey(wait: boolean): Promise<KeyEvent | null>;
  keyAvailable(): boolean;
  flushKeys(): void;
  beep(seconds: number, freq: number): Promise<void>;
  sleep(ms: number): Promise<void>;
  /** 長いループの途中で入出力を処理させる。 */
  yield(): Promise<void>;
  /** 文書上でカーソルを動かす操作 (MoveCursor? など)。確定で true、ESC で false。 */
  moveCursor(view: () => ScreenView, onKey: (k: KeyEvent) => void): Promise<boolean>;
}
