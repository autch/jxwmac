import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createBuiltins } from "../src/core/builtins/index.ts";
import { Session } from "../src/core/session.ts";
import { FakeHost } from "./helpers/fake-host.ts";

describe("実行速度の制限", () => {
  it("1 秒あたりの文の数を越えないように待つ", async () => {
    const host = new FakeHost();
    // sleep した分だけ進む時計
    const s = new Session({ host, builtins: createBuiltins(), speed: 1000, now: () => host.sleptMs });
    assert.equal(s.yieldEvery, 17);
    for (let i = 0; i < 100; i++) await s.pace(20);
    // 2000 文を 1000 文/秒で実行するので、合わせて約 2 秒待つ
    assert.equal(Math.round(host.sleptMs), 2000);
  });

  it("制限しないときは待たない", async () => {
    const host = new FakeHost();
    const s = new Session({ host, builtins: createBuiltins() });
    for (let i = 0; i < 10; i++) await s.pace(500);
    assert.equal(host.sleptMs, 0);
  });
});
