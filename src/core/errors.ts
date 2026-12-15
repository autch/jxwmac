// 実行時エラーの番号とメッセージ。
// 番号はマクロが ErrorCode() で判定するので PlayRite に合わせる。文面はこの処理系のもの。

export const ERROR_MESSAGES: Record<number, string> = {
  1: "メモリ不足",
  3: "式や入れ子が深すぎて処理できない",
  4: "このマクロは実行できない",
  9: "文字列が長すぎる",
  100: "文法の誤り",
  101: "使えない名前",
  102: "EXIT・CONTINUE を置けない場所にある",
  103: "文字列の終わりの引用符がない",
  104: "定義されていない関数",
  105: "同じ名前が二度定義されている",
  106: "この名前は利用者定義には使えない",
  107: "いまの状態では実行できない",
  200: "Ctrl+C で中断",
  201: "ESC で取り消し",
  210: "ここには代入できない",
  211: "引数の個数が合わない",
  212: "値の型が合わない",
  213: "引数名が正しくない",
  214: "引数の値が範囲外か正しくない",
  215: "書式の指定が正しくない",
  216: "その添字の要素はない",
  217: "その要素は削除できない",
  218: "配列の次元が深すぎる",
  219: "配列の要素が多すぎる",
  220: "行列の計算ができない",
  230: "計算できない値になった",
  231: "ゼロで割った",
  232: "数値が大きすぎる",
  300: "同時に開けるファイルの数を超えた",
  301: "そのファイル番号は使用中",
  302: "そのファイル番号のファイルは開いていない",
  303: "ファイルを読めない",
  304: "ファイルに書けない",
  305: "ファイルを削除できない",
  306: "ファイルがない",
  307: "ディレクトリがない",
  308: "ドライブの指定が正しくない",
  309: "書き込みが禁止されたドライブ",
  310: "ドライブが使えない",
  311: "ディスクの空きが足りない",
  314: "ファイルを作れない",
  400: "ダイアログは一度に一つしか作れない",
  401: "ダイアログの部品が多すぎる",
  402: "メニューの項目が多すぎる",
  404: "部品またはメニュー項目がない",
  980: "処理系の内部エラー",
  1001: "見つからない",
  // 2100 番台は文書の操作のエラー (np21nt で観察。一太郎のヘルプにはない)
  2001: "文書のない位置には上書きできない", // 上書きモードの Insert (実機: PROBE10 L05。本来の文言は不明)
  2100: "文書のない位置では範囲を指定できない",
  2101: "範囲が指定されていない",
  2102: "範囲の指定を解除した", // RangeEnd の確定モード 0 のあとの GetString (np21nt。本来の文言は不明)
};

/** ErrorBreakMode の 3 つのモードのどれで扱うか。 */
export type ErrorClass =
  | "fatal" // 演算・文法・添字のエラー: 常に中止
  | "builtin" // 組込関数のエラー: モード n
  | "cancel" // ESC による取消し: モード m
  | "search"; // 検索の失敗: モード i

export class PRError extends Error {
  readonly code: number;
  readonly detail?: string;
  line?: number;
  macro?: string;

  constructor(code: number, detail?: string) {
    super(ERROR_MESSAGES[code] ?? `エラー ${code}`);
    this.code = code;
    this.detail = detail;
  }

  get errorClass(): ErrorClass {
    if (this.code === 201) return "cancel";
    if (this.code === 1001) return "search";
    // 107 (いまのモードでは実行できない) は組込関数が返すと ErrorBreakMode で止められる (np21nt: RangeEnd)
    if (this.code === 107) return "builtin";
    if (this.code < 210 || (this.code >= 216 && this.code <= 232)) return "fatal";
    return "builtin";
  }

  describe(): string {
    const where = this.line !== undefined ? `${this.macro ? this.macro + " " : ""}${this.line}行: ` : "";
    return `${where}${this.message}${this.detail ? ` (${this.detail})` : ""}`;
  }
}

/** STOP 文・END 文・Quit などによる終了。 */
export class StopSignal {
  readonly reason: "stop" | "end";
  constructor(reason: "stop" | "end") {
    this.reason = reason;
  }
}
