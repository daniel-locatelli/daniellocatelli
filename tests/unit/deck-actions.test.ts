import { describe, test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { sendChapter, postMessage, saveNotes, cancelMessage, repair, deckState, chapterDump, newMsgId } from "../../src/lib/deck/actions";
import { readLog, appendLog } from "../../src/lib/deck/log";
import { MSG_ID, type DeckRef } from "../../src/lib/deck/paths";
import { ensureIds, parseDeck, serializeDeck } from "../../src/lib/deck/blocks";
import { revertMessage, savePrompt, undoLast } from "../../src/lib/deck/edits";
import { withDeckLock } from "../../src/lib/deck/record";
import { getSlide, outPath, putSlide } from "../../src/lib/deck/splice";

const stampFile = (ref: DeckRef) => writeFileSync(ref.file, serializeDeck(ensureIds(parseDeck(readFileSync(ref.file, "utf8"))).deck));

const DECK = [
  "---", "Name: T", "---", "",
  "---", "title: Cover", "---", "",
  "---", "chapter: Method", "prompt: say what the loop is", "---", "",
  "---", "prompt: a quote slide", "---", "",
].join("\n");

describe("sendChapter", () => {
  test("stamps ids, logs one entry with every draft, then removes the prompts", async () => {
    const ref = tempDeck(DECK);
    const chapterId = deckState(ref).chapters[1].chapterId;
    assert.equal(chapterId, "");
    await assert.rejects(sendChapter(ref, "c-zzzz"), /no chapter/);
    stampFile(ref);
    const real = deckState(ref).chapters.find((c) => c.title === "Method")!.chapterId;
    assert.match(real, /^c-[0-9a-z]{4}$/);
    const entry = await sendChapter(ref, real);
    assert.equal(entry.type, "chapter-send");
    assert.ok(entry.type === "chapter-send" && entry.msgs.length === 2);
    assert.doesNotMatch(readFileSync(ref.file, "utf8"), /prompt:/);
    assert.equal(readLog(ref).entries.filter((e) => e.entry.type === "chapter-send").length, 1);
    assert.ok(deckState(ref).chapters.find((c) => c.chapterId === real)!.live);
  });

  test("repair removes prompts left behind by a crash after the log append", async () => {
    const ref = tempDeck(DECK);
    stampFile(ref);
    const st = deckState(ref);
    const ch = st.chapters.find((c) => c.title === "Method")!;
    // simulate: log line written, deck.mdx never patched
    appendLog(ref, { type: "chapter-send", chapterId: ch.chapterId, chapter: "Method", msgs: ch.slides.map((s, k) => ({
      id: s.id!, msgId: `m-000${k}`, prompt: k === 0 ? "say what the loop is" : "a quote slide" })) });
    assert.equal(await repair(ref), 2);
    assert.doesNotMatch(readFileSync(ref.file, "utf8"), /prompt:/);
    assert.equal(await repair(ref), 0);
  });
});

describe("messages, notes, cancel, dump", () => {
  test("a slide message carries the slide's current chapter", async () => {
    const ref = tempDeck(DECK);
    stampFile(ref);
    const ch = deckState(ref).chapters.find((c) => c.title === "Method")!;
    const msgId = await postMessage(ref, { kind: "slide", id: ch.slides[1].id!, text: "make it bigger" });
    const e = readLog(ref).entries.at(-1)!.entry;
    assert.ok(e.type === "slide-message" && e.chapterId === ch.chapterId && e.msgId === msgId);
    await assert.rejects(postMessage(ref, { kind: "slide", id: "s-zzzz", text: "x" }), (e: Error & { code?: string }) => e.code === "not-found" && /not in the deck/.test(e.message));
    await assert.rejects(postMessage(ref, { kind: "deck", text: "x".repeat(70_000) }), /too long/);
  });
  test("cancel works only on queued messages", async () => {
    const ref = tempDeck(DECK);
    const msgId = await postMessage(ref, { kind: "deck", text: "smaller titles" });
    await cancelMessage(ref, msgId);
    assert.equal(deckState(ref).messages.find((m) => m.msgId === msgId)!.status, "cancelled");
    await assert.rejects(cancelMessage(ref, msgId), /not queued/);
  });
  test("saveNotes writes the notes; chapterDump lists blocks and history", async () => {
    const ref = tempDeck(DECK);
    stampFile(ref);
    const ch = deckState(ref).chapters.find((c) => c.title === "Method")!;
    const id = ch.slides[0].id!;
    await saveNotes(ref, id, "Explain slowly.");
    assert.match(readFileSync(ref.file, "utf8"), /notes: Explain slowly\./);
    await postMessage(ref, { kind: "slide", id, text: "tighter" });
    const dump = chapterDump(ref, ch.chapterId, true);
    assert.match(dump, new RegExp(`slide ${id} \\(1 of 2 in "Method"\\)`));
    assert.match(dump, /\[queued\] Daniel: tighter/);
  });
});

// Fix round 1
const IDS_DECK = [
  "---", "Name: T", "---", "",
  "---", "id: s-aaaa", "title: Cover", "---", "",
  "---", "id: s-bbbb", "chapter: Method", "chapterId: c-mmmm", "prompt: say what the loop is", "---", "",
  "---", "id: s-cccc", "prompt: a quote slide", "---", "",
].join("\n");
const BROKEN_DECK = IDS_DECK.replace("Name: T\n---\n", "Name: T\n---\n\n{ unclosed\n");

describe("failure ordering", () => {
  test("sendChapter on a deck that does not compile throws compile-error and logs nothing", async () => {
    const ref = tempDeck(BROKEN_DECK);
    await assert.rejects(sendChapter(ref, "c-mmmm"), (e: Error & { code?: string }) => e.code === "compile-error");
    assert.equal(readLog(ref).entries.length, 0);
    assert.match(readFileSync(ref.file, "utf8"), /prompt: say what/);
  });
  test("repair still removes leftover prompts when another slide's MDX is broken", async () => {
    const ref = tempDeck(BROKEN_DECK);
    appendLog(ref, { type: "chapter-send", chapterId: "c-mmmm", chapter: "Method", msgs: [
      { id: "s-bbbb", msgId: "m-0001", prompt: "say what the loop is" },
      { id: "s-cccc", msgId: "m-0002", prompt: "a quote slide" }] });
    assert.equal(await repair(ref), 2);
    assert.doesNotMatch(readFileSync(ref.file, "utf8"), /prompt:/);
  });
});

describe("byte cap", () => {
  test("multibyte text under 65536 characters but over 65536 bytes is rejected", async () => {
    const ref = tempDeck(IDS_DECK);
    const text = "é".repeat(40_000);
    assert.ok(text.length < 65_536 && Buffer.byteLength(text) > 65_536);
    await assert.rejects(postMessage(ref, { kind: "deck", text }), /bytes/);
    await assert.rejects(saveNotes(ref, "s-bbbb", text), /bytes/);
  });
});

describe("repair is conservative", () => {
  test("a retyped prompt with the same text after a completed send is left alone", async () => {
    const ref = tempDeck(IDS_DECK);
    await sendChapter(ref, "c-mmmm");
    const retyped = readFileSync(ref.file, "utf8").replace("id: s-cccc\n", "id: s-cccc\nprompt: a quote slide\n");
    writeFileSync(ref.file, retyped);
    assert.equal(await repair(ref), 0);
    assert.match(readFileSync(ref.file, "utf8"), /prompt: a quote slide/);
  });
  test("only the latest send naming a slide is considered", async () => {
    const ref = tempDeck(IDS_DECK);
    const m = (id: string, msgId: string, prompt: string) => ({ id, msgId, prompt });
    appendLog(ref, { type: "chapter-send", chapterId: "c-mmmm", chapter: "Method", msgs: [m("s-cccc", "m-0001", "a quote slide")] });
    appendLog(ref, { type: "chapter-send", chapterId: "c-mmmm", chapter: "Method", msgs: [m("s-bbbb", "m-0002", "say what the loop is"), m("s-cccc", "m-0003", "a quote slide")] });
    assert.equal(await repair(ref), 2);
  });
});

describe("postMessage validation", () => {
  test("rejects a chapter message for an unknown chapter", async () => {
    const ref = tempDeck(IDS_DECK);
    await assert.rejects(postMessage(ref, { kind: "chapter", chapterId: "c-zzzz", text: "x" }), (e: Error & { code?: string }) => e.code === "not-found");
    await assert.rejects(postMessage(ref, { kind: "chapter", chapterId: "", text: "x" }), /no chapter/);
    await postMessage(ref, { kind: "chapter", chapterId: "c-mmmm", text: "x" });
  });
  test("rejects a slide message when the chapter has no id yet", async () => {
    const ref = tempDeck(DECK);
    const body = readFileSync(ref.file, "utf8").replace("title: Cover", "id: s-aaaa\ntitle: Cover").replace("chapter: Method", "id: s-bbbb\nchapter: Method");
    writeFileSync(ref.file, body);
    await assert.rejects(postMessage(ref, { kind: "slide", id: "s-bbbb", text: "x" }), /no id yet/);
    assert.equal(readLog(ref).entries.length, 0);
  });
  test("rejects empty or whitespace-only text", async () => {
    const ref = tempDeck(IDS_DECK);
    await assert.rejects(postMessage(ref, { kind: "deck", text: "  \n" }), /empty/);
  });
});

describe("msgId uniqueness", () => {
  const seq = (...ids: string[]) => { let k = 0; return () => ids[Math.min(k++, ids.length - 1)]; };

  test("newMsgId carries at least 6 random bytes and fits MSG_ID", () => {
    const id = newMsgId();
    assert.match(id, MSG_ID);
    assert.ok(id.length >= 2 + 12 + 1);
  });

  test("sendChapter regenerates ids that clash within the batch and with the log", async () => {
    const ref = tempDeck(DECK);
    stampFile(ref);
    const real = deckState(ref).chapters.find((c) => c.title === "Method")!.chapterId;
    appendLog(ref, { type: "deck-message", msgId: "m-aaaa", text: "old" });
    const entry = await sendChapter(ref, real, seq("m-aaaa", "m-bbbb", "m-bbbb", "m-cccc"));
    const ids = entry.type === "chapter-send" ? entry.msgs.map((m) => m.msgId) : [];
    assert.deepEqual(ids, ["m-bbbb", "m-cccc"]);
  });

  test("postMessage regenerates an id already in the log", async () => {
    const ref = tempDeck(DECK);
    appendLog(ref, { type: "deck-message", msgId: "m-aaaa", text: "old" });
    assert.equal(await postMessage(ref, { kind: "deck", text: "new" }, seq("m-aaaa", "m-bbbb")), "m-bbbb");
  });
});

describe("chapterDump marks spliced messages", () => {
  test("history shows [spliced] on a message whose put landed", () => {
    const ref = tempDeck("---\nName: T\n---\n\n---\nid: s-0001\nchapter: M\nchapterId: c-meth\ntitle: A\n---\n");
    appendLog(ref, { type: "slide-message", chapterId: "c-meth", id: "s-0001", msgId: "m-aaaa", text: "make it blue" });
    assert.doesNotMatch(chapterDump(ref, "c-meth", true), /\[spliced\]/);
    appendLog(ref, { type: "spliced", msgId: "m-aaaa", id: "s-0001", previous: "x" });
    assert.match(chapterDump(ref, "c-meth", true), /\[queued\] \[spliced\] Daniel: make it blue|\[spliced\].*make it blue/);
  });
});

const text = (ref: DeckRef) => readFileSync(ref.file, "utf8");
const types = (ref: DeckRef) => readLog(ref).entries.map((e) => e.entry.type);
/** A send that died between its log line and the deck write. */
const crashedSend = (ref: DeckRef) => appendLog(ref, { type: "chapter-send", chapterId: "c-mmmm", chapter: "Method", msgs: [
  { id: "s-bbbb", msgId: "m-0001", prompt: "say what the loop is" },
  { id: "s-cccc", msgId: "m-0002", prompt: "a quote slide" }] });

describe("a prompt typed again after a send", () => {
  test("with the same text it stays, until it is sent", async () => {
    const ref = tempDeck(IDS_DECK.replace("prompt: a quote slide\n", ""));
    await sendChapter(ref, "c-mmmm");
    await savePrompt(ref, "s-bbbb", "say what the loop is");
    assert.equal(await repair(ref), 0);
    assert.match(text(ref), /prompt: say what/);
    await savePrompt(ref, "s-bbbb", "other");
    await undoLast(ref);
    assert.equal(await repair(ref), 0);
    assert.match(text(ref), /prompt: say what/);
    await sendChapter(ref, "c-mmmm");
    assert.doesNotMatch(text(ref), /prompt:/);
  });
  test("after a crashed send only the retyped prompt stays", async () => {
    const ref = tempDeck(IDS_DECK);
    crashedSend(ref);
    await savePrompt(ref, "s-bbbb", "new");
    assert.equal(await repair(ref), 1);
    assert.match(text(ref), /prompt: new/);
    assert.doesNotMatch(text(ref), /a quote slide/);
  });
  test("an undone edit does not count: the sent text is back and goes", async () => {
    const ref = tempDeck(IDS_DECK);
    crashedSend(ref);
    await savePrompt(ref, "s-bbbb", "new");
    await undoLast(ref);
    assert.equal(await repair(ref), 2);
    assert.doesNotMatch(text(ref), /prompt:/);
  });
});

describe("a second send after a crashed one", () => {
  test("does not send the same prompts again", async () => {
    const ref = tempDeck(IDS_DECK);
    crashedSend(ref);
    await assert.rejects(sendChapter(ref, "c-mmmm"), /no draft prompts/);
    assert.deepEqual(types(ref), ["chapter-send"]);
    assert.doesNotMatch(text(ref), /prompt:/);
  });
  test("sends only what is new", async () => {
    const ref = tempDeck(IDS_DECK + "\n---\nid: s-dddd\nprompt: fresh\n---\n");
    crashedSend(ref);
    const e = await sendChapter(ref, "c-mmmm");
    assert.deepEqual(e.type === "chapter-send" && e.msgs.map((m) => m.prompt), ["fresh"]);
    assert.doesNotMatch(text(ref), /prompt:/);
  });
});

describe("ids are written by an accepted send only", () => {
  const UNSTAMPED = IDS_DECK.replace("id: s-aaaa\n", "");
  const refused: [string, string, string][] = [
    ["unknown chapter", UNSTAMPED, "c-zzzz"],
    ["no drafts", UNSTAMPED.replace(/prompt: .*\n/g, ""), "c-mmmm"],
    ["does not compile", UNSTAMPED.replace("Name: T\n---\n", "Name: T\n---\n\n{ unclosed\n"), "c-mmmm"],
  ];
  for (const [name, source, chapterId] of refused) {
    test(`refused (${name}): the file keeps its bytes`, async () => {
      const ref = tempDeck(source);
      await assert.rejects(sendChapter(ref, chapterId));
      assert.equal(text(ref), source);
      assert.deepEqual(types(ref), []);
    });
  }
  test("accepted: the ids are in the file before the log line", async () => {
    const ref = tempDeck(UNSTAMPED);
    const log = join(ref.work, "log.jsonl");
    mkdirSync(ref.work, { recursive: true });
    appendFileSync(log, "");
    chmodSync(log, 0o444);
    try { await assert.rejects(sendChapter(ref, "c-mmmm")); } finally { chmodSync(log, 0o644); }
    assert.match(text(ref), /id: s-\w{4}\ntitle: Cover/);
    assert.match(text(ref), /prompt: say what/);
    await sendChapter(ref, "c-mmmm");
    assert.doesNotMatch(text(ref), /prompt:/);
  });
});

describe("what state and history say about taking back", () => {
  const spliced = async () => {
    const ref = tempDeck(IDS_DECK);
    const m = await postMessage(ref, { kind: "slide", id: "s-bbbb", text: "bigger" });
    await getSlide(ref, "s-bbbb", m);
    writeFileSync(outPath(ref, m), "---\ntitle: By worker\n---\n");
    await putSlide(ref, "s-bbbb", m);
    appendLog(ref, { type: "status", msgId: m, status: "done" });
    return { ref, m };
  };
  test("undo and canRevert need the stored change", async () => {
    const { ref } = await spliced();
    await savePrompt(ref, "s-aaaa", "x");
    assert.equal(deckState(ref).undo, "edit prompt");
    assert.equal(deckState(ref).messages[0].canRevert, true);
    rmSync(join(ref.work, "changes"), { recursive: true });
    assert.equal(deckState(ref).undo, undefined);
    assert.equal(deckState(ref).messages[0].canRevert, false);
  });
  test("a reverted message is [reverted], not [spliced]", async () => {
    const { ref, m } = await spliced();
    assert.match(chapterDump(ref, "c-mmmm", true), /\[done\] \[spliced\] Daniel: bigger/);
    await revertMessage(ref, m);
    assert.match(chapterDump(ref, "c-mmmm", true), /\[done\] \[reverted\] Daniel: bigger/);
  });
});

const cli = (ref: DeckRef, cmd: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, ["--import", "tsx", "src/scripts/deck.ts", cmd, ref.key, ...args], { encoding: "utf8", env: { ...process.env, DECK_ROOT: ref.root } });
  return { exit: r.status, out: r.stdout, err: r.stderr };
};

describe("deck stamp", () => {
  test("a deck without ids can then be sent, got and put; a second run changes nothing", () => {
    const ref = tempDeck(DECK);
    assert.deepEqual(cli(ref, "stamp"), { exit: 0, out: '{"changed":true}\n', err: "" });
    const stamped = text(ref);
    assert.equal(stamped.replace(/^(id: s|chapterId: c)-\w{4}\n/gm, ""), DECK);
    assert.deepEqual(cli(ref, "stamp"), { exit: 0, out: '{"changed":false}\n', err: "" });
    assert.equal(text(ref), stamped);
    const sent = cli(ref, "send-chapter", deckState(ref).chapters[1].chapterId);
    assert.equal(sent.exit, 0, sent.err);
    const { id, msgId } = JSON.parse(sent.out).msgs[0];
    assert.equal(cli(ref, "get", id, "--msg", msgId).exit, 0);
    writeFileSync(outPath(ref, msgId), "---\ntitle: By worker\n---\n");
    assert.equal(cli(ref, "put", id, "--msg", msgId).exit, 0);
    assert.match(text(ref), /title: By worker/);
  });
  const refused: [string, string, number][] = [
    ["broken YAML", DECK + "\n---\ntitle: [x\n---\n", 2],
    ["does not compile", DECK.replace("Name: T\n---\n", "Name: T\n---\n\n{ unclosed\n"), 5],
  ];
  for (const [name, source, exit] of refused) {
    test(`refused (${name}): the file keeps its bytes`, () => {
      const ref = tempDeck(source);
      const r = cli(ref, "stamp");
      assert.equal(r.exit, exit);
      assert.match(r.err, exit === 5 ? /^compile-error: / : /^bad-input: .*YAML does not parse/);
      assert.equal(text(ref), source);
    });
  }
  test("the hint for a chapter without an id names the command", async () => {
    const ref = tempDeck(DECK.replace("chapter: Method", "id: s-bbbb\nchapter: Method"));
    await assert.rejects(postMessage(ref, { kind: "slide", id: "s-bbbb", text: "x" }), /deck stamp/);
  });
});

describe("postMessage and the deck lock", () => {
  test("a message waits for the write under way, and is refused when its slide went", async () => {
    const ref = tempDeck(IDS_DECK);
    let posted: Promise<unknown> | undefined;
    await withDeckLock(ref, async () => {
      posted = postMessage(ref, { kind: "slide", id: "s-cccc", text: "x" }).catch((e: Error & { code?: string }) => e.code);
      await new Promise((r) => setTimeout(r, 100));
      assert.deepEqual(types(ref), []);
      writeFileSync(ref.file, IDS_DECK.replace("---\nid: s-cccc\nprompt: a quote slide\n---\n", ""));
    });
    assert.equal(await posted, "not-found");
    assert.deepEqual(types(ref), []);
  });
  test("a deck message still goes out when the deck does not parse", async () => {
    const ref = tempDeck(IDS_DECK + "\n---\ntitle: [x\n---\n");
    await postMessage(ref, { kind: "deck", text: "x" });
    assert.deepEqual(types(ref), ["deck-message"]);
  });
});
