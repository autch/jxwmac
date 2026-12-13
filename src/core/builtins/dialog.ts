// メッセージ・簡易ダイアログ・ユーザーダイアログ・メニュー・キー入力の組込関数。
// 簡易ダイアログ (Alert・InputString など) は、ホストの汎用ダイアログ (showDialog / showMenu) の上に組み立てる。

import type { Arg } from "../ast.ts";
import { PRError } from "../errors.ts";
import type { Choice, Control, DialogSpec, KeyEvent, MenuSpec, Title } from "../host.ts";
import type { Interp } from "../interp.ts";
import { strWidth } from "../sjis.ts";
import { Handle, PRArray, compare, toInt, toNumber, toStr, type Value } from "../values.ts";
import { DosPath, wildcardMatch } from "../fs.ts";
import { arr, def, defLazy, int, num, optArr, req, str, type Registry } from "./util.ts";

type DialogState = {
  x: number;
  y: number;
  w: number;
  h: number;
  controls: Control[];
  titles: Map<string, Title>;
  values: Map<string, Value>;
};

type MenuState = Omit<MenuSpec, "items"> & { items: MenuSpec["items"] };

const CANCEL = () => new PRError(201);

function dialogOf(v: Value | undefined): DialogState {
  if (!(v instanceof Handle) || v.kind !== "dialog") throw new PRError(212, "ダイアログ変数ではありません");
  return v.data as DialogState;
}

function menuOf(v: Value | undefined): MenuState {
  if (!(v instanceof Handle) || v.kind !== "menu") throw new PRError(212, "メニュー変数ではありません");
  return v.data as MenuState;
}

/** {{"項目名","頭文字"}, …} または {"項目名", …} */
function choices(a: PRArray): Choice[] {
  return a.values().map((v) => {
    if (v instanceof PRArray) {
      const vs = v.values();
      return { label: toStr(vs[0] ?? ""), accel: toStr(vs[1] ?? "") };
    }
    return { label: toStr(v), accel: "" };
  });
}

/** リストボックスの項目。sort: 1=添字順 2=値順、order: 1=昇順 2=降順。 */
function listItems(a: PRArray, sort: number, order: number): { key: Value; label: string }[] {
  const items = a.entries().map(([k, v]) => ({ key: k as Value, label: toStr(v) }));
  if (sort === 2) items.sort((x, y) => compare(x.label, y.label));
  else items.sort((x, y) => compare(x.key, y.key));
  if (order === 2) items.reverse();
  return items;
}

async function refArg(ip: Interp, args: Arg[], i: number) {
  const e = args[i]?.expr;
  if (!e) throw new PRError(211);
  return ip.ref(e);
}

function findControl(d: DialogState, name: string): Control {
  const c = d.controls.find((c) => c.name === name);
  if (!c) throw new PRError(404, name);
  return c;
}

function addControl(d: DialogState, c: Control): void {
  if (d.controls.length >= 64) throw new PRError(401);
  const i = d.controls.findIndex((x) => x.name === c.name);
  if (i >= 0) d.controls[i] = c;
  else d.controls.push(c);
}

async function show(ip: Interp, spec: DialogSpec): Promise<Map<string, Value>> {
  ip.session.refresh();
  const r = await ip.host.showDialog(spec);
  if (!r) throw CANCEL();
  return r;
}

function specOf(ip: Interp, d: DialogState): DialogSpec {
  const controls = d.controls.map((c) => {
    const t = d.titles.get(c.name);
    const v = d.values.get(c.name);
    const out = { ...c } as Control;
    if (t) (out as { title?: Title }).title = t;
    if (v !== undefined) applyValue(out, v);
    return out;
  });
  return {
    x: d.x,
    y: d.y,
    w: Math.min(d.w, ip.host.cols - 2),
    h: Math.min(d.h, ip.host.docRows),
    controls,
    disabled: new Set(),
  };
}

function applyValue(c: Control, v: Value): void {
  switch (c.type) {
    case "text":
      c.value = toStr(v);
      break;
    case "number":
    case "float":
      c.value = toNumber(v);
      break;
    case "radio":
    case "check":
    case "list":
      c.value = toInt(v);
      break;
    case "static":
      c.text = toStr(v);
      break;
  }
}

/** 簡易ダイアログを画面の中央下寄りに置くための位置 (x, y はダイアログの左下、下から数える)。 */
function centered(ip: Interp, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const cols = ip.host.cols;
  const x = Math.max(1, Math.floor((cols - w - 2) / 2) + 1);
  const y = Math.max(1, Math.floor((ip.host.docRows - h) / 2));
  return { x, y, w, h };
}

export function keyValue(k: KeyEvent, form: number): Value {
  if (form === 2) return k.key;
  if (form === 3) {
    return PRArray.fromRecord({
      CODE: k.code & 0xff,
      KIND: k.kind,
      SHIFT: k.shift ? 1 : 0,
      CTRL: k.ctrl ? 1 : 0,
    });
  }
  return k.code;
}

export function registerDialog(reg: Registry): void {
  // ---- メッセージ ----
  def(reg, ["Message", "ﾒｯｾｰｼﾞ"], async (ip, a) => {
    ip.session.refresh();
    await ip.host.message(str(a, 0), int(a, 1, 1) === 0 ? 2000 : null);
    return null;
  });
  def(reg, "Guidance", (ip, a) => {
    ip.session.guidance = str(a, 0, "");
    ip.session.refresh();
    return null;
  });
  def(reg, "CommandGuidance", (ip, a) => {
    ip.session.commandGuidance = str(a, 0, "");
    ip.session.refresh();
    return null;
  });
  def(reg, ["Alert", "確認ﾒｯｾｰｼﾞ"], async (ip, a) => {
    const msg = str(a, 0);
    const items = optArr(a, 2);
    const ch = items
      ? choices(items)
      : [
          { label: "はい", accel: "Y/ﾊ" },
          { label: "いいえ", accel: "N/ｲ" },
        ];
    const lines = msg.split(/\r?\n/);
    const btnW = ch.reduce((s, c) => s + strWidth(c.label) + 6, 0);
    const w = Math.max(...lines.map(strWidth), btnW) + 2;
    const h = lines.length + 2;
    const controls: Control[] = lines.map((t, i) => ({ type: "static", name: `m${i}`, x: 2, y: i + 1, text: t }));
    let x = Math.max(2, Math.floor((w - btnW) / 2) + 1);
    ch.forEach((c, i) => {
      controls.push({ type: "button", name: `b${i + 1}`, x, y: h, label: c.label, accel: c.accel, number: i + 1 });
      x += strWidth(c.label) + 6;
    });
    const r = await show(ip, { ...centered(ip, w, h), controls, disabled: new Set() });
    for (let i = 1; i <= ch.length; i++) if (r.get(`b${i}`)) return i;
    return 1;
  });

  // ---- 簡易ダイアログ ----
  def(reg, ["InputString", "文字入力"], async (ip, a) => {
    const title = str(a, 0, "");
    const maxLen = int(a, 2, 254);
    const len = int(a, 1, Math.min(maxLen, 70));
    const init = str(a, 3, "");
    const tw = strWidth(title);
    const w = Math.max(tw + len + 4, 20);
    const ctl: Control = {
      type: "text",
      name: "s",
      x: tw + 3,
      y: 1,
      width: len,
      maxLen,
      value: init,
      title: tw ? { x: 2, y: 1, text: title } : undefined,
    };
    const r = await show(ip, { ...centered(ip, w, 1), controls: [ctl], disabled: new Set() });
    return r.get("s") ?? "";
  });
  def(reg, ["InputNumber", "数値入力"], async (ip, a) => {
    const title = str(a, 0, "");
    const len = int(a, 1, 9);
    const lim = 10 ** len - 1;
    const min = num(a, 2, -Math.min(lim, 999999999));
    const max = num(a, 3, Math.min(lim, 999999999));
    const init = num(a, 4, min <= 0 && 0 <= max ? 0 : min);
    const tw = strWidth(title);
    const ctl: Control = {
      type: "number",
      name: "n",
      x: tw + 3,
      y: 1,
      width: len,
      min,
      max,
      value: init,
      title: tw ? { x: 2, y: 1, text: title } : undefined,
    };
    const r = await show(ip, { ...centered(ip, Math.max(tw + len + 6, 20), 1), controls: [ctl], disabled: new Set() });
    return r.get("n") ?? 0;
  });
  def(reg, ["SelectItem", "項目選択"], async (ip, a) => {
    const items = choices(arr(a, 0));
    const keys = arr(a, 0).keys();
    const spec: MenuSpec = {
      x: 0,
      y: 0,
      w: null,
      h: null,
      type: 1,
      title: str(a, 1, ""),
      items: items.map((c, i) => ({ label: c.label, accel: c.accel, number: i + 1, disabled: false })),
    };
    ip.session.refresh();
    const r = await ip.host.showMenu(spec);
    if (r === null) throw CANCEL();
    return keys[r - 1] ?? r;
  });
  const listDialog = async (ip: Interp, a: (Value | undefined)[], combo: boolean): Promise<Value> => {
    const items = listItems(arr(a, 0), int(a, 2, 1), int(a, 3, 1));
    const title = str(a, 1, "");
    const w = Math.min(ip.host.cols - 6, Math.max(20, strWidth(title) + 2, ...items.map((i) => strWidth(i.label) + 4)));
    const hList = Math.min(items.length, Math.max(3, ip.host.docRows - 8));
    const controls: Control[] = [];
    let y = 1;
    if (title) controls.push({ type: "static", name: "t", x: 2, y: y++, text: title });
    if (combo) controls.push({ type: "text", name: "s", x: 2, y: y++, width: w - 2, maxLen: 254, value: "" });
    controls.push({ type: "list", name: "l", x: 2, y, width: w - 2, height: hList, items, value: 1, link: combo ? "s" : undefined });
    const r = await show(ip, { ...centered(ip, w, y + hList - 1), controls, disabled: new Set() });
    if (combo) return r.get("s") ?? "";
    return r.get("l") ?? null;
  };
  def(reg, ["SelectListBox", "ﾘｽﾄ選択"], (ip, a) => listDialog(ip, a, false));
  def(reg, ["InputComboBox", "ｺﾝﾎﾞﾎﾞｯｸｽ入力"], (ip, a) => listDialog(ip, a, true));
  def(reg, ["InputFile", "ﾌｧｲﾙ名入力"], async (ip, a) => {
    const fs = ip.session.fs;
    if (!fs) throw new PRError(310);
    const dos = ip.session.dos;
    const dir = dos.resolve(str(a, 0, "") || ".");
    const pats = str(a, 1, "*.*").split(/\s+/).filter(Boolean);
    let entries: { name: string; isDir: boolean }[] = [];
    try {
      entries = fs.list(dir);
    } catch {
      entries = [];
    }
    const files = entries
      .filter((e) => !e.isDir && pats.some((p) => wildcardMatch(p, e.name)))
      .map((e) => e.name.toUpperCase());
    const prefix = dir.endsWith("\\") ? dir : dir + "\\";
    const title = `${prefix}${pats.join(" ")}`;
    const w = Math.min(ip.host.cols - 6, Math.max(40, strWidth(title) + 4));
    const hList = Math.min(Math.max(files.length, 1), Math.max(3, ip.host.docRows - 8));
    const controls: Control[] = [
      { type: "static", name: "t", x: 2, y: 1, text: title },
      { type: "text", name: "s", x: 2, y: 2, width: w - 2, maxLen: 64, value: "" },
      {
        type: "list",
        name: "l",
        x: 2,
        y: 3,
        width: w - 2,
        height: hList,
        items: files.map((f, i) => ({ key: i + 1, label: f })),
        value: 1,
        link: "s",
      },
    ];
    const r = await show(ip, { ...centered(ip, w, hList + 2), controls, disabled: new Set() });
    const name = toStr(r.get("s") ?? "").trim();
    if (!name) throw CANCEL();
    return DosPath.split(name).drive || name.startsWith("\\") ? dos.resolve(name).toUpperCase() : (prefix + name).toUpperCase();
  });

  // ---- ユーザーダイアログ ----
  defLazy(reg, "CreateDialog", async (ip, args) => {
    const r = await refArg(ip, args, 0);
    const d: DialogState = {
      x: 1,
      y: 1,
      w: ip.host.cols - 2,
      h: ip.host.docRows - 2,
      controls: [],
      titles: new Map(),
      values: new Map(),
    };
    r.set(new Handle("dialog", d));
    return null;
  });
  def(reg, "LocationDialog", (_ip, a) => {
    const d = dialogOf(a[0]);
    d.x = int(a, 1);
    d.y = int(a, 2);
    d.w = int(a, 3, d.w);
    d.h = int(a, 4, d.h);
    return null;
  });
  def(reg, "CreateStaticString", (_ip, a) => {
    addControl(dialogOf(a[0]), { type: "static", name: str(a, 1), x: int(a, 2), y: int(a, 3), text: str(a, 4) });
    return null;
  });
  def(reg, "CreateStaticLine", (_ip, a) => {
    addControl(dialogOf(a[0]), {
      type: "line",
      name: str(a, 1),
      x1: int(a, 2),
      y1: int(a, 3),
      x2: int(a, 4),
      y2: int(a, 5),
    });
    return null;
  });
  def(reg, "CreateTextField", (_ip, a) => {
    const width = int(a, 4);
    addControl(dialogOf(a[0]), {
      type: "text",
      name: str(a, 1),
      x: int(a, 2),
      y: int(a, 3),
      width,
      maxLen: int(a, 5, width),
      value: str(a, 6, ""),
    });
    return null;
  });
  def(reg, "CreateNumericField", (_ip, a) => {
    const width = int(a, 4, 9);
    const lim = Math.min(10 ** width - 1, 999999999);
    const min = num(a, 5, -Math.floor(lim / 10));
    const max = num(a, 6, lim);
    addControl(dialogOf(a[0]), {
      type: "number",
      name: str(a, 1),
      x: int(a, 2),
      y: int(a, 3),
      width,
      min,
      max,
      value: num(a, 7, min <= 0 && 0 <= max ? 0 : min),
    });
    return null;
  });
  def(reg, "CreateFloatingField", (_ip, a) => {
    addControl(dialogOf(a[0]), { type: "float", name: str(a, 1), x: int(a, 2), y: int(a, 3), value: num(a, 4, 0) });
    return null;
  });
  def(reg, "CreateRadioButton", (_ip, a) => {
    addControl(dialogOf(a[0]), {
      type: "radio",
      name: str(a, 1),
      x: int(a, 2),
      y: int(a, 3),
      items: choices(arr(a, 4)),
      vertical: int(a, 5, 1) === 2,
      value: int(a, 6, 1),
    });
    return null;
  });
  def(reg, "CreateCheckBox", (_ip, a) => {
    addControl(dialogOf(a[0]), {
      type: "check",
      name: str(a, 1),
      x: int(a, 2),
      y: int(a, 3),
      label: str(a, 4),
      value: int(a, 5, 0),
    });
    return null;
  });
  def(reg, "CreateListBox", (_ip, a) => {
    addControl(dialogOf(a[0]), {
      type: "list",
      name: str(a, 1),
      x: int(a, 2),
      y: int(a, 3),
      width: int(a, 4),
      height: int(a, 5),
      items: listItems(arr(a, 6), int(a, 7, 1), int(a, 8, 1)),
      value: 1,
    });
    return null;
  });
  def(reg, "CreatePushButton", (_ip, a) => {
    addControl(dialogOf(a[0]), {
      type: "button",
      name: str(a, 1),
      x: int(a, 2),
      y: int(a, 3),
      label: str(a, 4),
      accel: str(a, 5),
      number: int(a, 6),
    });
    return null;
  });
  def(reg, "LinkListBox", (_ip, a) => {
    const d = dialogOf(a[0]);
    const c = findControl(d, str(a, 1));
    if (c.type !== "list") throw new PRError(212, "リストボックスではありません");
    c.link = str(a, 2);
    return null;
  });
  def(reg, "SetControlTitle", (_ip, a) => {
    const d = dialogOf(a[0]);
    d.titles.set(str(a, 1), { x: int(a, 2), y: int(a, 3), text: str(a, 4) });
    return null;
  });
  def(reg, "SetControlValue", (_ip, a) => {
    const d = dialogOf(a[0]);
    d.values.set(str(a, 1), req(a, 2));
    return null;
  });
  defLazy(reg, "DeleteAfterShowDialog", async (ip, args) => {
    const r = await refArg(ip, args, 0);
    const d = dialogOf(r.get());
    const spec = specOf(ip, d);
    r.set(null);
    const res = await show(ip, spec);
    const out = new PRArray();
    for (const c of spec.controls) {
      if (c.type === "static" || c.type === "line") continue;
      out.set(c.name, res.get(c.name) ?? (c.type === "button" ? 0 : null));
    }
    return out;
  });

  // ---- メニュー ----
  defLazy(reg, "CreateMenu", async (ip, args) => {
    const r = await refArg(ip, args, 0);
    const m: MenuState = { x: 1, y: 1, w: null, h: null, type: 1, items: [] };
    r.set(new Handle("menu", m));
    return null;
  });
  def(reg, "LocationMenu", (_ip, a) => {
    const m = menuOf(a[0]);
    m.x = int(a, 1);
    m.y = int(a, 2);
    if (a[3] !== undefined) m.w = int(a, 3);
    if (a[4] !== undefined) m.h = int(a, 4);
    return null;
  });
  def(reg, "SetMenuType", (_ip, a) => {
    menuOf(a[0]).type = int(a, 1) === 2 ? 2 : 1;
    return null;
  });
  def(reg, "AddMenuItem", (_ip, a) => {
    const m = menuOf(a[0]);
    if (m.items.length >= 16) throw new PRError(402);
    m.items.push({ label: str(a, 1), accel: str(a, 2), number: int(a, 3), disabled: false });
    return null;
  });
  defLazy(reg, "DeleteAfterShowMenu", async (ip, args) => {
    const r = await refArg(ip, args, 0);
    const m = menuOf(r.get());
    r.set(null);
    if (m.items.length === 0) throw new PRError(404);
    ip.session.refresh();
    const n = await ip.host.showMenu({ ...m });
    if (n === null) throw CANCEL();
    return n;
  });

  // ---- キー入力 ----
  def(reg, "GetKey", async (ip, a) => {
    const form = int(a, 0, 1);
    const wait = int(a, 1, 1) !== 0;
    ip.session.refresh();
    const k = await ip.host.getKey(wait);
    return k ? keyValue(k, form) : null;
  });
  def(reg, "IsKeyPressed", async (ip) => {
    if (ip.session.doc.dirty) ip.session.refresh();
    await ip.host.yield();
    return ip.host.keyAvailable();
  });
  def(reg, "FlushKey", (ip) => {
    ip.host.flushKeys();
    return null;
  });
  def(reg, "Pause", async (ip) => {
    ip.session.refresh();
    await ip.host.getKey(true);
    return null;
  });
}
