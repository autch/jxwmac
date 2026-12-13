#!/usr/bin/env python3
"""JSDOC のマクロ (SJIS) で使われている組込命令/関数を集計する。

  python3 tools/analyze_corpus.py JSDOC docs/research/keywords.tsv docs/research/funchelp.tsv > docs/research/usage.tsv

名前照合は NFKC 正規化 + 小文字化 (原典に全角カナ名・全角記号の表記揺れがあるため)。
PC-98 固有の 0x85xx/0x86xx は U+FFFD 扱い (識別子判定には影響しない)。
"""
import collections, glob, os, re, sys, unicodedata

N = lambda s: unicodedata.normalize("NFKC", s).lower()
src_dir, kw_tsv, fh_tsv = sys.argv[1:4]

kw, names = {}, {}
for l in open(kw_tsv, encoding="utf-8").read().splitlines()[1:]:
    c, en, ja, _ = l.split("\t")
    names[c] = (en, ja)
    for n in (en + "," + ja).split(","):
        if n:
            kw[N(n)] = c
cat = {l.split("\t")[0]: l.split("\t")[1] for l in open(fh_tsv, encoding="utf-8").read().splitlines()[1:]}

ID = r"[A-Za-z_぀-ヿ一-鿿｡-ﾟ０-ｚ][A-Za-z0-9_぀-ヿ一-鿿｡-ﾟ０-ｚ]*\??"
used, files = collections.Counter(), collections.defaultdict(set)
for path in sorted(glob.glob(os.path.join(src_dir, "*.TXT"))):
    fn = os.path.basename(path)
    text = open(path, "rb").read().rstrip(b"\x1a").decode("cp932", "replace").replace("\r\n", "\n")
    lines = []
    for line in text.split("\n"):
        line = unicodedata.normalize("NFKC", line)
        out, i, q = "", 0, None
        while i < len(line):
            ch = line[i]
            if q:
                if ch == q:
                    q = None
                i += 1
                continue
            if ch in "\"'”":
                q = '"' if ch == "”" else ch
                out += ' "" '
                i += 1
                continue
            if line[i:i + 2] == "!!" or re.match(r"(?i)rem\b", line[i:]) and (i == 0 or line[i - 1].isspace()):
                break
            out += ch
            i += 1
        lines.append(out)
    code = "\n".join(lines)
    for m in re.finditer(r"(?<![$%.A-Za-z0-9_぀-ヿ一-鿿｡-ﾟ])(" + ID + ")", code):
        c = kw.get(N(m.group(1)))
        if c:
            used[c] += 1
            files[c].add(fn)

print("code\tenglish\tjapanese\tcategory\toccurrences\tfiles")
for c, n in used.most_common():
    print(f"{c}\t{names[c][0]}\t{names[c][1]}\t{'予約語' if c[0] == 'R' else cat.get(c, '(ヘルプ無)')}\t{n}\t{len(files[c])}")
