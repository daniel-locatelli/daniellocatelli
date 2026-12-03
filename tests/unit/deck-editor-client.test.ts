import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as V from "../../src/lib/deck-editor/view";
import { Store, type Draft } from "../../src/lib/deck-editor/store";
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

test("thread, chapterMessages and statusText", () => {
  const m = (o: object) => ({ msgId: "m", text: "t", status: "done", reverted: false, ...o });
  const s = state({ messages: [m({ id: "s-0001", chapterId: "c-mmmm" }), m({ id: "s-0002", chapterId: "c-mmmm" }), m({ id: "s-0003", chapterId: "c-rrrr", status: "queued", reverted: true })] as unknown as DeckState["messages"] });
  assert.equal(V.thread(s, "s-0001").length, 1);
  assert.equal(V.chapterMessages(s, "c-mmmm").length, 2);
  assert.equal(V.statusText(s.messages[0]), "done");
  assert.equal(V.statusText(s.messages[2]), "reverted");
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
  test("a draft typed back to the server's text stays while a save is pending", async () => {
    const s = new Store("k", fakeStorage());
    s.setDraft("f", "new", "old");
    let land!: () => void;
    const saving = s.saving("f", new Promise<void>((ok) => { land = ok; }));
    assert.equal(s.isSaving("f"), true);
    s.setDraft("f", "old", "old");
    assert.deepEqual(s.field("f", "old"), { text: "old", dirty: true, stale: false });
    land(); await saving;
    assert.equal(s.isSaving("f"), false);
    s.accepted("f", "new");
    assert.deepEqual(s.draft("f"), { text: "old", base: "new" });
  });
  test("an accepted save does not drop a draft typed again while another save of the field is pending", async () => {
    const s = new Store("k", fakeStorage());
    let first!: () => void, second!: () => void;
    s.setDraft("f", "new", "old"); s.markSent("f");
    const a = s.saving("f", new Promise<void>((ok) => { first = ok; }));
    s.setDraft("f", "old", "old"); s.markSent("f");
    const b = s.saving("f", new Promise<void>((ok) => { second = ok; }));
    s.setDraft("f", "new", "old");
    first(); await a;
    s.accepted("f", "new");
    assert.deepEqual(s.draft("f"), { text: "new", base: "new" });
    second(); await b;
    s.accepted("f", "old");
    assert.deepEqual(s.draft("f"), { text: "new", base: "old" });
  });
  test("a draft that equals the server's text is not stale while a save is pending", async () => {
    const s = new Store("k", fakeStorage());
    s.setDraft("f", "new", "old");
    let land!: () => void;
    const saving = s.saving("f", new Promise<void>((ok) => { land = ok; }));
    assert.deepEqual(s.field("f", "new"), { text: "new", dirty: true, stale: false });
    assert.deepEqual(s.field("f", "other"), { text: "new", dirty: true, stale: true });
    land(); await saving;
  });
  test("after a refused save the equal draft is dropped", async () => {
    const s = new Store("k", fakeStorage());
    s.setDraft("f", "old", "old");
    await assert.rejects(s.saving("f", Promise.reject(new Error("refused"))), /refused/);
    assert.equal(s.isSaving("f"), false);
    assert.deepEqual(s.field("f", "old"), { text: "old", dirty: false, stale: false });
    assert.equal(s.draft("f"), undefined);
  });
  test("two overlapping saves of one field count until both are done", async () => {
    const s = new Store("k", fakeStorage());
    let a!: () => void, b!: () => void;
    const pa = s.saving("f", new Promise<string>((ok) => { a = () => ok("a"); }));
    const pb = s.saving("f", new Promise<string>((ok) => { b = () => ok("b"); }));
    a(); assert.equal(await pa, "a"); assert.equal(s.isSaving("f"), true);
    b(); assert.equal(await pb, "b"); assert.equal(s.isSaving("f"), false);
  });
  test("line ends: a CRLF server text equals the textarea's LF text", () => {
    const s = new Store("k", fakeStorage());
    s.setDraft("f", "a\nb", "a\nb");
    assert.deepEqual(s.field("f", "a\r\nb"), { text: "a\nb", dirty: false, stale: false });
    assert.deepEqual(s.field("g", "x\r\ny"), { text: "x\ny", dirty: false, stale: false });
    assert.equal(V.lf("a\r\nb\r\n"), "a\nb\n");
  });
  test("a storage that throws on write keeps the record in memory", () => {
    const s = new Store("k", { getItem: () => null, setItem: () => { throw new Error("quota"); } });
    s.setDraft("f", "x", "");
    s.markSent("f");
    assert.deepEqual(s.draft("f"), { text: "x", base: "", sent: true });
  });
  test("broken stored data is ignored", () => {
    const st = fakeStorage(); st.setItem("deck-editor:k", "{");
    assert.equal(new Store("k", st).data.enabled, true);
  });
});

describe("sent drafts", () => {
  const none = () => false;
  const msg = (over: object) => ({ msgId: "m-1", kind: "slide", id: "s-0003", text: "make it blue", status: "queued", replies: [], canRevert: false, reverted: false, ...over }) as unknown as V.Msg;
  const run = (drafts: Record<string, Draft>, s = state(), saving: (f: string) => boolean = none) => V.sentDrafts(s, drafts, saving);

  test("a text that went out and is not in the deck is unsaved, with its slide number", () => {
    assert.deepEqual(run({ "notes:s-0002": { text: "n", base: "", sent: true } }), { arrived: [], unsaved: [{ field: "notes:s-0002", slide: 2 }] });
    assert.deepEqual(run({ "input:s-0001": { text: "new", base: "p", sent: true } }), { arrived: [], unsaved: [{ field: "input:s-0001", slide: 1 }] });
  });
  test("a text the deck has is arrived, also an emptied one and one with CRLF", () => {
    const s = state(); s.chapters[0].slides[1].notes = "a\r\nb";
    assert.deepEqual(run({ "notes:s-0002": { text: "a\nb", base: "", sent: true }, "notes:s-0001": { text: "", base: "x", sent: true }, "input:s-0001": { text: "p", base: "", sent: true } }, s),
      { arrived: ["notes:s-0002", "notes:s-0001", "input:s-0001"], unsaved: [] });
  });
  test("typed but not sent, or being saved now, is neither", () => {
    assert.deepEqual(run({ "notes:s-0001": { text: "n", base: "" } }), { arrived: [], unsaved: [] });
    assert.deepEqual(run({ "notes:s-0001": { text: "n", base: "", sent: true } }, state(), (f) => f === "notes:s-0001"), { arrived: [], unsaved: [] });
  });
  test("a message has arrived only when a new one has its text", () => {
    const drafts = { "input:s-0003": { text: "make it blue", base: "", sent: true, known: ["m-1"] } };
    assert.deepEqual(run(drafts, state({ messages: [msg({})] })).unsaved, [{ field: "input:s-0003", slide: 3 }]);
    assert.deepEqual(run(drafts, state({ messages: [msg({}), msg({ msgId: "m-2" })] })).arrived, ["input:s-0003"]);
  });
  test("a draft prompt that went out with its chapter has arrived", () => {
    assert.deepEqual(run({ "input:s-0003": { text: "make it blue", base: "", sent: true } }, state({ messages: [msg({})] })).arrived, ["input:s-0003"]);
  });
  test("a chapter title has arrived when the deck has it, as the server trims it", () => {
    const drafts = { "title:c-mmmm": { text: " New ", base: "M", sent: true } };
    assert.deepEqual(run(drafts), { arrived: [], unsaved: [{ field: "title:c-mmmm", slide: undefined }] });
    const s = state(); s.chapters[0].title = "New";
    assert.deepEqual(run(drafts, s), { arrived: ["title:c-mmmm"], unsaved: [] });
  });
  test("a chapter message and a deck message count only in their own thread", () => {
    const d = { text: "make it blue", base: "", sent: true, known: [] };
    const drafts = { "chapter:c-rrrr": d, "deck:all": d };
    const slide = msg({ chapterId: "c-rrrr" });
    const chapter = msg({ msgId: "m-2", kind: "chapter", id: undefined, chapterId: "c-rrrr" });
    const deck = msg({ msgId: "m-3", kind: "deck", id: undefined });
    assert.deepEqual(run(drafts, state({ messages: [slide] })), { arrived: [], unsaved: [{ field: "chapter:c-rrrr", slide: undefined }, { field: "deck:all", slide: undefined }] });
    assert.deepEqual(run(drafts, state({ messages: [slide, chapter] })).arrived, ["chapter:c-rrrr"]);
    assert.deepEqual(run(drafts, state({ messages: [slide, deck] })).arrived, ["deck:all"]);
    const old = { ...d, known: ["m-2", "m-3"] };
    assert.deepEqual(run({ "chapter:c-rrrr": old, "deck:all": old }, state({ messages: [chapter, deck] })).arrived, []);
  });
  test("slides and chapters that are gone are left alone", () => {
    const d = { text: "x", base: "", sent: true };
    assert.deepEqual(run({ "title:c-9999": d, "chapter:c-9999": d, "notes:s-9999": d }), { arrived: [], unsaved: [] });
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
    const seen: string[] = []; const calls: string[] = [];
    const api = new Api("teaching/en/t", { onState: () => {}, onError: (m) => seen.push(m) }, async (_u, init) => { calls.push(init?.method ?? "GET"); throw new TypeError("Failed to fetch"); });
    assert.equal(await api.post("undo", {}), null); assert.equal(seen.length, 1);
    assert.deepEqual(calls, ["POST", "GET"]);
  });
  test("a request that never answers times out, says so, and the next one goes out", async () => {
    const seen: string[] = []; let calls = 0;
    const api = new Api("teaching/en/t", { onState: () => {}, onError: (m) => seen.push(m) }, (_u, init) => {
      calls++;
      assert.ok(init?.signal, "every request carries a timeout signal");
      if (calls > 2) return Promise.resolve(reply(200, { state: state() }));
      return new Promise<Response>((_ok, no) => init!.signal!.addEventListener("abort", () => no(init!.signal!.reason)));
    }, 20);
    assert.equal(await api.post("undo", {}), null);
    assert.equal(seen.length, 1); assert.match(seen[0], /no answer/);
    await api.refresh();
    assert.ok(api.state);
  });
  test("an exception in onState does not reject an accepted POST", async () => {
    const seen: string[] = [];
    const api = new Api("teaching/en/t", { onState: () => { throw new Error("boom"); }, onError: (m) => seen.push(m) }, async () => reply(200, { state: state(), id: "s-1" }));
    assert.equal((await api.post("slides", {}))!.id, "s-1");
    assert.match(seen[0], /the editor could not show the deck: boom/);
  });
  test("the refusal stays the message when the read after it fails too", async () => {
    const seen: string[] = []; let n = 0;
    const api = new Api("teaching/en/t", { onState: () => {}, onError: (m) => seen.push(m) }, async () =>
      ++n === 1 ? reply(409, { error: { code: "bad", message: "no em dashes" } }) : Promise.reject(new TypeError("Failed to fetch")));
    assert.equal(await api.post("message", {}), null);
    assert.deepEqual(seen, ["no em dashes"]);
  });
  test("a failed GET does not say to check before trying again; a failed POST does", async () => {
    const seen: string[] = [];
    const api = new Api("teaching/en/t", { onState: () => {}, onError: (m) => seen.push(m) }, async () => { throw new TypeError("x"); });
    await api.refresh();
    assert.match(seen[0], /no answer from the dev server/); assert.doesNotMatch(seen[0], /trying again/);
    await api.post("undo", {});
    assert.match(seen[1], /check the deck before trying again/);
  });
  test("poll is skipped while a request is under way", async () => {
    let calls = 0; let release!: () => void;
    const api = new Api("teaching/en/t", { onState: () => {}, onError: () => {} }, async () => {
      calls++; if (calls === 1) await new Promise<void>((ok) => { release = ok; });
      return reply(200, { state: state() });
    });
    const p = api.post("undo", {});
    await api.poll();
    assert.equal(calls, 1);
    release(); await p;
    await api.poll();
    assert.equal(calls, 2);
  });
});
