import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { loadChange, saveChange } from "../../src/lib/deck/changes";
import { getField, serializeDeck, slideSegs } from "../../src/lib/deck/blocks";
import { undoChange } from "../../src/lib/deck/merge";
import { readLog } from "../../src/lib/deck/log";
import { getSlide, insertAfter, outPath, putSlide, readDeck, removeSlide } from "../../src/lib/deck/splice";
import type { DeckRef } from "../../src/lib/deck/paths";

const DECK = "---\nName: T\n---\n\n---\nid: s-0001\ntitle: A\n---\n\n---\nid: s-0002\ntitle: B\n---\n";
const stage = (ref: DeckRef, msgId: string, text: string) => {
  mkdirSync(join(ref.work, "out"), { recursive: true });
  writeFileSync(outPath(ref, msgId), text);
};
// What a second `deck get` would leave: getSlide refuses once the message has spliced the slide, so the test writes the base itself.
const rebase = (ref: DeckRef, msgId: string, id: string) => {
  const seg = readDeck(ref).segments.find((s) => s.kind === "slide" && getField(s, "id") === id);
  writeFileSync(join(ref.work, "out", msgId + ".base.mdx"), (seg as { body: string }).body);
};
const spliced = (ref: DeckRef) => readLog(ref).entries.flatMap(({ entry }) => (entry.type === "spliced" ? [entry] : []));

describe("changes", () => {
  test("round-trips, keeps the newest 100, refuses an unknown one", () => {
    const ref = tempDeck(DECK);
    for (let k = 0; k < 103; k++) saveChange(ref, `e-${String(k).padStart(4, "0")}`, DECK, DECK.replace("A", "X"));
    assert.equal(readdirSync(join(ref.work, "changes")).length, 200);
    assert.equal(serializeDeck(loadChange(ref, "e-0102").before), DECK);
    assert.throws(() => loadChange(ref, "e-9999"), /no longer/);
  });
  test("put records the whole deck before and after", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: New\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    const e = spliced(ref)[0];
    const c = loadChange(ref, e.changeId!);
    assert.equal(serializeDeck(c.before), DECK);
    assert.equal(serializeDeck(c.after), readFileSync(ref.file, "utf8"));
  });
  test("a put retried after a lost log line still carries its change", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: New\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    writeFileSync(join(ref.work, "log.jsonl"), "");
    await putSlide(ref, "s-0001", "m-0001");
    assert.ok(spliced(ref)[0].changeId);
  });
  test("a repeated insert-after returns the same slide, a repeated delete does nothing", async () => {
    const ref = tempDeck(DECK);
    stage(ref, "m-0001", "---\ntitle: N\n---\n");
    const id = await insertAfter(ref, "s-0001", "m-0001");
    assert.equal(await insertAfter(ref, "s-0001", "m-0001"), id);
    assert.equal(slideSegs(readDeck(ref)).length, 3);
    stage(ref, "m-0001", "---\ntitle: Second one\n---\n");
    assert.notEqual(await insertAfter(ref, "s-0001", "m-0001"), id);
    await removeSlide(ref, "s-0002", "m-0002");
    await removeSlide(ref, "s-0002", "m-0002");
    assert.equal(spliced(ref).filter((e) => e.removed).length, 1);
  });
  test("a refused splice leaves no change, history or log", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "<Slide>\n  <div>\n</Slide>\n");
    await assert.rejects(putSlide(ref, "s-0001", "m-0001"));
    assert.equal(existsSync(join(ref.work, "changes")), false);
    assert.equal(existsSync(join(ref.work, "history")), false);
    assert.equal(readLog(ref).entries.length, 0);
  });
  test("every splice records decks whose slides all have an id, even when others had none", async () => {
    const NOID = DECK + "\n---\ntitle: Loose\n---\n";
    const ref = tempDeck(NOID);
    const allIds = (d: ReturnType<typeof readDeck>) => slideSegs(d).every((s) => getField(s, "id"));
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: New\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0002", "---\ntitle: Ins\n---\n");
    await insertAfter(ref, "s-0001", "m-0002");
    await removeSlide(ref, "s-0002", "m-0003");
    const changes = spliced(ref);
    assert.equal(changes.length, 3);
    for (const e of changes) {
      const c = loadChange(ref, e.changeId!);
      assert.ok(allIds(c.before) && allIds(c.after), e.changeId);
    }
    assert.equal(serializeDeck(loadChange(ref, changes[2].changeId!).after), readFileSync(ref.file, "utf8"));
  });
  test("two puts of one slide under one message keep two changes that undo newest first to the original", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: One\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    rebase(ref, "m-0001", "s-0001");
    stage(ref, "m-0001", "---\ntitle: Two\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    const es = spliced(ref);
    assert.equal(es.length, 2);
    assert.notEqual(es[0].changeId, es[1].changeId);
    let cur = readDeck(ref);
    for (const e of [es[1], es[0]]) {
      const c = loadChange(ref, e.changeId!);
      cur = undoChange(c.before, c.after, cur);
    }
    assert.equal(serializeDeck(cur), DECK);
  });
  test("a second put whose log line is lost is logged again with its own change", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: One\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    const first = spliced(ref)[0];
    rebase(ref, "m-0001", "s-0001");
    stage(ref, "m-0001", "---\ntitle: Two\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    const second = spliced(ref)[1];
    writeFileSync(join(ref.work, "log.jsonl"), JSON.stringify({ deck: ref.key, ts: "t", ...first }) + "\n");
    await putSlide(ref, "s-0001", "m-0001");
    const es = spliced(ref);
    assert.equal(es.length, 2);
    assert.equal(es[1].changeId, second.changeId);
    await putSlide(ref, "s-0001", "m-0001");
    assert.equal(spliced(ref).length, 2);
  });
});
