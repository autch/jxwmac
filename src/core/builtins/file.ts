// ファイル操作の組込関数。ファイルの内容は SJIS で読み書きする。

import type { Arg } from "../ast.ts";
import { PRError } from "../errors.ts";
import { DosPath, type FileTable } from "../fs.ts";
import type { Interp } from "../interp.ts";
import { decodeSjis, encodeSjis } from "../sjis.ts";
import { PRArray, formatNumber, toStr, type Value } from "../values.ts";
import { def, defLazy, int, req, str, type Registry } from "./util.ts";

function files(ip: Interp): FileTable {
  const f = ip.session.files;
  if (!f) throw new PRError(310, "ファイルシステムがありません");
  return f;
}

function fsys(ip: Interp) {
  const f = ip.session.fs;
  if (!f) throw new PRError(310, "ファイルシステムがありません");
  return f;
}

/** Input で読んだデータ: 数値として読めれば数値。 */
function fieldValue(s: string, quoted: boolean): Value {
  if (!quoted && /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return Number(s);
  return s;
}

/** Print 用: 文字列は "…" でくくる。 */
function printForm(v: Value): string {
  if (v instanceof PRArray) throw new PRError(212, "配列は書き込めません");
  if (typeof v === "string") return `"${v}"`;
  if (typeof v === "number") return formatNumber(v);
  return toStr(v);
}

async function fileNo(ip: Interp, args: Arg[]): Promise<number> {
  const e = args[0]?.expr;
  if (!e) throw new PRError(211);
  return Math.trunc(Number(await ip.eval(e)));
}

const CRLF = new Uint8Array([0x0d, 0x0a]);

export function registerFile(reg: Registry): void {
  def(reg, "Open", (ip, a) => {
    files(ip).open(int(a, 0), str(a, 1), str(a, 2, "OUTIN"));
    return null;
  });
  def(reg, "Create", (ip, a) => {
    files(ip).create(int(a, 0), str(a, 1), str(a, 2, ""));
    return null;
  });
  def(reg, "Close", (ip, a) => {
    files(ip).close(int(a, 0));
    return null;
  });
  def(reg, "Missing", (ip, a) => files(ip).isMissing(int(a, 0)));
  def(reg, "Ask", (ip, a) => files(ip).info(int(a, 0), str(a, 1)));
  def(reg, "Seek", (ip, a) => {
    const n = int(a, 0);
    const pos = req(a, 1);
    const ft = files(ip);
    if (typeof pos === "string") {
      if (pos.toUpperCase() === "BEGIN") ft.seek(n, 0);
      else if (pos.toUpperCase() === "END") ft.seekEnd(n);
      else throw new PRError(214, pos);
    } else if (str(a, 2, "").toUpperCase() === "LINES") {
      ft.seek(n, 0);
      for (let i = 1; i < int(a, 1); i++) if (ft.readLine(n) === null) break;
    } else {
      ft.seek(n, int(a, 1) - 1);
    }
    return null;
  });

  defLazy(reg, "LineInput", async (ip, args) => {
    const n = await fileNo(ip, args);
    const ft = files(ip);
    for (const a of args.slice(1)) {
      if (!a.expr) continue;
      const line = ft.readLine(n);
      const r = await ip.ref(a.expr);
      if (line === null) {
        r.set(null);
        break;
      }
      r.set(decodeSjis(line));
    }
    return null;
  });
  defLazy(reg, "Input", async (ip, args) => {
    const n = await fileNo(ip, args);
    const ft = files(ip);
    for (const a of args.slice(1)) {
      if (!a.expr) continue;
      const before = ft.info(n, "POINTER") as number;
      const f = ft.readField(n);
      const r = await ip.ref(a.expr);
      if (f === null) {
        r.set(null);
        break;
      }
      const s = decodeSjis(f);
      void before;
      r.set(fieldValue(s, false));
    }
    return null;
  });
  defLazy(reg, "MatInput", async (ip, args) => {
    const n = await fileNo(ip, args);
    const ft = files(ip);
    for (const a of args.slice(1)) {
      if (!a.expr) continue;
      const line = ft.readLine(n);
      const r = await ip.ref(a.expr);
      if (line === null) {
        r.set(null);
        break;
      }
      const parts = splitCsv(decodeSjis(line));
      r.set(PRArray.from(parts.map((p) => fieldValue(p.s, p.q))));
    }
    return null;
  });
  defLazy(reg, "Read", async (ip, args) => {
    const n = await fileNo(ip, args);
    const e = args[1]?.expr;
    if (!e) throw new PRError(211);
    const count = Math.trunc(Number(await ip.eval(e)));
    const ft = files(ip);
    for (const a of args.slice(2)) {
      if (!a.expr) continue;
      const b = ft.readBytes(n, count);
      const r = await ip.ref(a.expr);
      if (b === null) {
        r.set(null);
        break;
      }
      r.set(decodeSjis(b));
    }
    return null;
  });

  def(reg, "LinePrint", (ip, a) => {
    const n = int(a, 0);
    const ft = files(ip);
    for (let i = 1; i < a.length; i++) {
      const v = a[i] ?? null;
      if (v instanceof PRArray) throw new PRError(212, "配列は書き込めません");
      ft.write(n, encodeSjis(toStr(v)));
      ft.write(n, CRLF);
    }
    return null;
  });
  def(reg, "Print", (ip, a) => {
    const n = int(a, 0);
    const parts: string[] = [];
    for (let i = 1; i < a.length; i++) parts.push(printForm(a[i] ?? null));
    const ft = files(ip);
    ft.write(n, encodeSjis(parts.join(",")));
    ft.write(n, CRLF);
    return null;
  });
  def(reg, "MatPrint", (ip, a) => {
    const n = int(a, 0);
    const ft = files(ip);
    const emit = (v: Value): void => {
      if (!(v instanceof PRArray)) {
        ft.write(n, encodeSjis(printForm(v)));
        ft.write(n, CRLF);
        return;
      }
      const vs = v.values();
      if (vs.some((x) => x instanceof PRArray)) {
        vs.forEach(emit);
        return;
      }
      ft.write(n, encodeSjis(vs.map(printForm).join(",")));
      ft.write(n, CRLF);
    };
    for (let i = 1; i < a.length; i++) emit(a[i] ?? null);
    return null;
  });
  def(reg, "Write", (ip, a) => {
    const n = int(a, 0);
    const m = int(a, 1);
    const ft = files(ip);
    for (let i = 2; i < a.length; i++) {
      const b = encodeSjis(toStr(a[i] ?? null));
      const out = new Uint8Array(m).fill(0x20);
      out.set(b.subarray(0, m));
      ft.write(n, out);
    }
    return null;
  });

  def(reg, "ExistFile", (ip, a) => {
    const p = str(a, 0);
    if (p.trim() === "") return false;
    try {
      return fsys(ip).stat(ip.session.dos.resolve(p)) !== null;
    } catch {
      return false;
    }
  });
  def(reg, "DeleteFile", (ip, a) => {
    try {
      const p = ip.session.dos.resolve(str(a, 0));
      const st = fsys(ip).stat(p);
      if (!st || st.isDir) return false;
      fsys(ip).remove(p);
      return true;
    } catch {
      return false;
    }
  });
  def(reg, "MoveFile", (ip, a) => {
    try {
      const from = ip.session.dos.resolve(str(a, 0));
      const to = ip.session.dos.resolve(str(a, 1));
      if (from.slice(0, 2) !== to.slice(0, 2)) return false;
      if (fsys(ip).stat(to)) return false;
      fsys(ip).rename(from, to);
      return true;
    } catch {
      return false;
    }
  });
  def(reg, "BreakDownPath", (_ip, a) => {
    const p = str(a, 0).replace(/\//g, "\\");
    const { drive, dir, file } = DosPath.split(p);
    return PRArray.fromRecord({ DRIVE: drive, DIRECTORY: dir, FILE: file });
  });
}

function splitCsv(line: string): { s: string; q: boolean }[] {
  const out: { s: string; q: boolean }[] = [];
  let i = 0;
  while (i <= line.length) {
    while (line[i] === " " || line[i] === "\t") i++;
    if (line[i] === '"') {
      const e = line.indexOf('"', i + 1);
      const end = e < 0 ? line.length : e;
      out.push({ s: line.slice(i + 1, end), q: true });
      i = end + 1;
      const c = line.indexOf(",", i);
      i = c < 0 ? line.length + 1 : c + 1;
    } else {
      const c = line.indexOf(",", i);
      const end = c < 0 ? line.length : c;
      out.push({ s: line.slice(i, end).trim(), q: false });
      i = end + 1;
    }
  }
  return out;
}
