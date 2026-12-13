// 名前の照合キー。PlayRite は大文字小文字・全角半角を区別しない
// (原典に `範囲モード` / `範囲ﾓｰﾄﾞ`、`CreateStaticstring` などの表記揺れがある)。

export function nameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase();
}

/** 文字列リテラルの外側で、全角の ASCII 記号・英数字・空白を半角にする。 */
export function normalizeCodeChar(ch: string): string {
  const cp = ch.codePointAt(0)!;
  if (cp >= 0xff01 && cp <= 0xff5e) return String.fromCharCode(cp - 0xfee0);
  if (cp === 0x3000) return " ";
  if (cp === 0x201c || cp === 0x201d) return '"'; // “ ” (SOUMU.TXT・BUGS.TXT で引用符に使われている)
  if (cp === 0x3001) return ","; // 、 (SOUMU.TXT・TENSAKUU.TXT で引数の区切りに使われている)
  return ch;
}

export function isIdentStart(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || cp === 0x5f) return true;
  if (cp >= 0xff66 && cp <= 0xff9f) return true; // 半角カナ (ｦ..ﾟ)
  if (cp === 0x3005 || cp === 0x3006) return true; // 々 〆
  if (cp >= 0x3040 && cp <= 0x30ff) return true; // かな・カナ・ー・・
  if (cp >= 0x3400 && cp <= 0x9fff) return true; // 漢字
  if (cp >= 0xf900 && cp <= 0xfaff) return true;
  if (cp >= 0x0391 && cp <= 0x03c9) return true; // ギリシャ文字
  if (cp >= 0x0410 && cp <= 0x044f) return true; // キリル文字
  if (cp >= 0xff10 && cp <= 0xff5a) return true; // 全角英数 (通常は正規化済み)
  return false;
}

export function isIdentPart(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  if (cp >= 0x30 && cp <= 0x39) return true;
  return isIdentStart(ch);
}
