// サンプルマクロを、台本どおりに操作して動かすテスト。
// データファイルはテスト用に作った小さなもの (一太郎付属のものは使わない)。

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryFileSystem } from "../src/core/memfs.ts";
import { decodeSjis, encodeSjis } from "../src/core/sjis.ts";
import type { DialogSpec } from "../src/core/host.ts";
import { cancel, confirm } from "./helpers/fake-host.ts";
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
