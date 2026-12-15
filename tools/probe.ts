// 確認用マクロ (probes/PROBE*.TXT) をこの処理系で実行し、ログを出す。
// 一太郎 (実機またはエミュレータ) のログを渡すと、項目ごとに並べて違うものを示す。
//
//   node tools/probe.ts                      この処理系のログを表示する
//   node tools/probe.ts PROBE.LOG PROBE2.LOG 一太郎のログと比べる (SJIS でも UTF-8 でもよい)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MemoryFileSystem } from "../src/core/memfs.ts";
import { decodeSjisText } from "../src/core/sjis.ts";
import { runSource } from "../test/helpers/run.ts";

const PROBES = fileURLToPath(new URL("../probes/", import.meta.url));

/** 確認用マクロを最後まで実行してログを返す。PROBE2・PROBE4 は止まるたびに実行し直す。 */
export async function runProbe(name: string): Promise<string> {
  const fs = new MemoryFileSystem();
  let t = Date.UTC(2026, 11, 14, 3, 0, 0);
  // 速さの項目 (S01) は時計が進まないと終わらないので、呼ぶたびに少し進める
  const clock = () => new Date((t += 3));
  const src = decodeSjisText(readFileSync(PROBES + `${name}.TXT`));
  let log = "";
  for (let run = 0; run < 50; run++) {
    try {
      await runSource(src, () => {}, { fs, clock });
    } catch {
      // 止まった項目は、次の実行で飛ばされる
    }
    log = decodeSjisText(fs.get(`A:\\${name}.LOG`) ?? new Uint8Array());
    if (/^END\s*$/m.test(log)) break;
  }
  return log;
}

type Item = { id: string; what: string; result: string };

/** ログを項目に分ける。止まった項目 (TRY の後に結果がない) は「(止まった)」にする。 */
export function parseLog(log: string): Map<string, Item> {
  const items = new Map<string, Item>();
  let tried: string | null = null;
  const halted = () => {
    if (tried && !items.has(tried)) items.set(tried, { id: tried, what: "", result: "(止まった)" });
  };
  for (const ln of log.split(/\r?\n/)) {
    // PROBE2 は「TRY 番号」、PROBE4 は「TRY 番号 項目」
    const t = /^TRY (\d+)(?: (\S+))?/.exec(ln);
    if (t) {
      halted();
      tried = t[2] ?? `X${t[1].padStart(2, "0")}`;
      continue;
    }
    const m = /^([A-Z]\d+[a-z]?) \| (.*) \| (.*)$/.exec(ln);
    if (m) items.set(m[1], { id: m[1], what: m[2], result: m[3] });
  }
  halted();
  return items;
}

/** 一太郎のログとこの処理系のログで、結果が違う項目 (片方にしかない項目を含む)。 */
export function differing(theirs: Map<string, Item>, mine: Map<string, Item>): string[] {
  const ids = [...new Set([...theirs.keys(), ...mine.keys()])].sort();
  return ids.filter((id) => theirs.get(id)?.result !== mine.get(id)?.result || !theirs.has(id) || !mine.has(id));
}

export function readText(path: string): string {
  const b = readFileSync(path);
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  try {
    return utf8.decode(b);
  } catch {
    return decodeSjisText(b);
  }
}

async function main(): Promise<void> {
  const real = process.argv.slice(2);
  // PROBE5・PROBE7 は読み込みでエラーになるかを確かめるマクロで、ログは出ない
  const names = ["PROBE", "PROBE2", "PROBE3", "PROBE4", "PROBE6", "PROBE8", "PROBE10"];
  if (real.length === 0) {
    for (const n of names) process.stdout.write(await runProbe(n));
    return;
  }
  let same = 0;
  let diff = 0;
  for (let i = 0; i < real.length; i++) {
    // ログのファイル名 (PROBE3.LOG など) から、どのマクロのログかを決める
    const base = real[i].replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "").toUpperCase();
    // PROBE4-REAL.LOG のように後ろに何か付いていてもよい (数字が続くものは別のマクロ)
    const name =
      names.filter((n) => base.startsWith(n) && !/^\d/.test(base.slice(n.length))).sort((a, b) => b.length - a.length)[0] ??
      names[i] ??
      names[0];
    const mine = parseLog(await runProbe(name));
    const theirs = parseLog(readText(real[i]));
    const bad = new Set(differing(theirs, mine));
    const ids = [...new Set([...theirs.keys(), ...mine.keys()])].sort();
    for (const id of ids) {
      const a = theirs.get(id);
      const b = mine.get(id);
      if (!bad.has(id)) {
        same++;
        continue;
      }
      diff++;
      console.log(`${id} ${b?.what || a?.what || ""}`);
      console.log(`  一太郎: ${a?.result ?? "(なし)"}`);
      console.log(`  jxwmac: ${b?.result ?? "(なし)"}`);
    }
  }
  console.log(`\n一致 ${same} 件、相違 ${diff} 件`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
