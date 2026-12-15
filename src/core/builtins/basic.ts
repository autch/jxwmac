// 文字列・数値・配列・日付・システム制御の組込関数。

import { PRError, StopSignal } from "../errors.ts";
import type { Args } from "../interp.ts";
import { byteLength, sjisChar, sjisCode, strByteLength, strWidth } from "../sjis.ts";
import { PRArray, arithNumber, toNumber, truthy, type Value } from "../values.ts";
import { chars, def, defLazy, int, num, req, str, type Registry } from "./util.ts";

// ---- 文字コード ----

function sjisToKuten(c: number): [number, number] | null {
  let s1 = c >> 8;
  const s2 = c & 0xff;
  if (s1 === 0) return null;
  if (s1 >= 0xe0) s1 -= 0x40;
  const row = (s1 - 0x81) * 2 + (s2 >= 0x9f ? 1 : 0);
  const cell = s2 >= 0x9f ? s2 - 0x9f : s2 - 0x40 - (s2 >= 0x80 ? 1 : 0);
  return [row + 1, cell + 1];
}

function kutenToSjis(ku: number, ten: number): number {
  let s1 = ((ku - 1) >> 1) + 0x81;
  if (s1 > 0x9f) s1 += 0x40;
  let s2: number;
  if (ku % 2 === 1) {
    s2 = ten + 0x3f;
    if (s2 >= 0x7f) s2++;
  } else {
    s2 = ten + 0x9e;
  }
  return (s1 << 8) | s2;
}

function codeOf(ch: string, kind: number): number {
  const c = sjisCode(ch);
  if (c === undefined) throw new PRError(214, `SJIS にない文字: ${ch}`);
  if (kind === 1 || c < 0x100) return c;
  const kt = sjisToKuten(c)!;
  if (kind === 3) return kt[0] * 100 + kt[1];
  const jis = ((kt[0] + 0x20) << 8) | (kt[1] + 0x20);
  if (kind === 2) return jis;
  if (kind === 4) return jis | 0x8080;
  throw new PRError(214, `コード種類 ${kind}`);
}

function charOf(code: number, kind: number): string {
  let c = code;
  if (kind !== 1 && c >= 0x100) {
    let ku: number;
    let ten: number;
    if (kind === 3) {
      ku = Math.trunc(c / 100);
      ten = c % 100;
    } else {
      if (kind === 4) c &= 0x7f7f;
      ku = (c >> 8) - 0x20;
      ten = (c & 0xff) - 0x20;
    }
    c = kutenToSjis(ku, ten);
  }
  const ch = sjisChar(c);
  if (ch === undefined) throw new PRError(214, `コード ${code.toString(16)}`);
  return ch;
}

// ---- 全角・半角 ----

const HALF_KANA = "｡｢｣､･ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝﾞﾟ";
const FULL_KANA = "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜";
const DAKU = "カキクケコサシスセソタチツテトハヒフヘホウ";
const DAKU_V = "ガギグゲゴザジズゼゾダヂヅデドバビブベボヴ";
const HANDAKU = "ハヒフヘホ";
const HANDAKU_V = "パピプペポ";

export function zen(s: string): string {
  const cs = chars(s);
  let out = "";
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    const cp = c.codePointAt(0)!;
    if (c === " ") out += "　";
    else if (c === "\\") out += "￥";
    else if (cp > 0x20 && cp < 0x7f) out += String.fromCodePoint(cp + 0xfee0);
    else {
      const k = HALF_KANA.indexOf(c);
      if (k < 0) {
        out += c;
        continue;
      }
      let f = FULL_KANA[k];
      const next = cs[i + 1];
      if (next === "ﾞ" && DAKU.includes(f)) {
        f = DAKU_V[DAKU.indexOf(f)];
        i++;
      } else if (next === "ﾟ" && HANDAKU.includes(f)) {
        f = HANDAKU_V[HANDAKU.indexOf(f)];
        i++;
      }
      out += f;
    }
  }
  return out;
}

export function han(s: string): string {
  let out = "";
  for (const c of chars(s)) {
    const cp = c.codePointAt(0)!;
    if (c === "　") out += " ";
    else if (c === "￥") out += "\\";
    else if (cp >= 0xff01 && cp <= 0xff5e) out += String.fromCodePoint(cp - 0xfee0);
    else {
      let k = FULL_KANA.indexOf(c);
      if (k >= 0) {
        out += HALF_KANA[k];
        continue;
      }
      k = DAKU_V.indexOf(c);
      if (k >= 0 && c !== "ヴ") {
        out += HALF_KANA[FULL_KANA.indexOf(DAKU[k])] + "ﾞ";
        continue;
      }
      if (c === "ヴ") {
        out += "ｳﾞ";
        continue;
      }
      k = HANDAKU_V.indexOf(c);
      if (k >= 0) {
        out += HALF_KANA[FULL_KANA.indexOf(HANDAKU[k])] + "ﾟ";
        continue;
      }
      out += c;
    }
  }
  return out;
}

function hiraToKata(s: string): string {
  return s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
}

/** バイト単位で切り出す。全角文字の途中で切れる場合、その文字は含めない。 */
function sliceBytes(s: string, from: number, count: number): string {
  let pos = 0;
  let out = "";
  for (const c of chars(s)) {
    const b = byteLength(c);
    if (pos >= from && pos + b <= from + count) out += c;
    pos += b;
    if (pos >= from + count) break;
  }
  return out;
}

function trimSpaces(s: string): string {
  return s.replace(/[ 　]+/g, " ").replace(/^ | $/g, "");
}

// ---- 配列 ----

function maxSize(v: Value): number {
  if (!(v instanceof PRArray)) return 0;
  let n = 0;
  for (const x of v.values()) n += x instanceof PRArray ? maxSize(x) : 1;
  return n;
}

function zer(dims: number[]): PRArray {
  const a = new PRArray();
  for (let i = 1; i <= dims[0]; i++) a.set(i, dims.length > 1 ? zer(dims.slice(1)) : 0);
  return a;
}

// ---- 日付 ----

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function registerBasic(reg: Registry): void {
  // 文字列
  def(reg, "Len", (_ip, a) => chars(str(a, 0)).length);
  def(reg, "LenB", (_ip, a) => strByteLength(str(a, 0)));
  def(reg, "LenC", (_ip, a) => strWidth(str(a, 0)));
  // 文字数・文字位置が負 (Mid・MidB の位置は 1 未満) ならエラー 214 (np21nt: Left(…, -1)・Mid(…, 0, 1)・MidB(…, 0, 1))。
  // Right・LeftB・RightB は確かめていないが Left に合わせる
  const count = (a: Args, i: number) => {
    const n = int(a, i);
    if (n < 0) throw new PRError(214);
    return n;
  };
  def(reg, "Left", (_ip, a) => chars(str(a, 0)).slice(0, count(a, 1)).join(""));
  def(reg, "Right", (_ip, a) => {
    const c = chars(str(a, 0));
    const n = count(a, 1);
    return n === 0 ? "" : c.slice(Math.max(0, c.length - n)).join("");
  });
  def(reg, "Mid", (_ip, a) => {
    const c = chars(str(a, 0));
    const m = int(a, 1);
    if (m < 1) throw new PRError(214);
    // 文字数は省略できない (省略すると 211。np21nt: PROBE4 T17)
    // 負の文字数は 214 (np21nt: PROBE4 T18)
    const n = int(a, 2);
    if (n < 0) throw new PRError(214);
    return c.slice(m - 1, m - 1 + n).join("");
  });
  def(reg, "LeftB", (_ip, a) => sliceBytes(str(a, 0), 0, count(a, 1)));
  def(reg, "RightB", (_ip, a) => {
    const s = str(a, 0);
    const n = count(a, 1);
    const total = strByteLength(s);
    return sliceBytes(s, Math.max(0, total - n), n);
  });
  def(reg, "MidB", (_ip, a) => {
    const s = str(a, 0);
    const n = int(a, 2);
    const m = int(a, 1);
    if (m < 1 || n < 0) throw new PRError(214);
    return sliceBytes(s, m - 1, n);
  });
  def(reg, "Find", (_ip, a) => {
    const needle = chars(str(a, 0));
    const hay = chars(str(a, 1));
    const start = Math.max(1, int(a, 2, 1));
    if (start > hay.length) return 0;
    outer: for (let i = start - 1; i + needle.length <= hay.length; i++) {
      for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
      return i + 1;
    }
    return 0;
  });
  def(reg, "Repeat", (_ip, a) => str(a, 0).repeat(Math.max(0, int(a, 1))));
  def(reg, "Replace", (_ip, a) => {
    const c = chars(str(a, 0));
    const m = int(a, 1);
    const n = int(a, 2);
    const b = str(a, 3);
    if (m > c.length) return c.join("") + b;
    return [...c.slice(0, m - 1), b, ...c.slice(m - 1 + n)].join("");
  });
  def(reg, "ReplaceB", (_ip, a) => {
    const s = str(a, 0);
    const m = int(a, 1);
    const n = int(a, 2);
    const b = str(a, 3);
    const total = strByteLength(s);
    if (m > total) return s + b;
    return sliceBytes(s, 0, m - 1) + b + sliceBytes(s, m - 1 + n, total);
  });
  // 先頭から n 桁 (半角 1 桁、全角 2 桁) までの文字列。n 桁目で切れる全角文字は含めない
  def(reg, "LeftC", (_ip, a) => {
    const n = count(a, 1);
    let out = "";
    let w = 0;
    for (const c of chars(str(a, 0))) {
      w += strWidth(c);
      if (w > n) break;
      out += c;
    }
    return out;
  });
  def(reg, "Trim", (_ip, a) => trimSpaces(str(a, 0)));
  def(reg, "RTrim", (_ip, a) => str(a, 0).replace(/[ 　]+$/, ""));
  def(reg, "LTrim", (_ip, a) => str(a, 0).replace(/^[ 　]+/, ""));
  def(reg, "Clean", (_ip, a) => str(a, 0).replace(/[\x01-\x1b\x1d-\x1f\x7f]/g, ""));
  def(reg, "Upper", (_ip, a) => str(a, 0).replace(/[a-zａ-ｚ]/g, (c) => c.toUpperCase()));
  def(reg, "Lower", (_ip, a) => str(a, 0).replace(/[A-ZＡ-Ｚ]/g, (c) => c.toLowerCase()));
  def(reg, "Zen", (_ip, a) => zen(str(a, 0)));
  def(reg, "Han", (_ip, a) => han(str(a, 0)));
  def(reg, "Char", (_ip, a) => charOf(int(a, 0), int(a, 1, 1)));
  def(reg, "Code", (_ip, a) => {
    const s = str(a, 0);
    // 空文字列は 0 (JELIZA.TXT は `Code(%文字列) <> Code("")` で空行を判定している)
    if (s === "") return 0;
    return codeOf(chars(s)[0], int(a, 1, 1));
  });
  def(reg, "Hex", (_ip, a) => (int(a, 0) >>> 0).toString(16).toUpperCase());
  def(reg, "Decimal", (_ip, a) => {
    const s = str(a, 0).trim();
    if (!/^[0-9a-f]{1,8}$/i.test(s)) throw new PRError(214, s);
    const v = parseInt(s, 16);
    return v | 0;
  });
  def(reg, "Exact", (_ip, a) => {
    let x = str(a, 0);
    let y = str(a, 1);
    const m = int(a, 2, 1);
    if (m >= 3) {
      x = han(x);
      y = han(y);
    }
    if (m >= 4) {
      x = han(hiraToKata(zen(x)));
      y = han(hiraToKata(zen(y)));
    }
    if (m >= 2) {
      x = x.toLowerCase();
      y = y.toLowerCase();
    }
    return x === y;
  });

  // 数値
  // 文字列は演算子と同じく先頭の数値部分を読む (np21nt: PROBE4 T12 `Int("abc") = 0`、T13 `Int("12z") = 12`)
  def(reg, "Int", (_ip, a) => Math.floor(arithNumber(req(a, 0))));
  // Abs・Ip・Fp は文字列を + と同じ規則で数値として読む (実機: PROBE6 U09〜U12。Abs("-12z") = 12)
  def(reg, "Ip", (_ip, a) => Math.trunc(arithNumber(req(a, 0))));
  def(reg, "Fp", (_ip, a) => {
    const x = arithNumber(req(a, 0));
    return x - Math.trunc(x);
  });
  def(reg, "Abs", (_ip, a) => Math.abs(arithNumber(req(a, 0))));
  // double が持つ正確な値で四捨五入し、ちょうど半分なら 0 から遠い方へ (実機 PC-9801NS/A: PROBE3 の R 項目。
  // 2.675 は 2.67499… なので Round(2.675, 2) = 2.67、1.15 は 1.1499… なので Round(1.15, 1) = 1.1)。
  // toFixed は正確な値で丸め、ちょうど半分なら大きい方をとる
  def(reg, "Round", (_ip, a) => {
    const d = int(a, 1, 0);
    const x = num(a, 0);
    const ax = Math.abs(x);
    let r: number;
    if (d >= 0 && d <= 100 && ax < 1e21) r = Number(ax.toFixed(d));
    else if (d < 0) r = Math.round(ax / 10 ** -d) * 10 ** -d;
    else r = ax;
    return x < 0 ? -r : r;
  });
  def(reg, "Sqrt", (_ip, a) => {
    const x = num(a, 0);
    if (x < 0) throw new PRError(230);
    return Math.sqrt(x);
  });
  def(reg, "Sin", (_ip, a) => Math.sin(num(a, 0)));
  def(reg, "Cos", (_ip, a) => Math.cos(num(a, 0)));
  def(reg, "Tan", (_ip, a) => Math.tan(num(a, 0)));
  def(reg, "Atan", (_ip, a) => Math.atan(num(a, 0)));
  def(reg, "Exp", (_ip, a) => Math.exp(num(a, 0)));
  def(reg, "Ln", (_ip, a) => {
    const x = num(a, 0);
    if (x <= 0) throw new PRError(230);
    return Math.log(x);
  });
  def(reg, "Log", (_ip, a) => {
    const x = num(a, 0);
    const b = num(a, 1, 10);
    if (x <= 0 || b <= 0) throw new PRError(230);
    return Math.log(x) / Math.log(b);
  });
  def(reg, "Pi", () => Math.PI);
  def(reg, "Min", (_ip, a) => Math.min(...a.filter((v) => v !== undefined).map((v) => toNumber(v!))));
  def(reg, "Max", (_ip, a) => Math.max(...a.filter((v) => v !== undefined).map((v) => toNumber(v!))));
  def(reg, "Rand", (ip) => ip.session.random());
  def(reg, "Randomize", (ip, a) => {
    ip.session.randomize(num(a, 0));
    return null;
  });

  // 論理・配列
  defLazy(reg, "IF", async (ip, args) => {
    if (args.length !== 3 || args.some((x) => x.k !== "pos" || !x.expr)) throw new PRError(211, "IF");
    const [c, t, f] = args.map((x) => (x as { expr: import("../ast.ts").Expr }).expr);
    return truthy(await ip.eval(c)) ? ip.eval(t) : ip.eval(f);
  });
  def(reg, "IsBlank", (_ip, a) => (a[0] ?? null) === null);
  def(reg, "IsNumber", (_ip, a) => typeof a[0] === "number");
  def(reg, "IsString", (_ip, a) => typeof a[0] === "string");
  def(reg, "IsBool", (_ip, a) => typeof a[0] === "boolean");
  def(reg, "IsArray", (_ip, a) => a[0] instanceof PRArray);
  // 仮引数そのものを渡したときだけ意味がある。それ以外は FALSE
  defLazy(reg, "IsReference", (ip, args) => {
    const e = args[0]?.expr;
    if (!e) throw new PRError(211);
    return e.k === "var" && e.scope === "%" && ip.isReferenceParam(e.key);
  });
  def(reg, "Size", (_ip, a) => {
    const v = a[0] ?? null;
    return v instanceof PRArray ? v.size : 0;
  });
  def(reg, "MaxSize", (_ip, a) => maxSize(a[0] ?? null));
  def(reg, "ArrayIndex", (_ip, a) => {
    const v = a[0] ?? null;
    return v instanceof PRArray ? PRArray.from(v.keys()) : null;
  });
  def(reg, "Zer", (_ip, a) => zer(a.map((_, i) => int(a, i))));
  defLazy(reg, "Exist", async (ip, args) => {
    const e = args[0]?.expr;
    if (!e) throw new PRError(211);
    if (e.k !== "index") return true;
    try {
      const r = await ip.ref(e);
      return r.peek() !== undefined;
    } catch (err) {
      if (err instanceof PRError && (err.code === 216 || err.code === 212)) return false;
      throw err;
    }
  });
  defLazy(reg, "Remove", async (ip, args) => {
    const e = args[0]?.expr;
    if (!e) throw new PRError(211);
    const r = await ip.ref(e);
    if (e.k === "index") {
      if (!r.remove()) throw new PRError(217);
    } else {
      r.set(null);
    }
    return null;
  });

  // 日付・時刻
  def(reg, "ThisDate", (ip) => {
    const d = ip.session.clock();
    return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
  });
  def(reg, "ThisTime", (ip) => {
    const d = ip.session.clock();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  });
  def(reg, "DayOfWeek", (_ip, a) => new Date(int(a, 0), int(a, 1) - 1, int(a, 2)).getDay() + 1);

  // システム制御
  def(reg, "ErrorBreakMode", (ip, a) => {
    if (a[0] !== undefined) ip.errorModes.builtin = int(a, 0) !== 0;
    if (a[1] !== undefined) ip.errorModes.cancel = int(a, 1) !== 0;
    if (a[2] !== undefined) ip.errorModes.search = int(a, 2) !== 0;
    return null;
  });
  def(reg, "ErrorCode", (ip) => {
    const c = ip.errorCode;
    ip.errorCode = 0;
    return c;
  });
  def(reg, "WarningMode", () => null);
  def(reg, "IsMacroEdit", () => false);
  def(reg, "Wait", async (ip, a) => {
    const t = num(a, 0);
    ip.session.refresh();
    await ip.host.sleep(Math.max(0, t) * 1000);
    return null;
  });
  def(reg, "Beep", async (ip, a) => {
    ip.session.refresh();
    await ip.host.beep(num(a, 0, 0.1), num(a, 1, 2000));
    return null;
  });
  defLazy(reg, "Common", (ip, args) => {
    for (const a of args) {
      const e = a.expr;
      if (!e || e.k !== "var" || e.scope !== "$") throw new PRError(212, "Common にはグローバル変数を指定します");
      ip.linkCommon(e.key);
    }
    return null;
  });
  def(reg, ["RunSystemMacro", "ｼｽﾃﾑﾏｸﾛ実行"], async (ip, a) => {
    await ip.runOther(str(a, 0));
    return null;
  });
  def(reg, ["Quit", "終了"], () => {
    throw new StopSignal("end");
  });
}
