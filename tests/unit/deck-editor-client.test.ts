import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as V from "../../src/lib/deck-editor/view";
import { Store } from "../../src/lib/deck-editor/store";
import { Api } from "../../src/lib/deck-editor/api";
import type { DeckState } from "../../src/lib/deck/actions";

const state = (over: Partial<DeckState> = {}): DeckState => ({
  chapters: [
    { chapterId: "c-mmmm", title: "M", live: false, slides: [{ id: "s-0001", draft: true, index: 0, prompt: "p" }, { id: "s-0002", draft: false, index: 1 }] },
    { chapterId: "c-rrrr", title: "R", live: true, slides: [{ id: "s-0003", draft: false, index: 2 }] },
  ],
  messages: [], chapterReplies: {}, styleApproved: false, listening: false, ...over,
});
const fakeStorage = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("view", () => {
  test("deck key from the page path", () => {
    assert.equal(V.deckKey("/teaching/_demo/deck/"), "teaching/en/_demo");
    assert.equal(V.deckKey("/pt/teaching/digital-futures-2026/deck"), "teaching/pt/digital-futures-2026");
    assert.equal(V.deckKey("/teaching/_demo/"), null);
    assert.equal(V.deckKey("/hexaplan/docs/"), null);
  });
  test("layout: Front first even when empty, an add tile behind each chapter", () => {
    assert.deepEqual(V.layout(state()).map((i) => (i.kind === "slide" ? i.id : `${i.kind} ${i.chapterId}`)), [
      "head c-front", "add c-front", "head c-mmmm", "s-0001", "s-0002", "add c-mmmm", "head c-rrrr", "s-0003", "add c-rrrr",
    ]);
  });
  test("a deck needs ids when a slide or a chapter has none", () => {
    assert.equal(V.needsIds(state()), false);
    const s = state(); s.chapters[0].slides[0].id = null;
    assert.equal(V.needsIds(s), true);
    const c = state(); c.chapters[0].chapterId = "";
    assert.equal(V.needsIds(c), true);
  });
  test("style pilot: only the live chapter may send until approval", () => {
    assert.equal(V.pilotBlocked(state({ style: "new" }), "c-mmmm"), true);
    assert.equal(V.pilotBlocked(state({ style: "new" }), "c-rrrr"), false);
    assert.equal(V.pilotBlocked(state({ style: "new", styleApproved: true }), "c-mmmm"), false);
    assert.equal(V.pilotBlocked(state({ style: "old-deck" }), "c-mmmm"), false);
  });
  test("drop target: before the slide on its left half, behind it on the right half", () => {
    assert.deepEqual(V.dropOnSlide(state(), "s-0001", false), { chapterId: "c-mmmm", beforeId: "s-0001" });
    assert.deepEqual(V.dropOnSlide(state(), "s-0001", true), { chapterId: "c-mmmm", beforeId: "s-0002" });
    assert.deepEqual(V.dropOnSlide(state(), "s-0002", true), { chapterId: "c-mmmm", beforeId: undefined });
    assert.deepEqual(V.dropOnHead(state(), "c-rrrr"), { chapterId: "c-rrrr", beforeId: "s-0003" });
    assert.deepEqual(V.dropOnHead(state(), "c-front"), { chapterId: "c-front", beforeId: undefined });
  });
});

test("the slide of an insert without an answer is the only new one in its chapter", () => {
  assert.equal(V.inserted(state(), { chapterId: "c-mmmm", known: ["s-0001"] }), "s-0002");
  assert.equal(V.inserted(state(), { chapterId: "c-mmmm", known: ["s-0001", "s-0002"] }), undefined);
  assert.equal(V.inserted(state(), { chapterId: "c-mmmm", known: [] }), undefined);
});

describe("store", () => {
  test("a draft survives, and goes away when the server has the text", () => {
    const st = fakeStorage();
    new Store("k", st).setDraft("notes:s-0001", "new", "old");
    assert.deepEqual(new Store("k", st).field("notes:s-0001", "old"), { text: "new", dirty: true, stale: false });
    assert.deepEqual(new Store("k", st).field("notes:s-0001", "other"), { text: "new", dirty: true, stale: true });
    assert.deepEqual(new Store("k", st).field("notes:s-0001", "new"), { text: "new", dirty: false, stale: false });
    assert.deepEqual(new Store("k", st).field("notes:s-0001", "other"), { text: "other", dirty: false, stale: false });
  });
  test("typing clears the mark of a text that went out; an accepted text becomes the new base", () => {
    const s = new Store("k", fakeStorage());
    s.setDraft("f", "one", "old"); s.markSent("f", ["m-1"]);
    assert.deepEqual(s.draft("f"), { text: "one", base: "old", sent: true, known: ["m-1"] });
    s.setDraft("f", "one two", "old");
    assert.equal(s.draft("f")!.sent, undefined);
    s.accepted("f", "one");
    assert.deepEqual(s.draft("f"), { text: "one two", base: "one" });
    s.accepted("f", "one two");
    assert.equal(s.draft("f"), undefined);
  });
  test("a sent message is recognised by a new message, not by an old one with the same text", () => {
    const s = new Store("k", fakeStorage());
    const old = { msgId: "m-1", text: "make it blue" };
    s.setDraft("f", "make it blue", ""); s.markSent("f", ["m-1"]);
    s.dropArrived("f", [old]);
    assert.ok(s.draft("f"));
    s.dropArrived("f", [old, { msgId: "m-2", text: "make it blue" }]);
    assert.equal(s.draft("f"), undefined);
  });
  test("broken stored data is ignored", () => {
    const st = fakeStorage(); st.setItem("deck-editor:k", "{");
    assert.equal(new Store("k", st).data.enabled, true);
  });
});

describe("api", () => {
  const reply = (status: number, json: unknown) => new Response(JSON.stringify(json), { status });
  test("one request at a time, state from each answer", async () => {
    let running = 0, most = 0; const seen: string[] = [];
    const api = new Api("teaching/en/t", { onState: () => {}, onError: (m) => seen.push(m) }, async () => {
      most = Math.max(most, ++running); await new Promise((ok) => setTimeout(ok, 5)); running--;
      return reply(200, { state: state(), id: "s-0009" });
    });
    const [a] = await Promise.all([api.post("slides", { op: "insert" }), api.post("undo", {})]);
    assert.equal(a!.id, "s-0009"); assert.equal(most, 1); assert.deepEqual(seen, []);
  });
  test("after an error it reads the state and does not resend", async () => {
    const calls: string[] = []; const seen: string[] = [];
    const api = new Api("teaching/en/t", { onState: () => {}, onError: (m) => seen.push(m) }, async (_u, init) => {
      calls.push(init?.method ?? "GET");
      return calls.length === 1 ? reply(409, { error: { code: "conflict", message: "no" } }) : reply(200, { state: state() });
    });
    assert.equal(await api.post("undo", {}), null);
    assert.deepEqual(calls, ["POST", "GET"]); assert.match(seen[0], /no/); assert.ok(api.state);
  });
  test("200 without a state counts as done and says why", async () => {
    const seen: string[] = [];
    const api = new Api("teaching/en/t", { onState: () => {}, onError: (m) => seen.push(m) }, async () => reply(200, { msgId: "m-1", state: null, error: { code: "bad-deck", message: "YAML" } }));
    assert.equal((await api.post("message", {}))!.msgId, "m-1"); assert.match(seen[0], /YAML/);
  });
  test("no answer is an error, not a throw", async () => {
    const seen: string[] = [];
    const api = new Api("teaching/en/t", { onState: () => {}, onError: (m) => seen.push(m) }, async () => { throw new TypeError("Failed to fetch"); });
    assert.equal(await api.post("undo", {}), null); assert.ok(seen.length >= 1);
  });
});
