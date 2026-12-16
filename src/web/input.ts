// キーボードと IME の入力を KeyEvent にする。
//
// キーは画面に重ねた入力欄 (<input>) で受ける。IME を通らないキーは keydown で KeyEvent にして、
// 欄に文字が入らないよう preventDefault する。IME で確定した文字列 (と貼り付けなど、keydown を
// 通らずに欄に入った文字) は、欄の中身を 1 文字ずつ文字キーにして渡し、欄を空にする。
// 端末で IME を使ったとき (確定した文字列が 1 文字ずつ届く) と同じになる。
//
// 確定のタイミングはブラウザによって compositionend と input の順が違うので、
// どちらの場合も「変換中でなくなったときに欄の中身を渡す」だけにする。

import type { KeyEvent } from "../core/host.ts";
import { charKey } from "../screen/keys.ts";
import { type KeyboardLike, toKeyEvent } from "./keys.ts";

export type InputSink = {
  key(k: KeyEvent): void;
  abort(): void;
};

export class KeyboardBridge {
  /** IME で変換している間は true */
  composing = false;
  private field: { value: string };
  private sink: InputSink;

  constructor(field: { value: string }, sink: InputSink) {
    this.field = field;
    this.sink = sink;
  }

  keydown(e: KeyboardLike & { preventDefault(): void }): void {
    if (this.composing) return;
    const k = toKeyEvent(e);
    if (k === null) return;
    e.preventDefault();
    if (k === "abort") this.sink.abort();
    else this.sink.key(k);
  }

  compositionStart(): void {
    this.composing = true;
  }

  compositionEnd(): void {
    this.composing = false;
    this.flush();
  }

  /** input イベント。isComposing は、そのイベントが変換中のものか。 */
  input(isComposing: boolean): void {
    if (!isComposing && !this.composing) this.flush();
  }

  /** 欄の中身を文字キーにして渡し、欄を空にする。 */
  flush(): void {
    const s = this.field.value;
    if (!s) return;
    this.field.value = "";
    for (const ch of s.normalize("NFC")) {
      if (ch >= " ") this.sink.key(charKey(ch));
    }
  }
}
