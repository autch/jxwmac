#!/usr/bin/env python3
"""一太郎 Ver.5 (DOS) のインストールディレクトリからマクロ関連の表を抽出する。

入力ファイルは読み取りのみ。出力は TSV (UTF-8)。

  python3 tools/extract_tables.py TARO5 docs/research

出力:
  keywords.tsv  JXW.JEX 内のキーワード表 (予約語・組込関数・コマンドの英名/和名とコード)
  funchelp.tsv  JXW_FHL.TBL の関数ヘルプ (分類・書式・説明)
  errors.tsv    JXW.JEX 内のマクロ実行時エラーメッセージ (出現順)
"""
import re
import struct
import sys
from collections import OrderedDict
from pathlib import Path


def extract_keywords(jex: bytes):
    """キーワード表: 名前NUL + レコード。
    予約語は 3 バイト (id, 0x01, 0xff)、それ以外は 5 バイト (code_lo, code_hi, b2, b3, 0x00)。
    code_hi は関数の分類 (0x00..0x24=値を返す関数, 0x80..=手続き, 0x90..=編集コマンド等)。
    同じコードを持つ英名と和名 (半角カナ) は別名。"""
    start = jex.find(b"Abs\0\x00\x01\x01")
    if start < 0:
        raise SystemExit("keyword table not found")
    entries = []
    i = start
    while True:
        j = jex.find(b"\0", i)
        raw = jex[i:j]
        if not raw or len(raw) > 48:
            break
        try:
            name = raw.decode("cp932")
        except UnicodeDecodeError:
            break
        if not name.isprintable() or name[0].isdigit():
            break
        if jex[j + 3] == 0xFF:
            rec = jex[j + 1:j + 4]
            i = j + 4
        else:
            rec = jex[j + 1:j + 6]
            i = j + 6
        entries.append((name, rec))
    by = OrderedDict()
    for name, rec in entries:
        if len(rec) == 3:
            code = "R%02x" % rec[0]
        else:
            code = "%02x%02x" % (rec[1], rec[0])
        d = by.setdefault(code, {"en": [], "ja": [], "rec": rec})
        d["ja" if re.search(r"[^\x00-\x7f]", name) else "en"].append(name)
    rows = ["code\tenglish\tjapanese\trecord"]
    for code in sorted(by):
        d = by[code]
        rows.append("%s\t%s\t%s\t%s" % (code, ",".join(d["en"]), ",".join(d["ja"]), d["rec"].hex(" ")))
    return rows


def extract_funchelp(fhl: bytes):
    """JXW_FHL.TBL: 0x100 から 0x40 バイト単位の分類名、
    0x8c0 から 16 バイトの索引 (code, 分類番号, 本文offset, 本文長, 書式長, 名前offset, 英名長(1B), 和名長(1B))。
    本文の直後に書式 (引数並び) が続く。名前は名前プールに連結して格納。"""
    hdr = struct.unpack("<8I", fhl[0xB0:0xD0])
    name_pool = hdr[4]
    idx_off, idx_len = struct.unpack("<II", fhl[0x90:0x98])
    cats = [fhl[k:k + 0x40].split(b"\0")[0].decode("cp932") for k in range(0x100, idx_off, 0x40)]
    rows = ["code\tcategory\tname\tjapanese\tsyntax\thelp"]
    for k in range(idx_off, idx_off + idx_len, 16):
        code, cat, off, tl, sl, no, le, lj = struct.unpack("<HHIHHHBB", fhl[k:k + 16])
        p = name_pool + no
        name = fhl[p:p + le].decode("cp932", "replace")
        jname = fhl[p + le:p + le + lj].decode("cp932", "replace")
        txt = fhl[off:off + tl].decode("cp932", "replace")
        syn = fhl[off + tl:off + tl + sl].decode("cp932", "replace")
        txt = re.sub(r"\\J\d\d", "", txt)  # 字下げ等の表示制御
        txt = re.sub(r"\\[KHM]", "", txt)
        txt = re.sub(r"\s+", " ", txt).strip()
        rows.append(f"{code:04x}\t{cats[cat - 1]}\t{name}\t{jname}\t{name}({syn})\t{txt}")
    return rows


def extract_errors(jex: bytes):
    """エラー表: (u16 エラー番号, メッセージ NUL) の繰り返し。番号は ErrorCode の値と推定。"""
    first = "メモリが足りません".encode("cp932")
    i = jex.find(first) - 2
    rows = ["code\tmessage"]
    while True:
        (num,) = struct.unpack("<H", jex[i:i + 2])
        j = jex.find(b"\0", i + 2)
        try:
            msg = jex[i + 2:j].decode("cp932")
        except UnicodeDecodeError:
            break
        if not msg or not msg.isprintable() or len(msg) > 60:
            break
        rows.append(f"{num}\t{msg}")
        i = j + 1
    return rows


def main():
    src = Path(sys.argv[1] if len(sys.argv) > 1 else "TARO5")
    dst = Path(sys.argv[2] if len(sys.argv) > 2 else "docs/research")
    dst.mkdir(parents=True, exist_ok=True)
    jex = (src / "JXW.JEX").read_bytes()
    fhl = (src / "JXW_FHL.TBL").read_bytes()
    for fname, rows in [("keywords.tsv", extract_keywords(jex)),
                        ("funchelp.tsv", extract_funchelp(fhl)),
                        ("errors.tsv", extract_errors(jex))]:
        (dst / fname).write_text("\n".join(rows) + "\n", encoding="utf-8")
        print(fname, len(rows) - 1)


if __name__ == "__main__":
    main()
