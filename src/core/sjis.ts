// Shift_JIS (CP932) + NEC PC-98 拡張の相互変換と、桁数・バイト数の計算。
//
// 内部表現は JS 文字列 (UTF-16)。ただし以下の約束がある:
//  - PC-98 全角罫線 0x86A2..0x86ED は U+2500..U+254B (全角, 2 桁) に対応付ける。
//  - それ以外の CP932 で未定義な 0x85xx/0x86xx (PC-98 の「2バイト半角文字」等) は
//    PUA U+EC00 + (code - 0x8540) に退避する。SJIS では 2 バイト、表示は 1 桁。
//    半角罫線 0x8643.. は表示時に U+2500 系のグリフで描く (pc98HalfGlyph)。

const PUA_BASE = 0xec00;
const PC98_LO = 0x8540;
const PC98_HI = 0x86fc;

const decodeTable = new Map<number, string>(); // 2byte code -> char
const encodeTable = new Map<string, number>(); // char -> 1 or 2 byte code

function buildTables(): void {
  const dec = new TextDecoder("shift_jis", { fatal: true });
  for (let b = 0; b < 0x100; b++) {
    if ((b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xfc)) continue;
    try {
      const s = dec.decode(new Uint8Array([b]));
      if (!encodeTable.has(s)) encodeTable.set(s, b);
    } catch {
      // undefined single byte
    }
  }
  for (let lead = 0x81; lead <= 0xfc; lead++) {
    if (lead > 0x9f && lead < 0xe0) continue;
    for (let trail = 0x40; trail <= 0xfc; trail++) {
      if (trail === 0x7f) continue;
      const code = (lead << 8) | trail;
      let s: string | undefined;
      try {
        s = dec.decode(new Uint8Array([lead, trail]));
      } catch {
        s = undefined;
      }
      if (s === undefined || s === "�") {
        if (code >= 0x86a2 && code <= 0x86ed) {
          s = String.fromCharCode(0x2500 + (code - 0x86a2));
        } else if (code >= PC98_LO && code <= PC98_HI) {
          s = String.fromCharCode(PUA_BASE + (code - PC98_LO));
        } else {
          continue;
        }
        decodeTable.set(code, s);
        if (!encodeTable.has(s)) encodeTable.set(s, code);
        continue;
      }
      decodeTable.set(code, s);
      // CP932 は重複コードがある (NEC選定IBM拡張など)。最初に見つかったもの (小さいコード) を優先。
      if (!encodeTable.has(s)) encodeTable.set(s, code);
    }
  }
}
buildTables();

export function isLeadByte(b: number): boolean {
  return (b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xfc);
}

/** SJIS バイト列を文字列にする。末尾の ^Z 以降は捨てない (呼び出し側で扱う)。 */
export function decodeSjis(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (isLeadByte(b) && i + 1 < bytes.length) {
      const code = (b << 8) | bytes[i + 1];
      const s = decodeTable.get(code);
      if (s !== undefined) {
        out += s;
        i++;
        continue;
      }
      out += "�";
      i++;
      continue;
    }
    if (b < 0x80) {
      out += String.fromCharCode(b);
    } else if (b >= 0xa1 && b <= 0xdf) {
      out += String.fromCharCode(0xff61 + (b - 0xa1));
    } else {
      out += "�";
    }
  }
  return out;
}

/** 文字列を SJIS にする。変換できない文字は "?" にする。 */
export function encodeSjis(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    const code = sjisCode(ch);
    if (code === undefined) {
      out.push(0x3f);
    } else if (code > 0xff) {
      out.push(code >> 8, code & 0xff);
    } else {
      out.push(code);
    }
  }
  return Uint8Array.from(out);
}

/** 1 文字の SJIS コード (1 バイトなら 0..0xff)。 */
export function sjisCode(ch: string): number | undefined {
  const cp = ch.codePointAt(0)!;
  if (cp < 0x80) return cp;
  if (cp >= 0xff61 && cp <= 0xff9f) return 0xa1 + (cp - 0xff61);
  return encodeTable.get(ch);
}

export function sjisChar(code: number): string | undefined {
  if (code < 0x80) return String.fromCharCode(code);
  if (code >= 0xa1 && code <= 0xdf) return String.fromCharCode(0xff61 + (code - 0xa1));
  return decodeTable.get(code);
}

/** SJIS でのバイト数 (LenB)。 */
export function byteLength(ch: string): number {
  const code = sjisCode(ch);
  if (code === undefined) return 2;
  return code > 0xff ? 2 : 1;
}

/** 表示桁数 (LenC)。半角 1・全角 2。PC-98 の 2 バイト半角文字は 1。 */
export function charWidth(ch: string): number {
  const cp = ch.codePointAt(0)!;
  if (cp < 0x80) return 1;
  if (cp >= 0xff61 && cp <= 0xff9f) return 1;
  if (cp >= PUA_BASE && cp <= PUA_BASE + (PC98_HI - PC98_LO)) return 1;
  return 2;
}

export function strWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch);
  return w;
}

export function strByteLength(s: string): number {
  let n = 0;
  for (const ch of s) n += byteLength(ch);
  return n;
}

/** PUA に退避した PC-98 文字を表示用のグリフにする (半角罫線など)。なければ undefined。 */
export function pc98HalfGlyph(ch: string): string | undefined {
  const cp = ch.codePointAt(0)!;
  if (cp < PUA_BASE || cp > PUA_BASE + (PC98_HI - PC98_LO)) return undefined;
  const code = PC98_LO + (cp - PUA_BASE);
  if (code >= 0x8643 && code <= 0x868f) {
    // 0x8643 から数えて n 番目 (下位バイト 0x7F は欠番) -> U+2500 + n
    let n = 0;
    for (let c = 0x8643; c < code; c++) if ((c & 0xff) !== 0x7f) n++;
    if (n < 0x4c) return String.fromCharCode(0x2500 + n);
  }
  return undefined;
}

/** SJIS テキストファイルを読む: ^Z 以降を捨て、CRLF を LF にする。 */
export function decodeSjisText(bytes: Uint8Array): string {
  let end = bytes.indexOf(0x1a);
  if (end < 0) end = bytes.length;
  return decodeSjis(bytes.subarray(0, end)).replace(/\r\n?/g, "\n");
}
