// 端末で動くホスト。画面の組み立てやダイアログは ScreenHost が行い、
// ここでは端末の raw モード・ANSI での差分描画・キーとマウスの入力の解析だけを受け持つ。
// マウスの報告は、ダイアログ・メニュー・メッセージを出している間だけ頼む (ほかの間は端末で文字を選べるように)。

import type { Grid } from "../screen/grid.ts";
import { type CursorPos, ScreenHost } from "../screen/host.ts";
import { diff, type RenderOptions } from "./ansi.ts";
import { MOUSE_OFF, MOUSE_ON, TerminalKeyDecoder } from "./keys.ts";

export type TuiOptions = Partial<RenderOptions> & {
  input?: NodeJS.ReadStream;
  output?: NodeJS.WriteStream;
};

export class TuiHost extends ScreenHost {
  private front: Grid | null = null;
  private opt: RenderOptions;
  private input: NodeJS.ReadStream;
  private output: NodeJS.WriteStream;
  private decoder = new TerminalKeyDecoder(
    (k) => this.keys.push(k),
    () => this.abort(),
    (c) => this.click(c.row, c.col),
  );
  private mouse = false;
  private onData = (d: Buffer | string) => this.decoder.feed(d.toString());
  private onResize = () => {
    this.front = null;
    this.paint();
  };

  constructor(o: TuiOptions = {}) {
    super();
    this.opt = { ambiguousWide: o.ambiguousWide ?? false, color: o.color ?? true };
    this.input = o.input ?? process.stdin;
    this.output = o.output ?? process.stdout;
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    if (this.input.isTTY) this.input.setRawMode(true);
    this.input.setEncoding("utf8");
    this.input.on("data", this.onData);
    this.input.resume();
    this.output.on("resize", this.onResize);
    this.output.write("\x1b[?1049h\x1b[?25l\x1b[2J");
    this.paint();
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.input.off("data", this.onData);
    this.output.off("resize", this.onResize);
    if (this.input.isTTY) this.input.setRawMode(false);
    this.input.pause();
    this.output.write(`${this.mouse ? MOUSE_OFF : ""}\x1b[0m\x1b[?25h\x1b[?1049l`);
    this.mouse = false;
  }

  protected present(grid: Grid, cursor: CursorPos | null): void {
    let out = diff(this.front, grid, this.opt);
    this.front = grid;
    if (cursor) out += `\x1b[${cursor.row + 1};${cursor.col + 1}H\x1b[?25h`;
    else out += "\x1b[?25l";
    this.output.write(out);
  }

  protected override mouseMode(on: boolean): void {
    if (on === this.mouse || !this.active) return;
    this.mouse = on;
    this.output.write(on ? MOUSE_ON : MOUSE_OFF);
  }

  protected bell(): void {
    this.output.write("\x07");
  }

  protected macrotask(): Promise<void> {
    return new Promise((res) => setImmediate(res));
  }
}
