# 一太郎 Ver.5 (DOS) マクロ言語 PlayRite 調査メモ

調査日: 2026-12-14 / 対象: `JSDOC/`（マクロ 73 本 + サンプル文書 7 本）、`TARO5/`（インストールディレクトリ）
`JSDOC/` と `TARO5/` は読み取り専用の参照物として扱い、変更していない。

## 0. 生成物

| ファイル | 内容 | 生成元 |
|---|---|---|
| `keywords.tsv` | 予約語 40 + 組込命令・関数 1037 コード（英名・半角カナ和名・内部コード） | `JXW.JEX` 内のキーワード表 (`tools/extract_tables.py`) |
| `funchelp.tsv` | 関数ヘルプ 977 件（31 分類・英名・和名・書式・引数・省略時値・返値） | `JXW_FHL.TBL` (同上) |
| `errors.tsv` | 実行時エラー 66 種（エラー番号 + メッセージ） | `JXW.JEX` (同上) |
| `scope.md` | 対象を絞った実装範囲（24 本・約 150 命令）と実行モデルの要件 | 本調査 |
| `usage.tsv` | JSDOC 73 本で使われている命令・関数の出現数／使用ファイル数 | `tools/analyze_corpus.py` |

再生成: `python3 tools/extract_tables.py TARO5 docs/research` と
`python3 tools/analyze_corpus.py JSDOC docs/research/keywords.tsv docs/research/funchelp.tsv > docs/research/usage.tsv`

## 0.5 PlayRite の位置づけ（Web 調査）

- PlayRite は一太郎 Ver.5（DOS 版は 1993 年 4 月、Win 版は 1993 年 12 月）から載ったマクロ言語で、三四郎と花子 Ver.3 にも共通している。一太郎 6/7 も PlayRite。
- 一太郎 8（1997）からは **SuperPlayRite** に変わり、非互換。旧マクロは「マクロコンバート」で変換して使う。
  SuperPlayRite の資料（ジャストシステムの FAQ など）は、`%`=ローカル（主部・サブルーチン・関数の中だけ）、`$`=グローバル、関数名への代入で戻り値を返す、と説明しており、本調査の推定と一致する。
- 一次資料は書籍のみ。いずれも手元には無い。
  - 『一太郎Ver.5マクロ・リファレンス』（ジャストシステム, 1993）: ヘルプ中の「マクロリファレンス参照」が指している本
  - 『マクロ公式ガイドブック 一太郎ver.5・三四郎・花子ver.3』（ISBN 9784883090617）
  - 『入門プレイライト』シリーズ（PlayRiteBooks）
  - 『一太郎Ver.5全機能Bible』（技術評論社）
- 既存の実装: `autch/prr` と `autch/playrite.js`（ユーザーが以前書いたもの）。比較は「8. 既存実装との比較」を参照。
- 文書形式の手がかり: Vector にある JSTXT（v4/5/6 文書からテキストを取り出す）、Taro.Viewer（JAW のビューア）。.MAC と .JAW の形式資料は見つからなかった。
- URL 一覧は末尾の「参考 URL」にまとめた。

## 1. 資産の構成

### JSDOC/
- `*.TXT` 73 本: マクロソース。`MACNAME.LST` が「ファイル名 / 登録マクロ名 / 見出し」の一覧。
  これらは `TARO5/MACRO/JXW_SMP.MAC`（サンプルマクロ集）に登録されているものと同じソースで、2004 年に書き出されたものと見られる。
- `*.JAW` 7 本: サンプル文書（マクロからは使われない）。

### TARO5/ の主なファイル（先頭 0x40 付近に SJIS の説明文あり）
| ファイル | 説明文 | 処理系での用途 |
|---|---|---|
| `JXW.JEX` | 一太郎ﾌﾟﾛｸﾞﾗﾑ | 独自形式 "JSD" の実行ファイル（中に MZ/LE が埋め込まれている）。**キーワード表とエラー表はここから取り出した** |
| `JXW_FHL.TBL` | 一太郎関数ﾍﾙﾌﾟﾃｰﾌﾞﾙ(ﾏｸﾛ関数) | 平文。全関数の書式と仕様の一次資料 |
| `JXW_HLP.TBL` | 一太郎ﾍﾙﾌﾟﾃｰﾌﾞﾙ | 641 項目。本文は項目ごとのハフマン符号で圧縮されている。`tools/extract_help.py` で展開できる（形式はスクリプトの冒頭に記した）。中身は一太郎の操作説明が主で、マクロ言語の規則はほとんど書かれていない（7 節） |
| `JXW_ARG.TBL` | 一太郎ﾏｸﾛ引数ﾃｰﾌﾞﾙ | 851 エントリ。名前付き引数（`.ｽﾀｲﾙ名` 等）と引数の型を定義していると見られる（未解析） |
| `JXW_DLG.TBL` / `JXW_PMN.TBL` / `JXW_EMN.TBL` | ﾊﾟﾈﾙ / ﾌﾟﾙﾀﾞｳﾝﾒﾆｭｰ / ESCﾒﾆｭｰ ﾃｰﾌﾞﾙ | `Xxx?` 系命令が出す標準ダイアログの定義 |
| `JXW_KEY.TBL` | 一太郎ｷｰﾃｰﾌﾞﾙ | キー割付 |
| `JXW_STK.MAC` / `MACRO/JXW_SMP.MAC` | 一太郎ﾏｸﾛｼｽﾃﾑﾌｧｲﾙ | 登録マクロ集。512 バイトのブロックをチェーン表でつなぐ構造。0x600 から 64 バイトの目録（マクロ名 32 + 見出し 24 + 属性）が並び、ソースは平文 SJIS（末尾 ^Z） |
| `JXW.ENV` | 一太郎ｼｽﾃﾑﾌｧｲﾙ | 環境設定。`GetOption*` / `GetJWEnvironment` の初期値の参照元 |
| `JXW_STK.PFS/PGS/TAN/UMN/VEN/CAL` | 段落書式・ページスタイル・短文・メニュー・VAF・計算書式の登録ファイル | 対応する Get 系関数のデータ |

起動に必要な `A:\JUST5`（共通モジュール）と ATOK8 はこのディレクトリに含まれていない（`AUTOEXEC.SMP` / `CONFIG.SMP` で参照されている）。
そのため、オリジナルをエミュレータで動かして挙動を比較するには、別途それらを用意する必要がある。

### TARO5/MACRO/（マクロが参照するデータ）
- 文書テンプレート `.JAW` / `.JTW`: `MEISI.JAW` `FAXFORM.JAW` `MITUMORI.JAW` `MAP.JAW` `HAGAKI.JTW` など。**本文は平文ではない**（圧縮か符号化）。
- テキストデータ: `HYAKUNIN.DAT` `SIRITORI.DAT` `JELIZA.DAT` `CSVLOAD.DAT` `MEIBO.TXT` `JUSHO.LST` `SMPDIC.DIC` `*.MUS`
- `WALLUTIL.EXE`: `WALLPAPR.TXT` から外部起動される DOS プログラム。

## 2. 文字コード・ソース形式の要件

- **エンコーディング**: Shift_JIS（CP932 相当）、改行は CRLF、ファイル末尾に `^Z`(0x1A)。
- **PC-98 固有コード**: CP932 では解釈できない `0x8643`〜`0x86E5` が 12 ファイルで使われている（約 1 万箇所。ほとんどが `0x86A2` と `0x86A4`）。
  - `0x86A2`〜`0x86ED`（12 区）は **NEC の全角罫線**で、Unicode の U+2500〜U+254B と同じ順に並んでいる。
    したがって `0x86A2+n → U+2500+n` で変換できる。この式で求めた `86AE=┌ 86B2=┐ 86B6=└ 86BA=┘` は、ソースの文脈から推定した値と一致する。
  - `0x8643`〜`0x868F`（11 区）は**半角幅の罫線**で、MKTABLE2 で使われている（`8643` `8644` `8647`）。
    U+2500 系に半角 1 桁として対応付けると推定しているが、未確認（DOSBox-X issue #425、秀丸の neckeisen 資料を参照）。
  - 半角罫線は 1 桁を占めるので、`LenC`（桁数）の計算に影響する。
- **全角・半角の表記揺れ**: 原典のソースには次のような表記が含まれる。字句解析では文字列リテラルの外側を NFKC 相当で正規化する必要がある。
  - 全角カナの命令名 `範囲モード`（表は半角カナ `範囲ﾓｰﾄﾞ`）、`.画面モード=`（名前付き引数）
  - 全角記号 `＝` `＆` `！！`、全角の開き引用符 `”新住所  "`
  - 全角スペースによる字下げ (`　　case else`)、`exit　do`
- 命令名の大文字・小文字は区別しない（`createstaticstring` も `CreateStaticString` も使われている）。

## 3. 言語仕様（ソースと表から判明した範囲）

### 3.1 字句
- コメント: `!!` から行末まで。`REM` は行頭にも、文の後ろ（`%i = 1  rem ...`）にも置ける。
- 行の継続: 行末に `\\`（31 ファイル、1389 箇所。配列リテラルや長い引数並びで使われる）。
- 文字列: `"..."`。`'...'` も使われている（`TT.TXT`）。
- 数値: 10 進数・小数・16 進数 `&H1A`。
- 識別子には漢字・かな・半角カナが使える（`%目`、`sub ダイス表示(...)`、`$解説(...)`）。
- 予約語 40 個: `AND CALL CASE CONTINUE DIV DO ELSE ELSEIF END EXIT FALSE FOR FOREACH FUNCTION IF IN IS LET LIKE LOOP MAT MOD NEXT NIL NOT OFF ON OR PRIVATE REM SELECT STEP STOP SUB TEXT THEN TO TRUE UNTIL WHILE`
  （`GOTO`/`GOSUB`/`WEND`/`XOR` は無い。`ON`/`OFF` は TRUE/FALSE と同様の定数として使われている）

### 3.2 変数とスコープ
- `$名前` はグローバル変数、`%名前` はローカル変数。エラー表に「グローバル変数が多すぎます」「ローカル変数が多すぎます」がある。
  トップレベルの `%` は、メインルーチンのローカル変数として扱われると見られる。
- 宣言は不要で、初めて代入した時点で生成される。代入前の値は `NIL`（`IsBlank` で判定）。
- `% daymax` のように記号と名前の間に空白がある箇所があり、これが許容されていた可能性がある（要確認）。
- `Common $x` は、`RunSystemMacro` 等で呼び出したマクロとグローバル変数を共有する。
- `PRIVATE` は予約語にあるが、コーパスでは使われていない。

### 3.3 データ型
`funchelp.tsv` の返値の記述から、次の型がある: **数値型・文字列型・論理値型（TRUE/FALSE）・配列型・NIL**。
ほかに参照引数（`IsReference`）と、ダイアログ／メニュー変数がある。
- 数値と文字列は暗黙に変換される（`ThisMinute() & ThisSecond()` で作った数字文字列に `MOD` をかけている）。
- 配列は**連想配列**（添字に数値も文字列も使える）。多次元添字 `a(i,j)` が使え、要素に配列を入れ子にできる。
  - リテラル: `{1,2,3}`、`{{"和暦","W/ﾜ"},{"西暦","S/ｾ"}}`、空要素あり `{,,,,}`（要素は NIL）
  - 文字列の添字: `%r("始点行")`、`$解説("マクロ紹介") = {...}` のあと `$解説(%name, %i)` で参照
  - 配列関数: `Size MaxSize Exist Remove ArrayIndex FindElement Nul Zer Con Idn Trn Inv Det`（行列演算は `MAT` 文と組み合わせる）
- 組込関数の多くは配列を返す（`GetRange` → `"始点ページ"`…、`DeleteAfterShowDialog` → コントロール名をキーにした値、`BreakDownPath` → `"drive"`,`"directory"`…）。

### 3.4 演算子
`+ - * / ^`、`MOD`、`DIV`、`&`（文字列連結）、比較 `= <> >< < > <= >= =< =>`、論理 `AND OR NOT`、`LIKE`、`IN`。
`=` は代入と比較の両方に使われる（文脈で判別）。`LET` もある。

### 3.5 制御構文
- `IF 条件 [THEN] … ELSEIF 条件 [THEN] … ELSE … END IF`
  ブロック形式のみで、1 行 IF は見つからない。**`THEN` は省略できる**。
  THEN の無い IF が 417 箇所、ELSEIF が 32 箇所あり、`JELIZA.TXT` は THEN を一度も使っていない。
  省略形では条件式の終わりが改行で決まるので、`\\` で継続した条件式にも対応する必要がある（`ILLUSION.TXT`）。
- `FOR %i = a TO b [STEP s] … NEXT [%i]`
- `FOREACH %x IN 配列 … NEXT`
- `DO [WHILE 条件 | UNTIL 条件] … LOOP [WHILE 条件 | UNTIL 条件]`
- `SELECT CASE 式 / CASE 1 / CASE 0,2 / CASE IS >= 24 / CASE ELSE / END SELECT`
- `EXIT DO | FOR | FOREACH | SUB | FUNCTION`、`CONTINUE DO`（ループの先頭へ戻る）
- `STOP`（マクロを中止）、`END`（メインの終わり）

### 3.6 サブルーチンと関数
- `SUB 名前(%a, %b) … END SUB` / `FUNCTION 名前(%a) … END FUNCTION`。括弧なしの `SUB SkipPrint %ic, %im` も使われている。
- 戻り値は関数名への代入で返す（`正数乱数 = (%数 MOD %最大値) + 1`）。
- 呼び出し方は 4 通りある: `call 名前(引数)`、`名前(引数)`、`名前 引数, 引数`、`名前`（引数なし）。
  組込関数も括弧なしで呼べる（`rand*100`、`$a=GetJWEnvironment`）。
- **引数は変数を渡すと参照渡しになる**（`filecheck(%ErrFlag)` は呼び出された側で `%ErrFlag` を書き換え、呼び出し元がその値を使う）。
  `IsReference` の説明もこの解釈と一致する。
- 可変長引数は `Arg(n)` と `MaxArg()` で受け取る。
- 定義の位置: SUB/FUNCTION はメインの後に書かれることが多いが、前方参照できる必要がある。
- 未定義の関数（`Messsage` などの綴り間違い）が、実行されないエラー処理の経路に残っている。
  したがって、名前は**実行時に解決**すること（読み込み時にエラーにしない）。

### 3.7 組込命令の呼び出し規約
- **名前付き引数**: `ScreenItem .画面ﾓｰﾄﾞ=1, .編集画面ﾀｲﾌﾟ=1` のように書く（9 ファイル、55 箇所）。名前は `JXW_ARG.TBL` にあると見られる。
- **`?` 付き命令**（`LoadDocument?` `SaveDocument?` `Range?` `MoveCursor?` など）: 標準ダイアログや対話操作をユーザーに行わせる版。
  値を返すことがある（`%file = LoadDocument?("",$dat_file)`）。
- 編集コマンドの大半には半角カナの和名の別名がある（例: `RangeMode` = `範囲ﾓｰﾄﾞ`、`Insert` = `挿入`）。
  表全体で 635 コードに和名があり、コーパスでは 81 コードが和名で呼ばれている。

### 3.8 エラー処理
- `ErrorBreakMode n,m,i` で、組込関数のエラー／ESC での取消し／検索失敗のそれぞれについて、マクロを中止するかどうかを決める（初期値はすべて 1 = 中止）。
  サンプルの 65 本が冒頭で `ErrorBreakMode 0,0,0` を実行している。
- 直前の操作の結果は `ErrorCode`（関数。括弧なしで参照）で調べる。値は `errors.tsv` のエラー番号（例: 201 = ESC キーで中断、306 = ファイルが見つかりません、1001 = 検索に失敗）。
- ファイル操作の失敗や EOF は `Missing(ファイル番号)` で調べる。
- 構文エラー（100 番台）は読み込み時に、演算エラー・添字未定義（200 番台）はモードに関係なく中止する（ErrorBreakMode の説明による）。
- そのほかのモード設定: `KeyBreakMode`（CTRL+C で中断）、`DisplayMode`（実行中に画面を更新するか）、`WarningMode`。

## 4. 組込命令・関数の全体像

キーワード表のコードの上位バイトで、命令が次のように分類されている。

| 上位バイト | 内容 | 例 |
|---|---|---|
| 00–06 | 値を返す汎用関数（配列・算術・文字列・ファイル・ダイアログ表示・環境） | `Size` `Abs` `Mid` `ExistFile` `DeleteAfterShowDialog` `CRTTextHeight` |
| 10–24 | 文書の状態を取得する関数 | `GetRange` `GetDocumentPaper` `GetFont` `GetPage/Row/Column` `GetString` |
| 80–83 | 手続き（モード設定・ファイル I/O・ダイアログ／メニュー構築・ATOK・外部連携） | `ErrorBreakMode` `Open` `LineInput` `CreateDialog` `ExecWait` |
| 90–A3 | 編集コマンド（一太郎のメニュー機能に対応） | `Insert` `Jump` `RangeStart` `Keisen` `CharacterSize` `PrintDocument` |
| F0 | 内部用・非公開（`__` で始まるものを含む） | |

`funchelp.tsv` の分類（31 種）と件数: 算術 27、文字列 36、日付 3、配列 12、論理 6、ファイル操作 34、ユーザーダイアログ 24、簡易ダイアログ 7、メッセージ 5、システム制御 13、連携 11、ATOK 6、ウィンドウ 10、入力制御 4、編集 44、カーソル移動 76、範囲設定 21、ファイル 45、印刷 58、書式 98、組込 35、画面 37、罫線 58、飾り・サイズ・フォント 53、検索 21、特殊 150、補助 23、マクロ 43、オプション 12、終了 4、その他 1。

### コーパスでの使用状況（`usage.tsv`）
- 73 本全体で、組込命令・関数 **323 種を 8434 箇所**で使っている（予約語は除く）。ヘルプの無い命令は `KeisenUndoStart` の 1 つだけ。
- 多くのファイルで使われているもの: `Message`(66 本) `ErrorBreakMode`(65) `CreateDialog/LocationDialog/DeleteAfterShowDialog`(57) `SetControlTitle`(44) `Guidance` `CreateStaticString`(43) `ErrorCode`(43) `Insert`(38) `CreateTextField` `CreateRadioButton`(37) `Alert`(34) `RangeMode/Start/End`(30) `Open/Close`(26–28) `NewDocument`(26) `Column/Row/Jump/Cursor*`
- 文書編集コマンドへの依存度（編集・状態取得系の命令を何種類使っているか）:
  - 0 種: 5 本（`DICE` `ETY_DIC` `MINFO` `MSEARCH` `TYPING`）
  - 1–5 種: 15 本（`DIC` 系、`HYAKUNIN` `SIRITORI` `JELIZA` `MUSIC` `TODAY` `TIME1` `TREE` `WC` `TOM` など）
  - 6–15 種: 19 本
  - 16 種以上: 34 本（最多は `MEISI` の 60 種。`NCEDIT` `DIARY2` `WALLPAPR` `FAXMAKE` `VIDEO` `MITUMORI` が続く）

## 5. ランタイムに必要な要件

### 5.1 インタプリタの中核
1. SJIS ソースのローダー（^Z/CRLF の処理、PC-98 外字の対応表、文字列リテラル外の NFKC 正規化、`\\` による行継続）
2. 大文字小文字・全半角を区別しない名前の解決。英名と和名の別名表は `keywords.tsv` から自動生成する
3. 連想配列（多次元・入れ子・NIL 要素・FOREACH の順序）。添字の順序付け規則（数値と文字列が混在する場合）の確認が必要
4. 参照渡し、可変長引数、名前付き引数、括弧なしの呼び出し、実行時の名前解決
5. エラーモデル: エラー番号、ErrorBreakMode の 3 モード、ErrorCode、Missing、ESC/CTRL+C による中断
6. 数値型（倍精度と見られる）、`Using` による書式化、`Hex/Decimal`、`Rand/Randomize`
7. **SJIS 前提の文字列関数**: `Len`（文字数）、`LenB`（SJIS のバイト数）、`LenC`（表示桁数。半角 1・全角 2）と、それぞれの `Left/Mid/Right/Find/Replace` の B 版・C 版。
   `Zen/Han/Hira/Kata/Upper/Lower`、`Code/Char`（SJIS/JIS/区点/EUC の相互変換）。内部を Unicode にしても、B/C 版の関数のために SJIS でのバイト数・桁数を計算できる必要がある

### 5.2 一太郎の文書モデル（最も大きい部分）
編集コマンドは 90 本以上のマクロの中心で、カーソル・範囲・罫線を前提にしている。次のものを持つ文書モデルが必要になる。
- ページ × 行 × 桁の**固定グリッド**型の文書。半角 1 桁・全角 2 桁、行の文字数とページの行数は書式で決まる
- カーソル位置（`GetPage/GetRow/GetColumn`、`Jump p,r,c`）、挿入／上書きモード、範囲指定（文字・行・段落・ページ・ブロックの 5 モード、名前付き範囲）
- **罫線**（`Keisen*`。罫線モードで描画し、罫線をまたいで移動する。`RightCell` などのセル移動）
- 文字飾り（下線・網掛け・太字・倍角・回転・色）、文字サイズ／ポイント、フォント
- 段落書式・ページスタイル・ルビ・注釈・添削・サイドノート・ランク・ビジョン・脚注・ヘッダ／フッタ
- 複数文書（`NewDocument`、`CountDocuments`、文書の切り替え）
- `.JAW` / `.JTW` 文書の読み込みと保存。**形式は未解析で、本文は平文ではない**（`MEISI` `FAXMAKE` `MITUMORI` `HAGAKI` `TIME2` `ESP` `SOUMU` `VIDEO` などが必要とする）

### 5.3 画面・UI
- 文字単位の座標系（`LocationDialog x,y,w,h`。左端が x=1、画面下から 2 行目が y=1）。標準は 80 桁 × 25 行で、`CRTTextHeight > 21` のような分岐があるため、画面サイズを返せる必要がある
- 表示要素: 編集画面、ガイダンスライン（`Guidance` / `CommandGuidance`。78 バイト以内）、メッセージ（`Message s,n` / `Alert`）、ステータス表示
- ユーザーダイアログ: スタティック文字列・線、テキスト／数値／浮動小数点フィールド、ラジオボタン（`"A/ﾁ"` 形式のアクセスキー）、チェックボックス、リストボックスと `LinkListBox`、プッシュボタン。同時に作れるダイアログは 1 つ（エラー 400）
- メニュー（`CreateMenu` / `AddMenuItem` / `DeleteAfterShowMenu`）と、簡易ダイアログ（`InputString` `InputNumber` `SelectItem` `SelectListBox` `InputFile` `InputComboBox`）
- `?` 付き命令が出す標準ダイアログ（ファイル選択・範囲指定・印刷など）
- 候補となる実装先: ターミナル（TUI）またはブラウザ（Canvas / DOM で 80×25 のグリッドを描画）。どちらにしても、全角 2 桁・半角 1 桁の桁合わせを厳密に再現する必要がある

### 5.4 入力
- `GetKey(形式, 待つか)` はリアルタイムのキー入力に使われる（`BL` `BUGS` `TYPING` などのゲーム）。キー表記 `"{ESC}" "{ENTER}" "{LEFT}"`、テンキーの区別、SHIFT/CTRL/GRPH/CAPS/KANA の状態
- `IsKeyPressed` `IsShiftKeyPressed` `FlushKey`、ESC による取消しとの関係
- 日本語入力: テキストフィールドの「漢字モード」と ATOK 関連の命令（`ATOKMode` など）は、ホスト OS の IME に任せて、命令はスタブにする

### 5.5 ファイル・OS
- ファイル I/O: `Open n,name,"INPUT|OUTPUT|OUTIN"`、`Create`、`Input` `LineInput` `MatInput` `Read` / `Print` `LinePrint` `MatPrint` `Write`、`Seek` `Close` `Erase`。ファイル番号は 1–32767、同時に 20 本まで。テキストは SJIS・CRLF で読み書きする
- DOS のパスを模倣する: ドライブ文字、`\` 区切り、8.3 形式の名前（大文字小文字を区別しない）、ワイルドカード（`*.j?w`）。仮想ドライブをホストのディレクトリに対応付ける。
  `GetOptionFile()("ﾏｸﾛ")` などが返す設定上のディレクトリ（マクロ・文書・作業）もここで決める
- ディレクトリ／ディスク関係: `GetFileList` `MakeDirectory` `GetDiskFreeSpace` `GetVolumeLabel` `DriveType`（`MINFO` `TREE` `MSEARCH` が使う）
- 時刻: `ThisDate` は `"yyyy/mm/dd"`、`ThisTime` は `"hh:mm:ss"`。`Wait t`
- 音: `Beep 時間, 周波数`（`MUSIC` は 207.65 × 2^(n/12) Hz で演奏する）
- **実行速度への依存**: `MUSIC` は `ThisTime` の秒の変化までの空ループ回数で速度を較正している。ゲーム系も、ビジーループで時間を計る作りになっている可能性が高い。
  補正が必要になったときに備えて、命令の実行速度を調整できるようにしておく

### 5.6 マクロ管理・連携
- 登録マクロ集 `.MAC` の読み込み（`CountMacros` `GetMacroTag` `GetMacroList` `RunSystemMacro "名前"`）。`INTRO` と `DIC` 系が依存している
- `RunDocumentMacro` `RunFileMacro` `Run?`、`Common` による変数の共有、`IsMacroEdit` `IsRecordingMacro`
- 外部プログラム: `ExecWait` `Slave` `Kill`、`WALLUTIL.EXE`、メールの `jsend /Xmail.txt`。いずれもスタブにするか、エミュレートする
- 印刷（`PrintDocument` と、印刷 58 関数）: PDF に出力するか、スタブにする。`SKIPR`（両面印刷）`HAGAKI` `DIARY` が使う
- 一太郎の環境設定（`OptionSystem` `OptionDisplay` `ScreenItem` `JWEnvironment` と、その Get 系）: 値を保持し、それを返すだけの実装で足りるものが多い

## 6. 段階的な実装の提案

1. **言語の中核と非編集系の関数**: 字句解析・構文解析・評価器、文字列・算術・配列・ファイル操作関数、`Message` `Guidance`、ユーザーダイアログ。
   この段階で `DICE` `TYPING` `MINFO` `MSEARCH` `ETY_DIC` が動き、編集コマンドをスタブにすれば `HYAKUNIN` `SIRITORI` `JELIZA` `MUSIC` `TIME1` `DIC` 系も動く見込み
2. **最小限の文書モデル**: グリッド・カーソル・挿入・範囲・`GetString`・ジャンプ。`TODAY` `UPCASE` `INC` `KAKKO` `BL` `BUGS` `TAISOU10` `LOGO` などのアニメーション・ゲームが対象
3. **罫線・飾り・書式**: `MKTABLE2` `BJACK` `POKER` `BIORHYTH` `CSVLOAD` など
4. **JAW の入出力・印刷・登録マクロ集**: `MEISI` `FAXMAKE` `MITUMORI` `HAGAKI` `SOUMU` `INTRO` など

## 7. 未解明の事項と次の調査

- **JXW_HLP.TBL の展開** (済): `python3 tools/extract_help.py TARO5/JXW_HLP.TBL docs/research/help` で展開できる (出力は git に入れない)。
  ヘルプを表示する処理は JXW.JEX ではなく共通モジュール HELP.WDL にあるので、逆アセンブルせず、データから形式を割り出した。
  わかったこと:
  - ローカル変数 (`%`) はサブルーチンや関数の実行中だけ存在し、その中でだけ代入・参照できる。グローバル変数 (`$`) はどこからでも使える
  - 上限: 文字列定数 254 バイト、内部の文字列 65500 バイト、グローバル変数 512 個、ユーザー定義関数 512 個、
    仮引数とローカル変数の合計 200 個、引数 255 個、配列の次元 255、配列定数の要素 255 個
  - 全角罫線と半角罫線は同じ行に引けない
  - ヘルプにはエラーごとの「原因・対処方法」の項目があるが、その番号は表示されるエラー番号とは別の内部番号 (例: ゼロ除算は 240)
  - 参照渡しの条件、NIL や型の混ざった比較などの言語の細部は書かれていない
- **JXW_ARG.TBL**: 名前付き引数の名前・順序・型の表の構造を解析する
- **JAW/JTW 形式**: 文書本体の符号化方式を特定する
- **意味論の細部**（ヘルプ本文か、実機での確認が必要）:
  - `%` 変数のスコープ（メインのローカル変数をサブから参照できるか）
  - 参照渡しになる条件（変数を渡したとき／配列要素を渡したとき）
  - 配列の比較・代入がコピーか参照か
  - FOREACH の巡回順序
  - 数値と文字列が混在したときの `=` / `+` の規則
  - `LIKE` のパターン構文、`TEXT` / `MAT` / `ON` の用法
- **PC-98 の半角罫線（11 区）の Unicode 対応**の確認（全角の 12 区は対応式が確定した）
- 『一太郎Ver.5マクロ・リファレンス』などの書籍を入手できれば、上の意味論の疑問の多くが解決する
- オリジナルとの比較環境: PC-98 エミュレータ上で一太郎 5 を動かすには、JUST5 共通モジュールと ATOK8 が必要（手元に無い）

## 8. 既存実装との比較（autch/prr, autch/playrite.js）

| | prr (2009, Ruby/Racc) | playrite.js (2018, jison) |
|---|---|---|
| 方式 | PlayRite を Ruby ソースに変換する。ランタイムは Gtk のスタブが数関数分だけ | PlayRite を AST（JSON）に変換する。escodegen で JS を生成する予定だったと見られる |
| 検証に使ったソース | JELIZA.TXT（SJIS） | JELIZA.TXT（UTF-8 に変換したもの。半角カナは全角に直してある） |
| 対応している構文 | IF/ELSEIF/ELSE、SELECT CASE、FOR、FOREACH、DO [WHILE/UNTIL]…LOOP、EXIT 各種、SUB/FUNCTION、CALL、`!!`、`&H`/`&O` | prr と同じものに加えて、`LOOP WHILE/UNTIL`（後置条件）と `\\` による行継続 |

コーパス全体（73 本）を通すには、両方に次の拡張が必要になる。設計時のチェックリストとして使う。
- **`THEN`**: 両方とも THEN をトークンにしていない（JELIZA が THEN を使わないため）。THEN を省略できるようにしたうえで、受け付ける必要がある
- **`^` はべき乗**（`2^(1/12)`、`$base ^ %level`）。両方とも XOR として扱っているが、キーワード表に `XOR` は無い
- 演算子: `DIV`、`><` `=<` `=>`、`LIKE`、`IN`。`CASE IS >= x`、`CASE 0,2`、`STEP`、`NEXT %i`、`CONTINUE DO`、`STOP`、`END` 単独、`REM`、`LET`
- `{…}` の配列リテラル（入れ子、空要素 `{,,}`）。prr と playrite.js は `(`/`)` を LBRACE/RBRACE と呼んでいるだけで、波括弧には対応していない
- `.名前=値` の名前付き引数と、`?` で終わる命令名
- 識別子の文字種: JS の `\w` は ASCII のみなので、`%目` などが VAR_NAME にならない。また半角カナ（U+FF61–FF9F）が ident に含まれていない
- `'…'` の文字列と、`""` によるエスケープの有無（要確認）
- 数値の字句: `-?\d+` で負号まで数値に含めているため、`a -1` が `a` と `-1` に分かれる。負号は単項演算子として扱うべき
- 全角記号・全角スペースの正規化と、SJIS / PC-98 罫線のデコード
- 演算子の優先順位: どちらも推測で決めている（比較 > AND > OR）。PlayRite の正しい優先順位は未確認（書籍か実機で確認する必要がある）

## 参考 URL（Web 調査）
- 歴史: http://www.aya.or.jp/~guyveriv/ichitaro/taro05.htm , https://www.wdic.org/w/TECH/PlayRite , https://www.wdic.org/w/TECH/SuperPlayRite
- 変数スコープ（SuperPlayRite）: https://support.justsystems.com/faq/1032/app/servlet/qadoc?QID=007084
- 書籍: https://www.hanmoto.com/bd/isbn/9784883090617 , https://www.amazon.co.jp/dp/4883090949 , https://www.kinokuniya.co.jp/f/dsg-01-9784883090914
- 既存実装: https://github.com/autch/prr
- 文書ツール: https://www.vector.co.jp/soft/dos/writing/se013972.html (JSTXT), https://www.vector.co.jp/soft/dos/writing/se012988.html (Taro.Viewer)
- PC-98 罫線: https://github.com/joncampbell123/dosbox-x/issues/425 , https://hide.maruo.co.jp/lib/hmconv/neckeisen100.html , https://harjit.moe/jischarsets.html
