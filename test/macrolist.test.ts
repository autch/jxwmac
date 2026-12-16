import assert from "node:assert/strict";
import * as npath from "node:path";
import { describe, it } from "node:test";
import { MacroCatalog, readMacroHeader } from "../src/core/macrolist.ts";
import { encodeSjis } from "../src/core/sjis.ts";
import { macroLister, macroLoader } from "../src/node/macros.ts";

const src = (...lines: string[]) => encodeSjis(lines.join("\r\n"));

describe("マクロのヘッダ (マクロ名・見出し)", () => {
  it("MacroName(…) Title(…) と、【マクロ名】（…） の形を読む", () => {
    assert.deepEqual(readMacroHeader(src("!!      MacroName(マクロ紹介)", "!!      Title    (まず最初に実行して下さい)")), {
      name: "マクロ紹介",
      title: "まず最初に実行して下さい",
    });
    assert.deepEqual(readMacroHeader(src("!! 【マクロ名】（ポーカー）", "!! 【見出し】（トランプ遊びのポーカー）")), {
      name: "ポーカー",
      title: "トランプ遊びのポーカー",
    });
  });

  it("識別ヘッダは半角・全角・大文字小文字を問わない。中身は書いたまま", () => {
    assert.equal(readMacroHeader(src("!! ｍaCroｎaME  (ＢＬturbo)")).name, "ＢＬturbo");
    assert.equal(readMacroHeader(src("!! ﾏｸﾛ名 (体操１０)")).name, "体操１０");
    assert.equal(readMacroHeader(src("!! ＴＩＴＬＥ（見出し）")).title, "見出し");
  });

  it("最初に見つかった行だけを見る。括弧が無ければ無いまま。40 行目まで", () => {
    assert.deepEqual(readMacroHeader(src("!! マクロ名は後で", "!! MacroName(二つ目)")), { name: null, title: null });
    const late = src(...Array.from({ length: 40 }, () => "!!"), "!! MacroName(41 行目)");
    assert.equal(readMacroHeader(late).name, null);
  });

  it("31 バイトで切る", () => {
    assert.equal(readMacroHeader(src(`MacroName(${"あ".repeat(20)})`)).name, "あ".repeat(15));
  });
});

describe("マクロの一覧", () => {
  it("マクロ名の書かれた .TXT だけを、ファイル名の順に並べる。変わらないファイルは読み直さない", () => {
    const reads: string[] = [];
    const file = (name: string, body: Uint8Array, stamp = "1") => ({
      file: name,
      stamp,
      read: () => {
        reads.push(name);
        return body;
      },
    });
    const files = [
      file("b.txt", src("MacroName(乙)", "Title(二)")),
      file("A.TXT", src("MacroName(甲)")),
      file("DATA.TXT", src("ただのテキスト")),
      file("C.DAT", src("MacroName(データ)")),
    ];
    const c = new MacroCatalog();
    const expected = [
      { file: "A.TXT", name: "甲", caption: "" },
      { file: "b.txt", name: "乙", caption: "二" },
    ];
    assert.deepEqual(c.list(files), expected);
    assert.deepEqual(c.list(files), expected);
    assert.deepEqual(reads.sort(), ["A.TXT", "DATA.TXT", "b.txt"]);
    files[0] = file("b.txt", src("MacroName(丙)"), "2");
    assert.equal(c.list(files)[1].name, "丙");
  });

  it("JSDOC のマクロは、どれもヘッダから名前と見出しが取れて、マクロ名で起動できる", async () => {
    const dir = npath.join(import.meta.dirname, "..", "JSDOC");
    const list = macroLister(dir)();
    assert.equal(list.length, 73);
    assert.ok(list.every((m) => m.name && m.caption), JSON.stringify(list.filter((m) => !m.caption)));
    assert.deepEqual(list.find((m) => m.file === "INTRO.TXT"), { file: "INTRO.TXT", name: "マクロ紹介", caption: "まず最初に実行して下さい" });
    const poker = await macroLoader(dir)("ポーカー");
    assert.equal(poker?.name, "POKER.TXT");
  });
});
