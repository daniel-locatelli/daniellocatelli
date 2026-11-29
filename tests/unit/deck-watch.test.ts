import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { watchDeck } from "../../src/lib/deck/watch";
import { appendLog } from "../../src/lib/deck/log";

const SCRIPT = join(import.meta.dirname, "..", "..", "src", "scripts", "deck.ts");
const cli = (root: string, args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", SCRIPT, ...args], { env: { ...process.env, DECK_ROOT: root }, encoding: "utf8" });

describe("watchDeck", () => {
  test("emits browser entries only, advances the cursor, beats", async () => {
    const ref = tempDeck();
    const lines: string[] = [];
    const ac = new AbortController();
    const run = watchDeck(ref, { emit: (l) => lines.push(l), intervalMs: 20, heartbeatMs: 20, signal: ac.signal });
    appendLog(ref, { type: "deck-message", msgId: "m-0001", text: "a" });
    appendLog(ref, { type: "status", msgId: "m-0001", status: "working" });
    await new Promise((r) => setTimeout(r, 150));
    ac.abort();
    await run;
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).msgId, "m-0001");
    assert.ok(existsSync(join(ref.work, "heartbeat")));
    // restart: nothing new, but m-0001 is still open from before the cursor
    const again: string[] = [];
    const ac2 = new AbortController();
    const run2 = watchDeck(ref, { emit: (l) => again.push(l), intervalMs: 20, signal: ac2.signal });
    await new Promise((r) => setTimeout(r, 80));
    ac2.abort();
    await run2;
    assert.deepEqual(again.map((l) => JSON.parse(l)), [{ type: "resume", deck: "teaching/en/t", open: ["m-0001"] }]);
  });
});

describe("CLI", () => {
  test("watch prints each event as its own stdout line as it arrives", async () => {
    const ref = tempDeck();
    const child = spawn(process.execPath, ["--import", "tsx", SCRIPT, "watch", ref.key, "--interval", "50"], {
      env: { ...process.env, DECK_ROOT: ref.root },
    });
    const first = new Promise<string>((resolve) => child.stdout.on("data", (d) => resolve(String(d))));
    await new Promise((r) => setTimeout(r, 1500));
    appendLog(ref, { type: "deck-message", msgId: "m-0002", text: "hi" });
    const line = await Promise.race([first, new Promise<string>((r) => setTimeout(() => r("TIMEOUT"), 5000))]);
    child.kill();
    assert.equal(JSON.parse(line.trim()).msgId, "m-0002");
  });

  test("log --status working refuses cancelled and finished messages", () => {
    const ref = tempDeck();
    appendLog(ref, { type: "deck-message", msgId: "m-0003", text: "x" });
    appendLog(ref, { type: "cancel", msgId: "m-0003" });
    assert.equal(cli(ref.root, ["log", ref.key, "m-0003", "--status", "working"]).status, 7);
    appendLog(ref, { type: "deck-message", msgId: "m-0004", text: "y" });
    assert.equal(cli(ref.root, ["log", ref.key, "m-0004", "--status", "done"]).status, 0);
    assert.equal(cli(ref.root, ["log", ref.key, "m-0004", "--status", "working"]).status, 8);
    assert.equal(cli(ref.root, ["status", ref.key, "m-0004"]).stdout.trim(), "done");
  });

  test("get / put through the CLI, with exit codes", () => {
    const ref = tempDeck();
    assert.match(cli(ref.root, ["get", ref.key, "s-0001", "--msg", "m-0005"]).stdout, /title: A/);
    writeFileSync(join(ref.work, "out", "m-0005.mdx"), "---\ntitle: B \u2014 C\n---\n");
    const r = cli(ref.root, ["put", ref.key, "s-0001", "--msg", "m-0005"]);
    assert.equal(r.status, 6);
    assert.match(r.stderr, /^em-dash:/);
    assert.equal(cli(ref.root, ["get", ref.key, "s-9999", "--msg", "m-0005"]).status, 4);
    assert.equal(cli(ref.root, ["get", "nope", "s-0001", "--msg", "m-0005"]).status, 2);
  });
});
