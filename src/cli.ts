#!/usr/bin/env node
// PlayRite マクロを端末で実行する。
//
//   node src/cli.ts [オプション] <マクロファイル | マクロ名>
//
// ファイルは DOS のドライブ A: として見せる。A: の中身は 2 層になっている:
//   --data DIR   読み取り専用の層 (マクロが読むデータファイルの置き場所)
//   --work DIR   書き込む層 (省略時は $XDG_DATA_HOME/jxwmac/A)
// 読み込みは work → data の順に探し、書き込みは常に work へ行う。

import * as nfs from "node:fs";
import * as os from "node:os";
import * as npath from "node:path";
import { parseArgs } from "node:util";
import { createBuiltins } from "./core/builtins/index.ts";
import { PRError } from "./core/errors.ts";
import { Interp } from "./core/interp.ts";
import { ParseError } from "./core/parser.ts";
import { Session } from "./core/session.ts";
import { loadMacroFile, macroLister, macroLoader } from "./node/macros.ts";
import { NodeFileSystem } from "./node/nodefs.ts";
import { TuiHost } from "./tui/host.ts";

const USAGE = `使い方: jxwmac [オプション] <マクロファイル | マクロ名>

オプション:
  --macros DIR       マクロのソース (*.TXT) のあるディレクトリ
                     (省略時はマクロファイルのあるディレクトリ)。
                     ソースの先頭に書かれたマクロ名でも起動でき、
                     CountMacros・GetMacroTag はここのマクロの一覧を返す
  --data DIR         ドライブ A: の読み取り専用の層 (マクロが読むデータファイル)
                     環境変数 JXWMAC_DATA でも指定できます
  --work DIR         ドライブ A: の書き込む層
                     (省略時は $XDG_DATA_HOME/jxwmac/A)
  --ambiguous-wide   幅が曖昧な文字 (○ □ │ など) を端末が 2 桁で描く場合に指定
  --no-color         色を使わない
  --speed N          1 秒あたりに実行する文の数の上限 (既定 1900、0 で無制限)。
                     待ち時間なしで画面を動かすマクロ (BUGS・LOGO など) の速さが変わる
  --line-chars N     文書の一行文字数 (全角の字数、既定 36)。これを越えると次の行へ折り返す
  --list             マクロの一覧 (ファイル名・マクロ名・見出し) を表示する
  -h, --help         この説明を表示する
`;

function dataHome(): string {
  return process.env.XDG_DATA_HOME || npath.join(os.homedir(), ".local", "share");
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      macros: { type: "string" },
      data: { type: "string" },
      work: { type: "string" },
      "ambiguous-wide": { type: "boolean" },
      "no-color": { type: "boolean" },
      speed: { type: "string" },
      "line-chars": { type: "string" },
      list: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  const target = positionals[0];
  let macroDir = values.macros ? npath.resolve(values.macros) : undefined;
  let macroPath: string | undefined;
  if (target && nfs.existsSync(target) && nfs.statSync(target).isFile()) {
    macroPath = npath.resolve(target);
    macroDir ??= npath.dirname(macroPath);
  }
  macroDir ??= process.cwd();

  const macroList = macroLister(macroDir);
  if (values.list) {
    for (const m of macroList()) process.stdout.write(`${m.file.padEnd(13)} ${m.name}  ${m.caption}\n`);
    return 0;
  }
  if (!target) {
    process.stderr.write(USAGE);
    return 2;
  }

  const loader = macroLoader(macroDir, macroList);
  let macro;
  try {
    macro = macroPath ? loadMacroFile(macroPath) : await loader(target);
  } catch (e) {
    if (e instanceof ParseError) {
      process.stderr.write(`構文エラー: ${e.message}\n`);
      return 1;
    }
    throw e;
  }
  if (!macro) {
    process.stderr.write(`マクロが見つかりません: ${target}\n`);
    return 1;
  }

  const work = npath.resolve(values.work ?? npath.join(dataHome(), "jxwmac", "A"));
  nfs.mkdirSync(work, { recursive: true });
  const data = values.data ?? process.env.JXWMAC_DATA;
  const fs = new NodeFileSystem({ A: { upper: work, lower: data ? npath.resolve(data) : undefined } });

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write("端末で実行してください。\n");
    return 1;
  }
  const host = new TuiHost({
    ambiguousWide: !!values["ambiguous-wide"],
    color: !values["no-color"],
  });
  const session = new Session({
    host,
    builtins: createBuiltins(),
    fs,
    loadMacro: loader,
    macroList,
    lineChars: values["line-chars"] ? Number(values["line-chars"]) : undefined,
    speed: values.speed !== undefined ? Number(values.speed) : 1900,
  });
  session.title = macro.name;
  const ip = new Interp(macro.program, session, { name: macro.name });

  host.start();
  let failure: string | null = null;
  try {
    await ip.run();
    session.files?.closeAll();
    // 文書に何か残っていれば、見られるようにキーを待ってから終える
    const doc = session.doc;
    if (Array.from({ length: doc.lineCount }, (_, i) => doc.lineText(i).trim()).some(Boolean)) {
      session.guidance = "マクロが終了しました。何かキーを押してください";
      session.refresh();
      await host.getKey(true);
    }
  } catch (e) {
    if (e instanceof PRError) failure = `${e.code}: ${e.describe()}`;
    else failure = e instanceof Error ? (e.stack ?? e.message) : String(e);
    try {
      session.files?.closeAll();
    } catch {
      // ファイルを閉じられなくても終了する
    }
  } finally {
    host.stop();
  }
  if (failure) {
    process.stderr.write(`マクロを中止しました: ${failure}\n`);
    return 1;
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    process.stderr.write(String(e?.stack ?? e) + "\n");
    process.exit(1);
  },
);
