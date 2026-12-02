import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { insertSlide } from "../../src/lib/deck/edits";
import { handleDeck, type DeckRequest } from "../../src/lib/deck/handler";
import { appendLog } from "../../src/lib/deck/log";

const DECK = "---\nName: T\n---\n\n---\nid: s-0001\nchapter: M\nchapterId: c-mmmm\nprompt: draw it\ntitle: A\nnotes: hi\n---\n";
const HOST = "localhost:4321";
const KEY = "/teaching/en/t";
const get = (over: Partial<DeckRequest> = {}): DeckRequest => ({ method: "GET", path: KEY, headers: { host: HOST }, remote: "::1", body: "", ...over });
const post = (action: string, body: unknown, headers: Record<string, string | undefined> = {}): DeckRequest => ({
  method: "POST", path: `${KEY}/${action}`, remote: "127.0.0.1",
  headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = async (root: string, r: DeckRequest) => { const x = await handleDeck(root, r); return { status: x.status, json: x.json as any }; };

describe("request validation", () => {
  const refused: [string, DeckRequest, number][] = [
    ["non-loopback address", get({ remote: "192.168.1.20" }), 403],
    ["missing address", get({ remote: undefined }), 403],
    ["foreign host", get({ headers: { host: "evil.example" } }), 403],
    ["host that only starts with localhost", get({ headers: { host: "localhost.evil.example:4321" } }), 403],
    ["cross-site GET", get({ headers: { host: HOST, "sec-fetch-site": "cross-site" } }), 403],
    ["foreign origin", post("undo", {}, { origin: "http://evil.example" }), 403],
    ["other local port", post("undo", {}, { origin: "http://localhost:9999" }), 403],
    ["no origin", post("undo", {}, { origin: undefined }), 403],
    ["form post", post("undo", "a=1", { "content-type": "application/x-www-form-urlencoded" }), 415],
    ["text/plain that mentions json", post("undo", {}, { "content-type": "text/plain; application/json" }), 415],
    ["broken JSON", post("undo", "{"), 400],
    ["JSON array", post("undo", "[]"), 400],
    ["PUT", { ...post("undo", {}), method: "PUT" }, 405],
    ["unknown action", post("format-disk", {}), 404],
    ["unknown op", post("slides", { op: "explode" }), 400],
    ["unknown deck", get({ path: "/teaching/en/nope" }), 404],
    ["path traversal", get({ path: "/teaching/en/../../../x" }), 404],
    ["encoded traversal", get({ path: "/teaching/en/%2e%2e%2fx" }), 404],
    ["bad slide id", post("slides", { op: "delete", id: "../x" }), 400],
    ["non-string id", post("slides", { op: "delete", id: { a: 1 } }), 400],
    ["empty id", post("slides", { op: "delete", id: "" }), 400],
    ["empty chapter id", post("send-chapter", { chapterId: "" }), 400],
    ["missing text", post("slides", { op: "notes", id: "s-0001" }), 400],
    ["text over 64 KB", post("message", { kind: "deck", text: "x".repeat(70_000) }), 400],
    ["prototype name as op", post("slides", { op: "constructor" }), 400],
    ["__proto__ as op", post("slides", '{"op":"__proto__"}'), 400],
    ["prototype name as kind", post("message", { kind: "toString", text: "x" }), 400],
    ["prototype name as action", post("constructor", {}), 404],
    ["__proto__ as action", post("__proto__", {}), 404],
    ["prototype name as id", post("slides", { op: "delete", id: "__proto__" }), 400],
    ["prototype name as deck", get({ path: "/constructor/en/t" }), 404],
  ];
  for (const [name, r, status] of refused) {
    test(`${name} is ${status} and writes nothing`, async () => {
      const ref = tempDeck(DECK);
      const res = await run(ref.root, r);
      assert.equal(res.status, status);
      assert.ok(res.json.error.code && res.json.error.message);
      assert.equal(readFileSync(ref.file, "utf8"), DECK);
      assert.equal(existsSync(ref.work), false);
    });
  }
});

describe("actions over the API", () => {
  test("GET returns what the client draws", async () => {
    const ref = tempDeck(DECK);
    const { status, json } = await run(ref.root, get({ path: `${KEY}?t=1` }));
    assert.equal(status, 200);
    assert.deepEqual(json.state.chapters[0].slides[0], { id: "s-0001", draft: true, index: 0, prompt: "draw it", notes: "hi" });
    assert.equal(json.state.listening, false);
  });
  test("slide index counts across chapters", async () => {
    const ref = tempDeck(DECK + "\n---\nid: s-0002\nchapter: N\nchapterId: c-nnnn\ntitle: B\n---\n");
    const { json } = await run(ref.root, get());
    assert.deepEqual(json.state.chapters.map((c: { slides: { index: number }[] }) => c.slides[0].index), [0, 1]);
  });
  test("a GET with nothing to repair takes no lock and writes nothing", async () => {
    const ref = tempDeck(DECK);
    const before = statSync(ref.file).mtimeMs;
    await run(ref.root, get());
    assert.equal(existsSync(ref.work), false);
    assert.equal(statSync(ref.file).mtimeMs, before);
  });
  test("listening follows the heartbeat's age", async () => {
    const ref = tempDeck(DECK);
    mkdirSync(ref.work, { recursive: true });
    const hb = join(ref.work, "heartbeat");
    writeFileSync(hb, "1");
    assert.equal((await run(ref.root, get())).json.state.listening, true);
    const old = new Date(Date.now() - 20_000);
    utimesSync(hb, old, old);
    assert.equal((await run(ref.root, get())).json.state.listening, false);
  });
  test("edit, undo, send, message, cancel", async () => {
    const ref = tempDeck(DECK);
    const ins = await run(ref.root, post("slides", { op: "insert", chapterId: "c-mmmm" }));
    assert.match(ins.json.id, /^s-/);
    assert.equal(ins.json.state.undo, "add slide");
    assert.equal((await run(ref.root, post("undo", {}))).json.undone, "add slide");
    assert.equal(readFileSync(ref.file, "utf8"), DECK);
    assert.equal((await run(ref.root, post("send-chapter", { chapterId: "c-mmmm" }))).json.state.chapters[0].live, true);
    const m = await run(ref.root, post("message", { kind: "slide", id: "s-0001", text: "bigger" }));
    const c = await run(ref.root, post("cancel", { msgId: m.json.msgId }));
    assert.equal(c.json.state.messages.find((x: { msgId: string }) => x.msgId === m.json.msgId).status, "cancelled");
  });
  test("GET repairs a send that crashed before its deck write", async () => {
    const ref = tempDeck(DECK);
    appendLog(ref, { type: "chapter-send", chapterId: "c-mmmm", chapter: "M", msgs: [{ id: "s-0001", msgId: "m-0001", prompt: "draw it" }] });
    assert.equal((await run(ref.root, get())).json.state.chapters[0].slides[0].draft, false);
    assert.doesNotMatch(readFileSync(ref.file, "utf8"), /prompt/);
  });
  test("GET recovers a write that crashed between the deck and the log line", async () => {
    const ref = tempDeck(DECK);
    const log = join(ref.work, "log.jsonl");
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(log, "");
    chmodSync(log, 0o444); // the deck is replaced, then the log line fails: what a killed process leaves
    try { await assert.rejects(insertSlide(ref, { chapterId: "c-mmmm" })); } finally { chmodSync(log, 0o644); }
    assert.ok(existsSync(join(ref.work, "pending.json")));
    const { status, json } = await run(ref.root, get());
    assert.equal(status, 200);
    assert.equal(json.state.undo, "add slide");
    assert.equal(existsSync(join(ref.work, "pending.json")), false);
  });
  test("a slide with broken YAML is a 422 that says where", async () => {
    const ref = tempDeck(DECK + "\n---\ntitle: [x\n---\n");
    const r = await run(ref.root, get());
    assert.equal(r.status, 422);
    assert.match(r.json.error.message, /YAML/);
    assert.equal((await run(ref.root, post("slides", { op: "delete", id: "s-0001" }))).status, 422);
  });
  test("an unexpected error is a 500, not a bad deck", async () => {
    const ref = tempDeck(DECK);
    mkdirSync(join(ref.work, "log.jsonl"), { recursive: true }); // the log is a directory: reading it fails with EISDIR
    const r = await run(ref.root, get());
    assert.equal(r.status, 500);
    assert.equal(r.json.error.code, "internal");
  });
  test("an action that succeeded is not reported as failed when the state cannot be read", async () => {
    const ref = tempDeck(DECK + "\n---\ntitle: [x\n---\n");
    const r = await run(ref.root, post("message", { kind: "deck", text: "hello" }));
    assert.equal(r.status, 200);
    assert.match(r.json.msgId, /^m-/);
    assert.equal(r.json.state, null);
    assert.equal(r.json.error.code, "bad-deck");
    assert.match(r.json.error.message, /YAML/);
  });
});
