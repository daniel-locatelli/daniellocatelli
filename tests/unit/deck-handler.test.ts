import { describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { needsRepair, repair } from "../../src/lib/deck/actions";
import { insertSlide } from "../../src/lib/deck/edits";
import { handleDeck, type DeckRequest } from "../../src/lib/deck/handler";
import { appendLog, readLog } from "../../src/lib/deck/log";
import { getSlide, outPath, putSlide } from "../../src/lib/deck/splice";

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
    ["host given twice", get({ headers: { host: [HOST, HOST] } }), 403],
    ["sec-fetch-site as an array", get({ headers: { host: HOST, "sec-fetch-site": ["same-origin"] } }), 403],
    ["origin as an array", { ...post("undo", {}), headers: { host: HOST, origin: [`http://${HOST}`], "content-type": "application/json" } }, 403],
    ["content-type as an array", { ...post("undo", {}), headers: { host: HOST, origin: `http://${HOST}`, "content-type": ["application/json"] } }, 403],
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
    assert.equal(json.state.chapters[0].slides.length, 2); // the new slide is in the deck
    assert.equal(existsSync(join(ref.work, "pending.json")), false);
    assert.deepEqual(readLog(ref).entries.map((e) => e.entry.type), ["edit"]);
    const undo = await run(ref.root, post("undo", {}));
    assert.equal(undo.json.undone, "add slide");
    assert.equal(readFileSync(ref.file, "utf8"), DECK);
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

const BROKEN = DECK + "\n---\nid: s-0002\ntitle: [x\n---\n";
const ID123 = DECK + "\n---\nid: 123\ntitle: B\n---\n";

describe("which errors are the deck's fault", () => {
  const input: [string, unknown][] = [
    ["unknown op", { op: "explode" }],
    ["id that is not an id", { op: "delete", id: "../x" }],
  ];
  for (const [name, body] of input) {
    test(`${name} on a broken deck is still 400`, async () => {
      const ref = tempDeck(BROKEN);
      assert.equal((await run(ref.root, post("slides", body))).status, 400);
    });
  }
  const messages: [string, unknown][] = [
    ["unknown kind", { kind: "toString", text: "x" }],
    ["empty deck message", { kind: "deck", text: "  " }],
    ["70,000-byte message", { kind: "deck", text: "x".repeat(70_000) }],
  ];
  for (const [name, body] of messages) {
    test(`${name} on a broken deck is still 400`, async () => {
      const ref = tempDeck(BROKEN);
      assert.equal((await run(ref.root, post("message", body))).status, 400);
    });
  }
  test("a valid edit on a broken deck is 422", async () => {
    const ref = tempDeck(BROKEN);
    const r = await run(ref.root, post("slides", { op: "delete", id: "s-0001" }));
    assert.equal(r.status, 422);
    assert.equal(r.json.error.code, "bad-deck");
  });
  test("a valid deck message on a broken deck is 200", async () => {
    const ref = tempDeck(BROKEN);
    assert.equal((await run(ref.root, post("message", { kind: "deck", text: "hi" }))).status, 200);
  });
  test("a slide with id: 123 makes delete and send-chapter 422", async () => {
    const ref = tempDeck(ID123);
    assert.equal((await run(ref.root, post("slides", { op: "delete", id: "s-0001" }))).status, 422);
    assert.equal((await run(ref.root, post("send-chapter", { chapterId: "c-mmmm" }))).status, 422);
  });
  test("a plain Error that is not a parse error is 500", async () => {
    const ref = tempDeck(DECK);
    const real = Buffer.byteLength;
    mock.method(Buffer, "byteLength", (...a: Parameters<typeof real>) => { if (a[0] === "boom") throw new Error("boom"); return real(...a); });
    try {
      const r = await run(ref.root, post("message", { kind: "deck", text: "boom" }));
      assert.equal(r.status, 500);
      assert.equal(r.json.error.code, "internal");
    } finally { mock.restoreAll(); }
  });
});

describe("canRevert", () => {
  test("follows the message through a crashed put, and a revert restores the slide", async () => {
    const ref = tempDeck(DECK);
    const msgId = (await run(ref.root, post("message", { kind: "slide", id: "s-0001", text: "bigger" }))).json.msgId;
    await getSlide(ref, "s-0001", msgId);
    writeFileSync(outPath(ref, msgId), "---\nid: s-0001\ntitle: B\nnotes: hi\n---\n");
    const log = join(ref.work, "log.jsonl");
    chmodSync(log, 0o444); // the deck is replaced, then the log line fails
    try { await assert.rejects(putSlide(ref, "s-0001", msgId)); } finally { chmodSync(log, 0o644); }
    assert.match(readFileSync(ref.file, "utf8"), /title: B/);
    const can = async () => (await run(ref.root, get())).json.state.messages.find((m: { msgId: string }) => m.msgId === msgId).canRevert;
    assert.equal(await can(), false); // still queued
    appendLog(ref, { type: "status", msgId, status: "done" });
    assert.equal(await can(), true);
    const r = await run(ref.root, post("revert", { msgId }));
    assert.equal(r.status, 200);
    assert.equal(r.json.state.messages[0].canRevert, false);
    assert.equal(readFileSync(ref.file, "utf8"), DECK);
  });
});

describe("the other routes", () => {
  const TWO = "---\nName: T\nStyle: new\n---\n\n---\nid: s-0001\nchapter: M\nchapterId: c-mmmm\ntitle: A\nnotes: hi\n---\n"
    + "\n---\nid: s-0002\nchapter: N\nchapterId: c-nnnn\ntitle: B\n---\n\n---\nid: s-0003\ntitle: C\n---\n";
  type Ref = ReturnType<typeof tempDeck>;
  const logTypes = (ref: Ref) => readLog(ref).entries.map((e) => e.entry.type);
  const at = (text: string, id: string) => text.indexOf(`id: ${id}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Row = [string, string, unknown, (ref: Ref, text: string, json: any) => void];
  const rows: Row[] = [
    ["move with beforeId", "slides", { op: "move", id: "s-0002", chapterId: "c-mmmm", beforeId: "s-0001" }, (_r, t, j) => {
      assert.ok(at(t, "s-0002") < at(t, "s-0001"));
      assert.deepEqual(j.state.chapters.find((c: { chapterId: string }) => c.chapterId === "c-mmmm").slides.map((s: { id: string }) => s.id), ["s-0002", "s-0001"]);
    }],
    ["new-chapter", "slides", { op: "new-chapter", title: "Fresh" }, (_r, t, j) => {
      assert.match(j.chapterId, /^c-/);
      assert.match(t, new RegExp(`id: ${j.id}\\nchapter: Fresh\\nchapterId: ${j.chapterId}`));
    }],
    ["delete-chapter", "slides", { op: "delete-chapter", chapterId: "c-nnnn" }, (_r, t, j) => {
      assert.doesNotMatch(t, /c-nnnn/);
      assert.deepEqual(j.state.chapters.map((c: { chapterId: string }) => c.chapterId), ["c-mmmm"]);
    }],
    ["rename-chapter", "slides", { op: "rename-chapter", chapterId: "c-mmmm", title: "Renamed" }, (_r, t) => assert.match(t, /chapter: Renamed/)],
    ["notes", "slides", { op: "notes", id: "s-0001", text: "new notes" }, (_r, t, j) => {
      assert.match(t, /new notes/);
      assert.equal(j.state.chapters[0].slides[0].notes, "new notes");
    }],
    ["prompt", "slides", { op: "prompt", id: "s-0001", text: "paint it" }, (_r, t, j) => {
      assert.match(t, /prompt: paint it/);
      assert.equal(j.state.chapters[0].slides[0].prompt, "paint it");
    }],
    ["approve-style", "approve-style", {}, (r, t, j) => {
      assert.match(t, /Style: t\b/);
      assert.equal(j.state.styleApproved, true);
      assert.deepEqual(logTypes(r), ["style-approved"]);
    }],
    ["chapter message", "message", { kind: "chapter", chapterId: "c-nnnn", text: "tighten" }, (r, _t, j) => {
      assert.deepEqual(logTypes(r), ["chapter-message"]);
      assert.deepEqual(j.state.messages.map((m: { kind: string; chapterId: string }) => [m.kind, m.chapterId]), [["chapter", "c-nnnn"]]);
    }],
  ];
  for (const [name, action, body, check] of rows) {
    test(name, async () => {
      const ref = tempDeck(TWO);
      const r = await run(ref.root, post(action, body));
      assert.equal(r.status, 200, JSON.stringify(r.json));
      check(ref, readFileSync(ref.file, "utf8"), r.json);
    });
  }
});

describe("repair with a broken slide behind the sent one", () => {
  const SEND = { type: "chapter-send", chapterId: "c-mmmm", chapter: "M", msgs: [{ id: "s-0001", msgId: "m-0001", prompt: "draw it" }] } as const;
  test("a leftover prompt is still removed", async () => {
    const ref = tempDeck(BROKEN);
    appendLog(ref, SEND);
    assert.equal(needsRepair(ref), true);
    assert.equal(await repair(ref), 1);
    assert.doesNotMatch(readFileSync(ref.file, "utf8"), /prompt/);
  });
  test("a finished send needs no repair", async () => {
    const ref = tempDeck(BROKEN.replace("prompt: draw it" + String.fromCharCode(10), ""));
    appendLog(ref, SEND);
    assert.equal(needsRepair(ref), false);
    assert.equal(await repair(ref), 0);
  });
});

test("stamp writes the missing ids once, and nothing to undo", async () => {
  const ref = tempDeck("---\nName: T\n---\n\n---\ntitle: A\n---\n\n---\nchapter: M\ntitle: B\n---\n");
  const first = await run(ref.root, post("slides", { op: "stamp" }));
  assert.equal(first.status, 200);
  const slides = first.json.state.chapters.flatMap((c: { slides: { id: string }[] }) => c.slides);
  assert.equal(slides.length, 2);
  for (const s of slides) assert.match(s.id, /^s-[0-9a-z]{4}$/);
  assert.match(first.json.state.chapters[1].chapterId, /^c-[0-9a-z]{4}$/);
  assert.equal(first.json.state.undo, undefined);
  const text = readFileSync(ref.file, "utf8");
  assert.equal((await run(ref.root, post("slides", { op: "stamp" }))).status, 200);
  assert.equal(readFileSync(ref.file, "utf8"), text);
});
