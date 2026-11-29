import { describe, test } from "node:test";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { resolveDeck, repoRoot } from "../../src/lib/deck/paths";
import { withLock } from "../../src/lib/deck/lock";
import { appendLog, readLog, project } from "../../src/lib/deck/log";
import { tempDeck } from "./deck-helpers";

describe("resolveDeck", () => {
  test("rejects bad keys and missing decks", () => {
    const ref = tempDeck();
    assert.throws(() => resolveDeck(ref.root, "../etc"), /bad deck key/);
    assert.throws(() => resolveDeck(ref.root, "teaching/en/nope"), /no deck/);
    assert.ok(ref.work.endsWith(join(".deck-work", "teaching", "en", "t")));
  });
});

describe("withLock", () => {
  test("serializes and releases", async () => {
    const ref = tempDeck();
    const order: number[] = [];
    await Promise.all([
      withLock(ref.work, async () => { order.push(1); await new Promise((r) => setTimeout(r, 50)); order.push(2); }),
      withLock(ref.work, async () => { order.push(3); }),
    ]);
    assert.deepEqual(order, [1, 2, 3]);
    assert.equal(existsSync(join(ref.work, "lock")), false);
  });
  test("breaks a stale lock whose pid is dead", async () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(join(ref.work, "lock"), JSON.stringify({ pid: 2 ** 22 + 7, ts: Date.now() - 60_000 }));
    assert.equal(await withLock(ref.work, () => 42), 42);
  });
  test("waits for a fresh lock and times out", async () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(join(ref.work, "lock"), JSON.stringify({ pid: process.pid, ts: Date.now() }));
    await assert.rejects(withLock(ref.work, () => 1, { timeoutMs: 200, staleMs: 10_000 }), /locked/);
  });
});

describe("withLock hardening", () => {
  test("basic mutual exclusion in one process, from a stale lock", async () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(join(ref.work, "lock"), JSON.stringify({ pid: 2 ** 22 + 7, ts: Date.now() - 60_000 }));
    const spans: { in: number; out: number }[] = [];
    const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await Promise.all(Array.from({ length: 6 }, () => withLock(ref.work, async () => {
      const a = performance.now();
      await sleepMs(30);
      spans.push({ in: a, out: performance.now() });
    })));
    assert.equal(spans.length, 6);
    spans.sort((x, y) => x.in - y.in);
    for (let i = 1; i < spans.length; i++) assert.ok(spans[i].in >= spans[i - 1].out, "critical sections overlapped");
    assert.deepEqual(readdirSync(ref.work).filter((f) => f.startsWith("lock")), []);
  });
  test("a failing create gives up at the timeout without freezing the event loop", async () => {
    const ref = tempDeck();
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 10);
    const eperm = () => { throw Object.assign(new Error("denied"), { code: "EPERM" }); };
    const t0 = Date.now();
    try {
      await assert.rejects(withLock(ref.work, () => 1, { timeoutMs: 300, create: eperm }), /locked/);
    } finally { clearInterval(timer); }
    assert.ok(Date.now() - t0 < 2_000, "did not give up in time");
    assert.ok(ticks >= 5, `event loop starved (ticks=${ticks})`);
  });
  test("cross-process: workers on a stale lock never overlap", async () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(join(ref.work, "lock"), JSON.stringify({ pid: 2 ** 22 + 7, ts: Date.now() - 60_000 }));
    const out = join(ref.work, "sections.log");
    const worker = join(import.meta.dirname, "deck-lock-worker.ts");
    const codes = await Promise.all(Array.from({ length: 4 }, () => new Promise<number | null>((resolve, reject) => {
      const p = spawn(process.execPath, ["--import", "tsx", worker, ref.work, out], { stdio: ["ignore", "ignore", "inherit"] });
      p.on("error", reject);
      p.on("close", resolve);
    })));
    assert.deepEqual(codes, [0, 0, 0, 0]);
    const lines = readFileSync(out, "utf8").trim().split("\n").map((l) => l.split(" "));
    assert.equal(lines.length, 8);
    for (let i = 0; i < lines.length; i += 2) {
      assert.equal(lines[i][0], "enter");
      assert.equal(lines[i + 1][0], "exit");
      assert.equal(lines[i][1], lines[i + 1][1], "enter and exit by different processes interleaved");
      if (i >= 2) assert.ok(Number(lines[i][2]) >= Number(lines[i - 1][2]), "sections overlapped");
    }
    assert.equal(new Set(lines.map((l) => l[1])).size, 4);
  });
  test("a leftover old lock.break does not wedge acquisition", async () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(join(ref.work, "lock"), JSON.stringify({ pid: 2 ** 22 + 7, ts: Date.now() - 60_000 }));
    const guard = join(ref.work, "lock.break");
    writeFileSync(guard, "{}");
    const old = new Date(Date.now() - 60_000);
    utimesSync(guard, old, old);
    assert.equal(await withLock(ref.work, () => 7, { timeoutMs: 2_000 }), 7);
    assert.equal(existsSync(guard), false);
  });
  test("a fresh lock.break is not waited on: the stale lock stays and the call times out", async () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(join(ref.work, "lock"), JSON.stringify({ pid: 2 ** 22 + 7, ts: Date.now() - 60_000 }));
    writeFileSync(join(ref.work, "lock.break"), "{}");
    await assert.rejects(withLock(ref.work, () => 1, { timeoutMs: 200 }), /locked/);
    assert.ok(existsSync(join(ref.work, "lock")));
  });
  test("release leaves a lock file with a different token alone", async () => {
    const ref = tempDeck();
    const lock = join(ref.work, "lock");
    const foreign = JSON.stringify({ pid: process.pid, ts: Date.now(), token: "someone-else" });
    await withLock(ref.work, () => { writeFileSync(lock, foreign); });
    assert.equal(readFileSync(lock, "utf8"), foreign);
  });
  test("partial options keep the other default", async () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(join(ref.work, "lock"), JSON.stringify({ pid: 2 ** 22 + 7, ts: Date.now() - 1_000 }));
    await assert.rejects(withLock(ref.work, () => 1, { timeoutMs: 200 }), /locked/);
    assert.ok(existsSync(join(ref.work, "lock")));
  });
});

describe("repoRoot", () => {
  test("resolves to the repo root", () => {
    const saved = process.env.DECK_ROOT;
    delete process.env.DECK_ROOT;
    try { assert.ok(existsSync(join(repoRoot(), "package.json"))); }
    finally { if (saved === undefined) delete process.env.DECK_ROOT; else process.env.DECK_ROOT = saved; }
  });
});

describe("log", () => {
  test("an entry appended after a torn line is still read", () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(join(ref.work, "log.jsonl"), "{\"type\":\"deck-mess");
    appendLog(ref, { type: "deck-message", msgId: "m-0009", text: "z" });
    const r = readLog(ref);
    assert.equal(r.entries.length, 1);
    assert.equal((r.entries[0].entry as { msgId: string }).msgId, "m-0009");
  });

  test("append, read from an offset, ignore a torn last line", () => {
    const ref = tempDeck();
    appendLog(ref, { type: "deck-message", msgId: "m-0001", text: "a" });
    const first = readLog(ref);
    appendLog(ref, { type: "deck-message", msgId: "m-0002", text: "b" });
    appendFileSync(join(ref.work, "log.jsonl"), '{"type":"deck-mess');
    const next = readLog(ref, first.end);
    assert.equal(next.entries.length, 1);
    assert.equal((next.entries[0].entry as { msgId: string }).msgId, "m-0002");
    assert.equal(next.entries[0].entry.deck, "teaching/en/t");
  });

  test("projection: threads, statuses, cancel, terminal states", () => {
    const ref = tempDeck();
    appendLog(ref, { type: "chapter-send", chapterId: "c-meth", chapter: "Method", msgs: [
      { id: "s-0001", msgId: "m-0001", prompt: "p1" }, { id: "s-0002", msgId: "m-0002", prompt: "p2" }] });
    appendLog(ref, { type: "slide-message", chapterId: "c-meth", id: "s-0001", msgId: "m-0003", text: "more" });
    appendLog(ref, { type: "status", msgId: "m-0001", status: "working" });
    appendLog(ref, { type: "reply", msgId: "m-0001", text: "done it" });
    appendLog(ref, { type: "status", msgId: "m-0001", status: "done" });
    appendLog(ref, { type: "status", msgId: "m-0001", status: "working" });
    appendLog(ref, { type: "cancel", msgId: "m-0002" });
    appendLog(ref, { type: "cancel", msgId: "m-0001" });
    appendLog(ref, { type: "reply", chapterId: "c-meth", text: "summary" });
    const p = project(readLog(ref).entries.map((e) => e.entry));
    assert.deepEqual(p.threads.get("s-0001"), ["m-0001", "m-0003"]);
    assert.equal(p.messages.get("m-0001")!.status, "done");
    assert.deepEqual(p.messages.get("m-0001")!.replies, ["done it"]);
    assert.equal(p.messages.get("m-0002")!.status, "cancelled");
    assert.equal(p.messages.get("m-0003")!.status, "queued");
    assert.ok(p.liveChapters.has("c-meth"));
    assert.deepEqual(p.chapterReplies.get("c-meth"), ["summary"]);
  });
});
