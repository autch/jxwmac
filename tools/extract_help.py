#!/usr/bin/env python3
"""一太郎 Ver.5 (DOS) のヘルプ (JXW_HLP.TBL) を展開する。

入力ファイルは読み取りのみ。利用者が持っている実物のファイルから、手元に展開するためのもの。
展開した内容はジャストシステムの著作物なので、git には入れない (docs/research/help/ は .gitignore 済み)。

  python3 tools/extract_help.py TARO5/JXW_HLP.TBL docs/research/help

出力:
  NNNN.bin  項目ごとの展開結果 (NNNN は項目番号、16 進)
  NNNN.txt  そこから取り出した SJIS の文字列 (UTF-8、1 行に 1 つ)
  index.tsv 項目番号・ファイル上の位置・展開後の大きさ・先頭の文字列

ファイルの形式 (データから割り出したもの):
  - 先頭 0x40 バイトは "HTB" の署名とファイル名などの見出し。続いて索引の表がある
  - 項目のレコードは「項目番号 u16, 位置 u32, u16, u16」の 10 バイト。位置が項目の先頭を指す
  - 項目の先頭: 項目番号 u16, 大きさ u32, u16 x 5, 追加の長さ n u16, 追加 n バイト,
    圧縮後の大きさ u32, 1 u16, 展開後の大きさ u32, 圧縮データ
  - 圧縮データは、項目ごとのハフマン符号 (1 バイトを 1 記号とする)。
    1. 木の形: 上位ビットから読み、1 なら子へ下りる (左の子が先)、0 なら葉。
       葉のあとは、右の子がまだない節まで戻る。根まで戻ったら終わり
    2. バイト境界にそろえて、葉の数だけ記号のバイトが葉の順に並ぶ
    3. 符号: 上位ビットから読み、1 なら左、0 なら右へたどる
"""
import re
import struct
import sys
from pathlib import Path


def find_items(d: bytes) -> list[int]:
    """項目のレコード表を探し、各項目の先頭位置を返す (位置の昇順)。"""
    n = len(d)

    def rec_ok(p: int) -> bool:
        if p < 0x40 or p + 10 > n:
            return False
        off = struct.unpack_from("<I", d, p + 2)[0]
        if not (0x1000 <= off < n):
            return False
        rid = struct.unpack_from("<H", d, p)[0]
        return struct.unpack_from("<H", d, off)[0] == rid

    # レコード表は索引の後ろにある。項目番号と、位置の先の項目番号が一致する並びを探す
    best: list[int] = []
    for start in range(0x40, min(n, 0x20000), 2):
        if not rec_ok(start):
            continue
        p = start
        offs = []
        while rec_ok(p):
            offs.append(struct.unpack_from("<I", d, p + 2)[0])
            p += 10
        if len(offs) > len(best):
            best = offs
    if not best:
        raise SystemExit("item table not found")
    return sorted(set(best))


def parse_header(d: bytes, o: int):
    rid, size = struct.unpack_from("<HI", d, o)
    extra = struct.unpack_from("<H", d, o + 16)[0]
    p = o + 18 + extra
    csize, nblocks, usize = struct.unpack_from("<IHI", d, p)
    return rid, size, csize, nblocks, usize, p + 10


def bits_of(b: bytes) -> str:
    return bin(int.from_bytes(b, "big"))[2:].zfill(len(b) * 8) if b else ""


def decode(d: bytes, start: int, csize: int, usize: int) -> bytes:
    bits = bits_of(d[start : start + csize])
    # 木: left[i], right[i], leaf[i] (葉なら記号の番号, 節なら -1)
    left, right, parent, leaf = [-1], [-1], [-1], [-1]
    cur, i, nleaves = 0, 0, 0
    while True:
        b = bits[i]
        i += 1
        if b == "1":
            k = len(left)
            left.append(-1), right.append(-1), parent.append(cur), leaf.append(-1)
            if left[cur] < 0:
                left[cur] = k
            else:
                right[cur] = k
            cur = k
            continue
        leaf[cur] = nleaves
        nleaves += 1
        while True:
            par = parent[cur]
            if par < 0:
                break
            cur = par
            if right[cur] < 0:
                break
        if parent[cur] < 0 and right[cur] >= 0:
            break
    i = (i + 7) // 8 * 8
    p = i // 8
    syms = d[start + p : start + p + nleaves]
    i += nleaves * 8
    out = bytearray()
    while len(out) < usize:
        n = 0
        while leaf[n] < 0:
            n = left[n] if bits[i] == "1" else right[n]
            i += 1
        out.append(syms[leaf[n]])
    return bytes(out)


SJIS_RUN = re.compile(rb"(?:[\x81-\x9f\xe0-\xfc][\x40-\x7e\x80-\xfc]|[\x20-\x7e\xa1-\xdf]){2,}")


def strings(b: bytes) -> list[str]:
    out = []
    for m in SJIS_RUN.finditer(b):
        s = m.group(0).decode("cp932", "replace")
        if any(not c.isascii() for c in s) or len(s) >= 4:
            out.append(s)
    return out


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    src, dst = Path(sys.argv[1]), Path(sys.argv[2])
    d = src.read_bytes()
    if not d.startswith(b"HTB\0"):
        raise SystemExit(f"{src}: not a help table")
    dst.mkdir(parents=True, exist_ok=True)
    items = find_items(d)
    # 表に載っていない最初の項目は、最初の項目の直前にある (大きさから逆算する)
    first = items[0]
    for o in range(0x40, first):
        try:
            rid, size, csize, nb, usize, s = parse_header(d, o)
        except struct.error:
            continue
        if o + 16 + size == first:
            items.insert(0, o)
            break
    index = []
    for o in items:
        rid, size, csize, nb, usize, s = parse_header(d, o)
        body = decode(d, s, csize, usize)
        (dst / f"{rid:04x}.bin").write_bytes(body)
        ss = strings(body)
        (dst / f"{rid:04x}.txt").write_text("\n".join(ss) + "\n", encoding="utf-8")
        index.append(f"{rid:04x}\t{o:#x}\t{usize}\t{ss[0] if ss else ''}")
    (dst / "index.tsv").write_text("item\toffset\tsize\tfirst\n" + "\n".join(index) + "\n", encoding="utf-8")
    print(f"{len(items)} items -> {dst}")


if __name__ == "__main__":
    main()
