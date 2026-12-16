// 一太郎の環境設定を読み書きする組込関数。
// ここには一太郎本体が無いので、読み出しは固定値を返し、設定は何もしない。

import { PRArray } from "../values.ts";
import { PRError } from "../errors.ts";
import { def, defNoop, int, type Registry } from "./util.ts";

export function registerEnv(reg: Registry): void {
  def(reg, "GetOptionFile", (ip) =>
    PRArray.fromRecord({
      短文: "",
      マクロ: ip.session.macroFile,
      アイコンボックス: "",
      アイコンパターン: "",
      ページスタイル: "",
      段落書式: "",
      ＶＡＦ: "",
      計算: "",
      拡張メニュー: "",
      アンドゥサイズ: 0,
    }),
  );
  const display = () =>
    PRArray.fromRecord({
      画面モード: 1,
      編集画面タイプ: 1,
      ゲージタイプ: 1,
      行属性: 0,
      桁ゲージ: 0,
      桁ゲージカーソル: 0,
      ページ区切り: 0,
      注釈行: 0,
      目次行絞込: 0,
      改行マーク: 0,
      サイドノート表示: 1,
      サイドノート形式: 1,
      行送り: 1,
      情報表示: 0,
      マージンライン: 0,
      倍率: 1,
    });
  def(reg, "GetOptionDisplay", display);
  def(reg, "GetScreenItem", display);
  def(reg, "GetOptionSystem", () =>
    PRArray.fromRecord({
      範囲の始点: 1,
      実行位置: 1,
      表示単位: 1,
      入力時のスクロール: 1,
      カーソル移動: 1,
      行端カーソル停止: 0,
      タブ種類: 1,
      アンドゥ: 1,
      メニュータイプ: 1,
      アイコンボックス: 0,
      アイコンボックスタイプ: 1,
      ボタンバー: 0,
      項目の頭文字: 1,
      背景色: 1,
      行間ライン: 0,
      マウスタイプ: 1,
    }),
  );
  // np21nt の一太郎 Ver.5 で 72 / 30 / 34 / 22。添字は半角カナ。
  // 一行文字数は半角の桁数 (半角 80 字を書くと 2 行目の 9 桁目に来る)。段組は段間 2 桁とした値
  def(reg, "GetPageLineLength", (ip) => {
    const w = ip.session.doc.lineWidth;
    return PRArray.fromRecord({
      ｽﾀｲﾙ名: "",
      一行文字数: w,
      一ﾍﾟｰｼﾞ行数: 30,
      二段組文字数: Math.floor((w - 2 * 2) / 2),
      三段組文字数: Math.floor((w - 2 * 3) / 3),
    });
  });
  def(reg, "GetWindowSize", (ip) => PRArray.fromRecord({ wx: 0, wy: 0, width: ip.host.cols, height: ip.host.docRows }));
  def(reg, "GetJWEnvironment", () => PRArray.fromRecord({ ScreenMode: 1, Capital: 1, Color: 4, Blink: 0, ScrollBar: 1 }));
  def(reg, "CRTTextWidth", (ip) => ip.host.cols);
  def(reg, "CRTTextHeight", (ip) => ip.host.rows);
  def(reg, "GetInsertMode", (ip) => (ip.session.doc.insertMode ? 1 : 2));

  // 登録マクロの一覧。システムマクロ (種別 1) の代わりに、テキストに書き出したマクロ (*.TXT) の一覧を返す
  // (core/macrolist.ts)。文書マクロ (2) と標準機能 (10) はない
  def(reg, "CountMacros", (ip, a) => (int(a, 0, 1) === 1 ? ip.session.macroList().length : 0));
  def(reg, "GetMacroTag", (ip, a) => {
    const list = int(a, 0, 1) === 1 ? ip.session.macroList() : [];
    const m = list[int(a, 1, 1) - 1];
    if (!m) throw new PRError(214, "登録されていないマクロの位置");
    return PRArray.fromRecord({ マクロ名: m.name, 見出し: m.caption });
  });
  defNoop(reg, [
    "DisplayMode",
    "OptionDisplay",
    "ｵﾌﾟｼｮﾝ画面",
    "OptionSystem",
    "ｵﾌﾟｼｮﾝｼｽﾃﾑ",
    "ScreenItem",
    "画面表示",
    "ScreenMode",
    "画面ﾓｰﾄﾞ",
    "ViewReturnMark",
    "改行ﾏｰｸ表示",
    "WindowSize",
    "JWEnvironment",
    "ChangeDocumentName",
    "文書名変更",
  ]);
  def(reg, ["RedisplayScreen", "再表示"], (ip) => {
    ip.session.refresh();
    return null;
  });
}
