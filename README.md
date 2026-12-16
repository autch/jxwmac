# jxwmac

一太郎 Ver.5 (DOS 版、1993) のマクロ言語 PlayRite を、いまの環境で動かす処理系。
TypeScript で書いており、いまは端末 (TUI) で動く。一太郎そのもの (文書の編集モデル) は再現せず、
ダイアログ・ファイル・文字画面だけで動くマクロ (JELIZA・しりとり・辞書・ゲームなど) を対象にする。

対象の範囲は [docs/research/scope.md](docs/research/scope.md)、調査の結果は [docs/research/README.md](docs/research/README.md)、
仕様が決まらず推測で決めた動作は [docs/semantics.md](docs/semantics.md) にまとめている。

## 必要なもの

- Node.js 22.18 以降 (TypeScript をそのまま実行する)
- 80×25 以上の端末

## 使い方

```sh
npm install
node src/cli.ts --data <データのディレクトリ> JSDOC/JELIZA.TXT
node src/cli.ts --macros JSDOC 簡易辞書      # MACNAME.LST の登録マクロ名でも指定できる
node src/cli.ts --macros JSDOC --list
```

マクロから見えるファイルは DOS のドライブ `A:` になる。`A:` は 2 層で、
読み込みは `--work` → `--data` の順に探し、書き込みは常に `--work` (省略時は `$XDG_DATA_HOME/jxwmac/A`) に行う。
マクロが読むデータファイル (`JELIZA.DAT` `SIRITORI.DAT` `SMPDIC.DIC` など) は一太郎の製品に含まれるもので、
このリポジトリには入っていない。手元にある場合は、そのディレクトリを `--data` (または環境変数 `JXWMAC_DATA`) で指定する。

| キー | 動作 |
|---|---|
| Enter | ダイアログを確定 / フォーカスのあるボタンを押す |
| ESC | 取り消す |
| Tab / Shift+Tab、↑↓ | ダイアログ内のフォーカス移動 (リストでは選択の移動) |
| 頭文字 (`Y` `N` など) | ボタン・ラジオボタン・メニュー項目を選ぶ |
| Ctrl+C | マクロを中断する |

端末が ○ □ │ などの「幅が曖昧な文字」を 2 桁で描く設定なら `--ambiguous-wide` を付ける。

待ち時間を使わずに画面を動かすマクロ (BUGS・LOGO など) は、実行速度がそのまま動きの速さになる。
そのため 1 秒あたりに実行する文の数を `--speed` で抑えている (既定 2000)。速すぎる・遅すぎるときはこれを変える。

## ブラウザ版 (試作)

```sh
npm run web -- --macros JSDOC --data <データのディレクトリ>   # 開発用サーバ http://127.0.0.1:8080/
npm run web:build                                             # dist/web/ に静的なファイルを書き出す
```

ページの「フォルダを読み込む」「ファイルを読み込む」(またはドロップ) で、マクロ (.TXT・MACNAME.LST) と
データのファイルをドライブ `A:` に置いてから、マクロを選んで実行する。開発用サーバから開いたときは、
`--macros`・`--data` のファイルを最初から読み込む (サーバは 127.0.0.1 だけで待つ)。
`A:` の中身 (読み込んだファイルとマクロが書いたファイル) はブラウザの IndexedDB に残り、次に開いたときに戻る。
開発用サーバのファイルは、マクロが書き換えたものを上書きしない (CLI の `--work` が `--data` より先に見えるのと同じ)。
消すときは「A: を空にする」を 2 度押す。
画面の下の「A: のファイル」から、ファイルを 1 つずつ、または ZIP にまとめて (すべて / マクロが書いたものだけ) 保存できる。
中身は A: のバイト列のまま (テキストは SJIS のまま) で、ZIP の中のファイル名は UTF-8 で書く。中断は「中断」ボタンか Ctrl+C。
日本語は IME で入力できる (変換中の文字はカーソルの位置に出て、確定した文字が 1 文字ずつマクロに渡る)。

## 開発

```sh
npm test            # node:test
npm run typecheck   # tsc --noEmit (core・screen は Node の型なしでも検査する)
```

| ディレクトリ | 中身 |
|---|---|
| `src/core/` | 字句解析・構文解析・インタプリタ・組込関数・文字画面 (UI に依存しない) |
| `src/screen/` | 80×25 の文字画面のホストの共通部分 (セルバッファ、ダイアログ、メニュー、キー待ち)。端末にもブラウザにも依存しない |
| `src/tui/` | 端末のホスト (raw モード、ANSI の差分描画、エスケープシーケンスの解析) |
| `src/web/` | ブラウザのホスト (Canvas への描画、キーボード、Web Audio) とページ。`web/index.html`・`tools/web.ts` と組で使う |
| `src/node/` | Node 用のファイルシステムとマクロの読み込み |
| `test/` | テスト。`JSDOC/` のマクロを実際に動かすものもある (データはテスト用に作ったもの) |
| `tools/` | 調査用のスクリプト。`extract_tables.py` は手元の一太郎 5 から関数表などを抽出する |
