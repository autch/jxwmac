// サンプルマクロを、台本どおりに操作して動かすテスト。
// データファイルはテスト用に作った小さなもの (一太郎付属のものは使わない)。

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryFileSystem } from "../src/core/memfs.ts";
import { decodeSjis, encodeSjis } from "../src/core/sjis.ts";
import type { DialogSpec, ScreenView } from "../src/core/host.ts";
import { cancel, confirm, key, type Answer } from "./helpers/fake-host.ts";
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

/** 文書の行を、罫線を含めて文字列にする。 */
function docLines(r: { session: { doc: { lineCount: number; lineText(i: number): string } } }): string[] {
  const d = r.session.doc;
  return Array.from({ length: d.lineCount }, (_, i) => d.lineText(i).trimEnd());
}

describe("BJACK.TXT", () => {
  it("罫線の枠とカードを描き、軍資金が尽きるまで遊べる", async () => {
    const r = await runSource(jsdoc("BJACK.TXT"), (h) => {
      // 「もう一枚カードを引きますか？」には、いつも「いいえ」
      for (let i = 0; i < 100; i++) h.answers.push(confirm({ b2: 2 }));
    });
    const lines = docLines(r);
    // 外枠の左右と、中央の横線との交点
    assert.ok(lines[0].startsWith("┌"), lines[0]);
    assert.ok(lines[9].startsWith("├") && lines[9].endsWith("┤"), lines[9]);
    assert.ok(lines[18].startsWith("└"), lines[18]);
    assert.match(lines[1], /☆☆☆ 吉四六 ☆☆☆  軍資金/);
    assert.match(lines[10], /☆☆☆ あなた ☆☆☆  軍資金/);
    // カードの枠 (左上の 1 枚目) と中身
    assert.ok(lines[11].startsWith("│┌───┐"), lines[11]);
    assert.ok(r.host.messages.includes("カードを切ります。"));
    assert.ok(r.host.messages.some((m) => /であなたの(勝ち|負け)です$/.test(m)));
    assert.equal(r.host.messages.at(-2), "Ｇａｍｅ Ｏｖｅｒ");
  });
});

describe("POKER.TXT", () => {
  it("選んだカードだけを交換する", async () => {
    // 自分の n 枚目のカード (12〜18 行目、10*(n-1)+3 桁から 9 桁) をセルから取り出す
    const card = (v: ScreenView, n: number) =>
      v.lines
        .slice(11, 18)
        .map((ln) => ln.slice(10 * n + 2, 10 * n + 11).map((c) => (c.cont ? "" : c.ch)).join(""));
    let before: ScreenView | null = null;
    let after: ScreenView | null = null;
    const exchange3 = confirm({ RB3: 2 }) as Extract<Answer, { dialog: unknown }>;
    await runSource(jsdoc("POKER.TXT"), (h) => {
      // 1 回目の交換で 3 枚目だけ「する」。2 回目は取り消す (ErrorBreakMode 0 なので続く)
      h.answers.push({
        dialog: (spec) => {
          before = structuredClone(h.last);
          return exchange3.dialog(spec);
        },
      });
      h.answers.push({
        dialog: () => {
          after = structuredClone(h.last);
          return null;
        },
      });
    });
    assert.ok(before && after);
    for (const n of [0, 1, 3, 4]) assert.deepEqual(card(after, n), card(before, n), `${n + 1} 枚目は変わらない`);
    assert.notDeepEqual(card(after, 2), card(before, 2), "3 枚目は交換された");
  });

  it("軍資金が尽きるまで遊べる", async () => {
    const r = await runSource(jsdoc("POKER.TXT"), (h) => {
      for (let i = 0; i < 400; i++) h.answers.push(confirm({ RB3: 2 }));
    });
    assert.ok(r.host.messages.includes("・・・ 勝  負 ・・・"));
    assert.equal(r.host.messages.at(-2), "Ｇａｍｅ Ｏｖｅｒ");
  });
});

/** 画面の文書領域で、点字 (斜線) のセルを数える。 */
function brailleCells(v: ScreenView): number {
  return v.lines.flat().filter((c) => /[⠀-⣿]/u.test(c.ch)).length;
}

describe("BIORHYTH.TXT", () => {
  it("生年月日から今月のバイオリズムを斜線のグラフで描く", async () => {
    const r = await runSource(jsdoc("BIORHYTH.TXT"), (h) => {
      h.answers.push(
        confirm({ b2: 1 }), // 西暦
        confirm({ d_str1: "太郎", d_num1: 1970, d_num2: 5, d_num3: 20 }),
      );
    });
    const d = r.session.doc;
    assert.match(d.lineText(3), /^太郎さん +昭和４５\(1970\)年５月２０日（水）生  Ａ型/);
    // 時計は 2026/12/14。12 月 (文字列の "12") で月の日数の配列を引く
    assert.match(d.lineText(5), /２０６６１日生きています/);
    // 凡例 3 本、今日の縦線 1 本、3 つの曲線 × 31 日 (曲線どうしで重なる線分は 1 本になる)
    assert.ok(d.diagonals.length > 90, String(d.diagonals.length));
    // 今日 (14 日) の縦線: 29 桁目の 8〜19 行目
    assert.deepEqual(d.diagonals[3], { x1: 28.5, y1: 7.5, x2: 28.5, y2: 18.5, color: 1 });
    assert.deepEqual(
      d.diagonals.slice(0, 3).map((l) => l.color),
      [2, 3, 4],
    );
    assert.ok(brailleCells(r.host.last!) > 100);
  });
});

describe("ILLUSION.TXT", () => {
  it("錯視図形を斜線で描き、矢印を動かして錯視量を出す", async () => {
    const r = await runSource(jsdoc("ILLUSION.TXT"), (h) => {
      h.answers.push(
        { menu: () => 1 }, // タイプ A
        confirm({ b2: 1 }), // もう一度実行しない
      );
      h.keys.push(key("{LEFT}"), key("{LEFT}"), key("{ENTER}"));
    });
    // 主線 1 本と、矢印 3 つ (各 2 本)
    const first = r.host.snapshots[0];
    const moved = r.host.snapshots[2];
    assert.ok(brailleCells(first) > 60);
    assert.notDeepEqual(first.lines, moved.lines, "境界の矢印が動く");
    const m = r.host.messages.find((s) => s.startsWith("左の線分の長さ="));
    assert.ok(m, r.host.messages.join("/"));
    const [, l, rr, diff] = m.match(/=(\d+),  右の線分の長さ=(\d+), 錯視量=(-?\d+)/)!.map(Number);
    assert.equal(l - rr, diff);
  });
});
