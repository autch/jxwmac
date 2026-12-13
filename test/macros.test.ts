// サンプルマクロを、台本どおりに操作して動かすテスト。
// データファイルはテスト用に作った小さなもの (一太郎付属のものは使わない)。

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryFileSystem } from "../src/core/memfs.ts";
import { decodeSjis, encodeSjis } from "../src/core/sjis.ts";
import type { DialogSpec } from "../src/core/host.ts";
import { cancel, confirm, key } from "./helpers/fake-host.ts";
import { jsdoc, runSource } from "./helpers/run.ts";

function sjisFile(lines: string[]): Uint8Array {
  return encodeSjis(lines.join("\r\n") + "\r\n");
}

function staticTexts(d: DialogSpec): string[] {
  return d.controls.flatMap((c) => (c.type === "static" ? [c.text] : []));
}

describe("JELIZA.TXT", () => {
  const knowledge = [
    "＠最初の挨拶",
    "　やあ",
    "＠最後の挨拶",
    "　さよなら",
    "＠受け流し",
    "　ふーん",
    "＠繰り返し",
    "　またそれ",
    "＠空文",
    "　なにか言って",
    "コンピュータ",
    "　コンピュータは好き？",
  ];

  it("知識ファイルを読み、キーワードに応答し、学習結果を保存する", async () => {
    const fs = new MemoryFileSystem();
    fs.put("A:\\JELIZA.DAT", sjisFile(knowledge));
    const r = await runSource(
      jsdoc("JELIZA.TXT"),
      (h) => {
        h.answers.push(
          confirm({ b1: 1 }), // 知識ファイル = jeliza.dat → はい
          confirm({ b1: 1 }), // 会話学習する → はい
          confirm({ s: "コンピュータ" }),
          confirm({ s: "さよなら" }),
        );
      },
      { fs },
    );
    // 最初の挨拶が問いかけのタイトルになり、キーワードへの応答が次の問いかけになる
    const titles = r.host.dialogs
      .flatMap((d) => d.controls)
      .flatMap((c) => (c.type === "text" && c.title ? [c.title.text] : []));
    assert.deepEqual(titles, ["やあ", "コンピュータは好き？"]);
    assert.ok(r.host.messages.includes("さよなら"));
    // 学習を ON にしたので、知識ファイルが書き直されている
    const saved = decodeSjis(fs.get("A:\\JELIZA.DAT")!);
    assert.match(saved, /コンピュータ/);
  });
});

describe("SIRITORI.TXT", () => {
  // 69 行: 1 行目に「あ」で始まる語、それ以外は「ん」で終わる 10 語ずつ
  const rows: string[] = [];
  for (let i = 1; i <= 69; i++) {
    const head = i === 1 ? "ご" : "ぬ";
    rows.push(Array.from({ length: 10 }, () => `"${head}はん"`).join(","));
  }

  it("尻取りの語を探して答え、「ん」で終われば負けを認める", async () => {
    const fs = new MemoryFileSystem();
    fs.put("A:\\SIRITORI.DAT", sjisFile(rows));
    const r = await runSource(
      jsdoc("SIRITORI.TXT"),
      (h) => {
        h.answers.push(confirm({ cont1: "りんご" }), confirm({ cont1: "" }));
      },
      { fs },
    );
    assert.deepEqual(r.host.messages.slice(-3), [
      "ごはん",
      " 「ん」で終わる単語でした　私の負けです ",
      "＊＊＊　終了しました　＊＊＊",
    ]);
    assert.deepEqual(staticTexts(r.host.dialogs[0]), ["ひらがなで言葉を入力してください", "何もいれなければ終了します"]);
  });

  it("ESC で入力を取り消すと終わる", async () => {
    const fs = new MemoryFileSystem();
    fs.put("A:\\SIRITORI.DAT", sjisFile(rows));
    const r = await runSource(jsdoc("SIRITORI.TXT"), (h) => h.answers.push(cancel()), { fs });
    assert.equal(r.host.messages.at(-1), "＊＊＊　終了しました　＊＊＊");
  });
});

describe("BL.TXT", () => {
  const seq = "4 5 6 + 5 6 4 + 6 5 + 4".split(" ");
  const COLORS: Record<string, number> = { "■": 2, "●": 3, "▲": 5, "★": 7 };

  async function play() {
    return runSource(jsdoc("BL.TXT"), (h) => {
      h.answers.push(confirm({ b2: 2 })); // ターボにしますか？ → いいえ
      for (let i = 0; i < 300; i++) h.keys.push(key(seq[i % seq.length]));
      h.keys.push(key("{ESC}"));
    });
  }

  it("反転した壁の井戸を描き、色付きのブロックを右下から流し込む", async () => {
    const r = await play();
    const first = r.host.snapshots[0];
    // 2 行目: 12〜23 桁が壁 (水色の反転)
    const top = first.lines[1];
    for (let c = 11; c <= 22; c++) assert.equal(top[c].reverse, true, `壁 ${c + 1} 桁`);
    assert.equal(top[11].color, 6);
    // 3 行目の内側 (14〜21 桁) は反転しない
    for (let c = 13; c <= 20; c++) assert.ok(!first.lines[2][c].reverse, `内側 ${c + 1} 桁`);
    // 12 行目: 4 列 + 入口 (22 桁) にブロックが並び、種類ごとの色が付いている
    const bottom = first.lines[11];
    assert.ok(!bottom[21].reverse, "入口は壁にしない");
    for (const c of [13, 15, 17, 19, 21]) {
      const ch = bottom[c].ch;
      assert.ok(ch in COLORS, `ブロック ${ch}`);
      assert.equal(bottom[c].color, COLORS[ch], `${ch} の色`);
    }
    assert.match(r.host.screenText(first), /LINES 0/);
  });

  it("横一列がそろうと消えて LINES が増え、ゲームオーバーでハイスコアが残る", async () => {
    const r = await play();
    const counts = r.host.snapshots.map((s) => Number(r.host.screenText(s).match(/LINES (\d+)/)?.[1] ?? -1));
    assert.equal(Math.max(...counts), 3);
    assert.ok(r.host.messages.includes("ゲーム オーバー"));
    assert.ok(r.host.messages.includes("Hit any key ! : HI-SCORE 3"));
    // ESC で終わると、メッセージを出して文書を消す
    assert.equal(r.host.messages.at(-1), "Thank you for playing !!");
    assert.equal(r.session.doc.lineCount, 1);
    assert.equal(r.session.doc.lineText(0), "");
  });
});

describe("BUGS.TXT", () => {
  it("虫を動かし、72 桁で折り返した情報行にループ回数と虫の数を出す", async () => {
    const r = await runSource(jsdoc("BUGS.TXT"), (h) => h.answers.push(confirm()));
    const d = r.session.doc;
    // 1〜14 行目が虫と餌の場所、15 行目が情報行
    for (let i = 0; i < 14; i++) assert.ok(d.lineLength(i) <= 72, `${i + 1} 行目の長さ`);
    const info = d.lineText(14);
    assert.ok(info.startsWith("ループ回数　50"), info);
    assert.match(info, /虫の数　\d+ +匹/);
    const field = Array.from({ length: 14 }, (_, i) => d.lineText(i)).join("");
    assert.match(field, /虫/);
    assert.match(field, /・/);
  });

  it("キーを押すと設定変更のダイアログが出る", async () => {
    const r = await runSource(jsdoc("BUGS.TXT"), (h) => {
      h.answers.push(confirm(), confirm({ ループ回数: 3 }));
      h.keys.push(key("x"));
    });
    assert.equal(r.host.dialogs.length, 2);
    assert.match(r.session.doc.lineText(14), /^ループ回数　3/);
  });
});

describe("LOGO.TXT", () => {
  it("文字を 1 つずつ飛ばして並べ、残像を消す", async () => {
    const r = await runSource(jsdoc("LOGO.TXT"));
    const d = r.session.doc;
    assert.equal(d.lineText(14).trimEnd(), " ".repeat(40) + "ＪＵＳＴＳＹＳＴＥＭ");
    for (let i = 0; i < 14; i++) assert.equal(d.lineText(i).trim(), "", `${i + 1} 行目に残像が残っていない`);
  });
});
