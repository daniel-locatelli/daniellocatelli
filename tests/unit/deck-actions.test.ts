import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tempDeck } from "./deck-helpers";
import { sendChapter, postMessage, saveNotes, cancelMessage, repair, deckState, chapterDump } from "../../src/lib/deck/actions";
import { readLog, appendLog } from "../../src/lib/deck/log";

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
    // first call stamps the chapter id; look it up again
    await assert.rejects(sendChapter(ref, "c-zzzz"), /no chapter/);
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
    await assert.rejects(sendChapter(ref, "c-zzzz"));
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
    await assert.rejects(sendChapter(ref, "c-zzzz"));
    const ch = deckState(ref).chapters.find((c) => c.title === "Method")!;
    const msgId = await postMessage(ref, { kind: "slide", id: ch.slides[1].id!, text: "make it bigger" });
    const e = readLog(ref).entries.at(-1)!.entry;
    assert.ok(e.type === "slide-message" && e.chapterId === ch.chapterId && e.msgId === msgId);
    await assert.rejects(postMessage(ref, { kind: "slide", id: "s-zzzz", text: "x" }), /not in the deck/);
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
    await assert.rejects(sendChapter(ref, "c-zzzz"));
    const ch = deckState(ref).chapters.find((c) => c.title === "Method")!;
    const id = ch.slides[0].id!;
    await saveNotes(ref, id, "Explain slowly.");
    assert.match(readFileSync(ref.file, "utf8"), /notes: "Explain slowly."/);
    await postMessage(ref, { kind: "slide", id, text: "tighter" });
    const dump = chapterDump(ref, ch.chapterId, true);
    assert.match(dump, new RegExp(`slide ${id} \\(1 of 2 in "Method"\\)`));
    assert.match(dump, /\[queued\] Daniel: tighter/);
  });
});
