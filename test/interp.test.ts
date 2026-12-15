import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PRError } from "../src/core/errors.ts";
import { PRArray } from "../src/core/values.ts";
import { cancel, confirm, pick } from "./helpers/fake-host.ts";
import { g, jsdoc, runSource } from "./helpers/run.ts";

describe("式と文", () => {
  it("四則演算と優先順位", async () => {
    const r = await runSource(`
$a = 1 + 2 * 3
$b = (1 + 2) * 3
$c = 2 ^ 3 ^ 2
$d = -2 ^ 2
$e = 7 MOD 3
$f = 7 DIV 2
$h = "1" + "2"
$i = "a" & 1 & nil
`);
    assert.equal(g(r, "$a"), 7);
    assert.equal(g(r, "$b"), 9);
    assert.equal(g(r, "$d"), -4);
    assert.equal(g(r, "$e"), 1);
    assert.equal(g(r, "$f"), 3);
    assert.equal(g(r, "$c"), 64); // VB と同じく左結合
    assert.equal(g(r, "$h"), 3);
    assert.equal(g(r, "$i"), "a1");
  });

  it("NIL は相手の型の空の値と等しい", async () => {
    const r = await runSource(`
$a = ("" = nil)
$b = (0 = nil)
$c = ("x" = nil)
$d = ($未定義 = nil)
$e = ({1} = nil)
`);
    assert.equal(g(r, "a"), true);
    assert.equal(g(r, "b"), true);
    assert.equal(g(r, "c"), false);
    assert.equal(g(r, "d"), true);
    assert.equal(g(r, "e"), false);
  });

  it("配列は代入で複製される", async () => {
    const r = await runSource(`
$a = {1, 2, {3, 4}}
$b = $a
$b(3, 1) = 99
$x = $a(3, 1)
$y = $b(3)(1)
`);
    assert.equal(g(r, "x"), 3);
    assert.equal(g(r, "y"), 99);
  });

  it("文字列の添字は大文字小文字・全角半角を区別しない", async () => {
    const r = await runSource(`
$p = BreakDownPath("A:\\DIR\\FILE.TXT")
$a = $p("drive") & $p("Directory") & $p("FILE")
$o = GetOptionFile()
$m = $o("ﾏｸﾛ")
`);
    assert.equal(g(r, "a"), "A:\\DIR\\FILE.TXT");
    assert.equal(g(r, "m"), "A:\\JXW.MAC");
  });

  it("{…} で作った配列は、数字の文字列の添字で数値の添字の要素を読める (実機: PROBE8)", async () => {
    const r = await runSource(`
$a = {10, 20, 30}
$v = $a(Mid("2026/12/14", 1, 1)) + $a("３")
$w = $a(" 2")
$n("1") = 5
$e = Exist($n(1))
$m(2) = 5
$f = Exist($m("2"))
`);
    assert.equal(g(r, "v"), 50);
    assert.equal(g(r, "w"), 20);
    assert.equal(g(r, "e"), false, "文字列の添字で書いた要素は数値では引けない");
    assert.equal(g(r, "f"), false, "代入で作った配列は文字列の添字で引けない");
  });

  it("参照渡しと関数の戻り値", async () => {
    const r = await runSource(`
%n = 1
call inc(%n)
call inc(%n + 0)
$n = %n
$s = sq(5)
sub inc(%x)
  %x = %x + 1
end sub
function sq(%v)
  sq = %v * %v
end function
`);
    assert.equal(g(r, "n"), 2);
    assert.equal(g(r, "s"), 25);
  });

  it("ループと EXIT / CONTINUE", async () => {
    const r = await runSource(`
$s = 0
for %i = 1 to 10
  if %i mod 2 = 0 then continue for
  if %i > 7 then exit for
  $s = $s + %i
next
$t = 0
foreach %v in {5, 6, 7}
  $t = $t + %v
next
$u = 0
do while $u < 5
  $u = $u + 1
loop
$w = 0
do
  $w = $w + 1
loop until $w >= 3
`);
    assert.equal(g(r, "s"), 1 + 3 + 5 + 7);
    assert.equal(g(r, "t"), 18);
    assert.equal(g(r, "u"), 5);
    assert.equal(g(r, "w"), 3);
  });

  it("SELECT CASE", async () => {
    const r = await runSource(`
$r = ""
foreach %v in {1, 5, 12, 0}
  select case %v
    case 1
      $r = $r & "one,"
    case 2 to 9
      $r = $r & "small,"
    case is > 10
      $r = $r & "big,"
    case else
      $r = $r & "other,"
  end select
next
`);
    assert.equal(g(r, "r"), "one,small,big,other,");
  });

  it("未定義の添字はエラー 216、Exist で確かめられる", async () => {
    await assert.rejects(runSource(`$a = {1}\n$b = $a(2)`), (e: unknown) => e instanceof PRError && e.code === 216);
    const r = await runSource(`$a = {1}\n$x = Exist($a(1))\n$y = Exist($a(2))\n$z = Exist($n(1, 2))`);
    assert.equal(g(r, "x"), true);
    assert.equal(g(r, "y"), false);
    assert.equal(g(r, "z"), false);
  });

  it("ErrorBreakMode 0 なら組込関数のエラーで止まらず ErrorCode に残る", async () => {
    const r = await runSource(`
ErrorBreakMode 0, 0, 0
$s = InputString("名前")
$c = ErrorCode()
$d = ErrorCode()
`, (h) => h.answers.push(cancel()));
    assert.equal(g(r, "s"), null);
    assert.equal(g(r, "c"), 201);
    // ErrorCode も組込関数なので、呼んだあとは 0 に戻る (np21nt)
    assert.equal(g(r, "d"), 0);
  });

  it("ESC で取り消すと、既定ではマクロが止まる", async () => {
    const r = await runSource(`
$a = 1
$s = InputString("名前")
$a = 2
`);
    assert.equal(g(r, "a"), 1);
  });

  it("インラインの IF", async () => {
    const r = await runSource(`$a = if(1 > 2, "x", "y")`);
    assert.equal(g(r, "a"), "y");
  });
});

describe("組込関数", () => {
  it("文字列関数 (文字単位とバイト単位)", async () => {
    const r = await runSource(`
$a = Mid("あいうえお", 2, 2)
$b = MidB("12:34:56", 4, 2)
$c = RightB("12:34:56", 2)
$d = Len("あaい")
$e = LenB("あaい")
$f = Find("う", "あいうえ")
$g = Trim("　 a 　b  ")
$h = Zen("ｶﾞｷﾞabc")
$i = Han("ガＡ")
$j = Code("あ")
$k = Char(&H82A0)
$l = Code("あ", 2)
`);
    assert.equal(g(r, "a"), "いう");
    assert.equal(g(r, "b"), "34");
    assert.equal(g(r, "c"), "56");
    assert.equal(g(r, "d"), 3);
    assert.equal(g(r, "e"), 5);
    assert.equal(g(r, "f"), 3);
    assert.equal(g(r, "g"), "a b");
    assert.equal(g(r, "h"), "ガギａｂｃ");
    assert.equal(g(r, "i"), "ｶﾞA");
    assert.equal(g(r, "j"), 0x82a0);
    assert.equal(g(r, "k"), "あ");
    assert.equal(g(r, "l"), 0x2422);
  });

  it("日付と時刻", async () => {
    const r = await runSource(`$d = ThisDate\n$t = ThisTime()\n$w = DayOfWeek(2026, 12, 14)`);
    assert.equal(g(r, "d"), "2026/12/14");
    assert.equal(g(r, "t"), "12:34:56");
    assert.equal(g(r, "w"), 2);
  });

  it("Alert・SelectItem・ユーザーダイアログ", async () => {
    const r = await runSource(
      `
$a = Alert("終了しますか")
$s = SelectItem({{"一","1/1"},{"二","2/2"}}, "選択")
CreateDialog %d
LocationDialog %d, 5, 5, 30, 4
CreateTextField %d, "name", 10, 1, 10, , "初期"
CreateRadioButton %d, "r", 10, 2, {{"A","A/ｱ"},{"B","B/ｲ"}}, , 2
CreatePushButton %d, "ok", 10, 4, "OK", "O/ｵ", 7
$res = DeleteAfterShowDialog(%d)
$gone = %d
`,
      (h) => {
        h.answers.push(confirm({ b2: 2 }), pick(2), confirm({ name: "太郎", ok: 7 }));
      },
    );
    assert.equal(g(r, "a"), 2);
    assert.equal(g(r, "s"), 2);
    const res = g(r, "res");
    assert.ok(res instanceof PRArray);
    assert.equal(res.get("name"), "太郎");
    assert.equal(res.get("r"), 2);
    assert.equal(res.get("ok"), 7);
    assert.equal(g(r, "gone"), null);
  });
});

describe("サンプルマクロ", () => {
  it("DICE.TXT: 時刻から目を決めてダイアログに表示する", async () => {
    const r = await runSource(jsdoc("DICE.TXT"), (h) => h.answers.push(confirm()));
    // 12:34:56 -> "34" & "56" = 3456, 3456 MOD 6 + 1 = 1
    const d = r.host.dialogs[0];
    assert.equal(d.x, 35);
    assert.equal(d.w, 8);
    const texts = d.controls.map((c) => (c.type === "static" ? c.text : ""));
    assert.deepEqual(texts, ["        ", "   ●   ", "        "]);
  });
});

describe("利用者定義の関数の引数の個数 (np21nt)", () => {
  it("少ないとエラー 211 で止まり、ErrorBreakMode 0 でも止まる", async () => {
    await assert.rejects(
      runSource(`
ErrorBreakMode 0, 0, 0
$v = f(1)
function f(%a, %b)
  f = %b
end function
`),
      (e: unknown) => (e as { code?: number }).code === 211,
    );
  });

  it("カンマで枠を空けた省略は NIL、多い分は無視する", async () => {
    const r = await runSource(`
$v = f(1, )
$w = f(1, 2, 3)
function f(%a, %b)
  f = %b
end function
`);
    assert.equal(g(r, "v"), null);
    assert.equal(g(r, "w"), 2);
  });
});

describe("INTRO・DMAKE で使う組込関数", () => {
  it("ReplaceB と LeftC", async () => {
    const r = await runSource(`
$a = ReplaceB("abcdef", 2, 3, "XY")
$b = ReplaceB("abc", 10, 1, "Z")
$c = ReplaceB(Repeat(" ", 6), 1, 3, "あ")
$d = LeftC("あいう", 3)
$e = LeftC("aあ", 3)
`);
    assert.equal(g(r, "a"), "aXYef");
    assert.equal(g(r, "b"), "abcZ");
    assert.equal(g(r, "c"), "あ   ");
    assert.equal(g(r, "d"), "あ");
    assert.equal(g(r, "e"), "aあ");
  });

  it("CountMacros と GetMacroTag は登録マクロの一覧を返す", async () => {
    const r = await runSource(
      `
$n = CountMacros(1)
$d = CountMacros(2)
%t = GetMacroTag(1, 2)
$name = %t("マクロ名")
$cap = %t("見出し")
`,
      () => {},
      { macroList: () => [{ name: "甲", caption: "一" }, { name: "乙", caption: "二" }] },
    );
    assert.equal(g(r, "n"), 2);
    assert.equal(g(r, "d"), 0);
    assert.equal(g(r, "name"), "乙");
    assert.equal(g(r, "cap"), "二");
  });

  it("NextLine・StartOfLine・Tab・GetPage", async () => {
    const r = await runSource(`
NewDocument
Insert "ab"
NextLine
Insert "cd"
Tab
Insert "e"
Tab 2
Insert "f"
$row = GetRow
StartOfLine
$col = GetColumn
$page = GetPage
`);
    const d = r.session.doc;
    assert.equal(d.lineText(0).trimEnd(), "ab");
    assert.equal(d.lineText(1).trimEnd(), "cd      e" + " ".repeat(15) + "f");
    assert.equal(g(r, "row"), 2);
    assert.equal(g(r, "col"), 1);
    assert.equal(g(r, "page"), 1);
  });
});
