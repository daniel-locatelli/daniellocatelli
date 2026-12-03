import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { watchDeck } from "../../src/lib/deck/watch";
import { appendLog, readLog } from "../../src/lib/deck/log";
import type { DeckRef } from "../../src/lib/deck/paths";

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

/** Runs the watcher until `until` is true (or 5 s passed) and returns what it emitted. */
async function watchUntil(ref: DeckRef, until: (lines: string[]) => boolean): Promise<string[]> {
  const lines: string[] = [];
  const ac = new AbortController();
  const done = watchDeck(ref, { emit: (l) => lines.push(l), intervalMs: 10, signal: ac.signal });
  for (let k = 0; k < 500 && !until(lines); k++) await new Promise((ok) => setTimeout(ok, 10));
  ac.abort();
  await done;
  return lines;
}

describe("watchDeck gaps", () => {
  test("a torn last line is emitted once, when it is whole", async () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    const path = join(ref.work, "log.jsonl");
    const line = JSON.stringify({ type: "deck-message", msgId: "m-aaaa", text: "hi", deck: ref.key, ts: "2026-12-03T00:00:00Z" });
    writeFileSync(path, line.slice(0, 20));
    const end = Date.now() + 100;
    assert.deepEqual(await watchUntil(ref, () => Date.now() > end), []);
    appendFileSync(path, line.slice(20) + "\n");
    assert.deepEqual(await watchUntil(ref, (l) => l.length > 0), [line]);
  });

  test("a restart resumes the open message and does not emit it again; a new one is emitted once", async () => {
    const ref = tempDeck();
    appendLog(ref, { type: "deck-message", msgId: "m-aaaa", text: "one" });
    assert.equal((await watchUntil(ref, (l) => l.length > 0)).length, 1);
    appendLog(ref, { type: "status", msgId: "m-aaaa", status: "working" });
    appendLog(ref, { type: "deck-message", msgId: "m-bbbb", text: "two, while nobody watched" });
    const lines = (await watchUntil(ref, (l) => l.length > 1)).map((l) => JSON.parse(l));
    assert.deepEqual(lines[0], { type: "resume", deck: ref.key, open: ["m-aaaa"] });
    assert.deepEqual(lines.slice(1).map((l) => l.msgId), ["m-bbbb"]);
    assert.equal((await watchUntil(ref, (l) => l.length > 0)).filter((l) => !l.includes('"resume"')).length, 0);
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

describe("CLI already-spliced", () => {
  test("get after put with the same --msg exits 9", () => {
    const ref = tempDeck();
    cli(ref.root, ["get", ref.key, "s-0001", "--msg", "m-0020"]);
    writeFileSync(join(ref.work, "out", "m-0020.mdx"), "---\ntitle: B\n---\n");
    assert.equal(cli(ref.root, ["put", ref.key, "s-0001", "--msg", "m-0020"]).status, 0);
    const r = cli(ref.root, ["get", ref.key, "s-0001", "--msg", "m-0020"]);
    assert.equal(r.status, 9);
    assert.match(r.stderr, /^already-spliced:/);
  });
});

describe("CLI fix round 1", () => {
  const direct = (root: string, key: string, cmd: string[]) =>
    spawn(process.execPath, ["--import", "tsx", SCRIPT, ...cmd, key], { env: { ...process.env, DECK_ROOT: root } });

  test("direct node invocation: every non-empty stdout line is JSON (watch and state)", async () => {
    const ref = tempDeck();
    appendLog(ref, { type: "deck-message", msgId: "m-0010", text: "a" });
    const w = direct(ref.root, ref.key, ["watch"]);
    let out = "";
    w.stdout.on("data", (d) => (out += d));
    try {
      await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("no stdout within 10s")), 10_000);
      w.stdout.once("data", () => { clearTimeout(t); resolve(); });
    });
    await new Promise((r) => setTimeout(r, 100)); // let the rest of the chunk arrive
    } finally { w.kill(); }
    const lines = out.split(/\r?\n/).filter((l) => l.trim());
    assert.ok(lines.length >= 1);
    for (const l of lines) JSON.parse(l);
    const st = cli(ref.root, ["state", ref.key]);
    assert.equal(st.status, 0);
    for (const l of st.stdout.split(/\r?\n/).filter((x) => x.trim())) JSON.parse(l);
    assert.doesNotThrow(() => JSON.parse(st.stdout));
  });

  test("log --reply with a failing --status appends nothing", () => {
    const ref = tempDeck();
    appendLog(ref, { type: "deck-message", msgId: "m-0011", text: "x" });
    appendLog(ref, { type: "cancel", msgId: "m-0011" });
    const before = readLog(ref).entries.length;
    assert.equal(cli(ref.root, ["log", ref.key, "m-0011", "--reply", "hi", "--status", "working"]).status, 7);
    appendLog(ref, { type: "deck-message", msgId: "m-0012", text: "y" });
    appendLog(ref, { type: "status", msgId: "m-0012", status: "done" });
    const mid = readLog(ref).entries.length;
    assert.equal(cli(ref.root, ["log", ref.key, "m-0012", "--reply", "hi", "--status", "working"]).status, 8);
    assert.equal(cli(ref.root, ["log", ref.key, "m-9999", "--reply", "hi", "--status", "done"]).status, 2);
    assert.equal(before, 2);
    assert.equal(mid, before + 2);
    assert.equal(readLog(ref).entries.length, mid);
  });

  test("notes requires text; --clear clears explicitly", () => {
    const ref = tempDeck();
    assert.equal(cli(ref.root, ["notes", ref.key, "s-0001", "hello"]).status, 0);
    assert.match(readFileSync(ref.file, "utf8"), /hello/);
    const r = cli(ref.root, ["notes", ref.key, "s-0001"]);
    assert.equal(r.status, 2);
    assert.match(readFileSync(ref.file, "utf8"), /hello/);
    assert.equal(cli(ref.root, ["notes", ref.key, "s-0001", "--clear"]).status, 0);
    assert.doesNotMatch(readFileSync(ref.file, "utf8"), /hello/);
  });
});

describe("watchDeck heartbeat failure", () => {
  test("a failing heartbeat write does not kill the watcher", async () => {
    const ref = tempDeck();
    mkdirSync(join(ref.work, "heartbeat"), { recursive: true }); // writeFileSync on it throws EISDIR
    const lines: string[] = [];
    const errs: string[] = [];
    const realWrite = process.stderr.write;
    process.stderr.write = ((s: string | Uint8Array) => { errs.push(String(s)); return true; }) as typeof process.stderr.write;
    const ac = new AbortController();
    const run = watchDeck(ref, { emit: (l) => lines.push(l), intervalMs: 20, heartbeatMs: 20, signal: ac.signal });
    await new Promise((r) => setTimeout(r, 60));
    appendLog(ref, { type: "deck-message", msgId: "m-0013", text: "a" });
    await new Promise((r) => setTimeout(r, 150));
    ac.abort();
    await run;
    process.stderr.write = realWrite;
    assert.equal(lines.length, 1);
    assert.ok(errs.some((e) => e.startsWith("heartbeat:")));
  });
});
