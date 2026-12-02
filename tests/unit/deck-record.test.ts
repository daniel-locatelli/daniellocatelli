import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { cancelMessage, repair, saveNotes, sendChapter } from "../../src/lib/deck/actions";
import { parseDeck } from "../../src/lib/deck/blocks";
import { hasChange } from "../../src/lib/deck/changes";
import { appendLog, readLog, type NewEntry } from "../../src/lib/deck/log";
import type { DeckRef } from "../../src/lib/deck/paths";
import { withDeckLock } from "../../src/lib/deck/record";
import { readDeck, writeDeck } from "../../src/lib/deck/splice";

const DECK = "---\nName: T\n---\n\n---\nid: s-0001\ntitle: A\n---\n\n---\nid: s-0002\ntitle: B\n---\n";
const NEXT = DECK.replace("title: A", "title: X");
const EDIT: NewEntry = { type: "edit", changeId: "e-0001", label: "rename" };
const pending = (ref: DeckRef) => join(ref.work, "pending.json");
const tmp = (ref: DeckRef) => join(ref.work, `deck.mdx.tmp-${process.pid}`);
const text = (ref: DeckRef) => readFileSync(ref.file, "utf8");
const logged = (ref: DeckRef) => readLog(ref).entries.map(({ entry }) => ("changeId" in entry ? `${entry.type} ${entry.changeId}` : entry.type));
const recover = (ref: DeckRef) => withDeckLock(ref, () => undefined);
const edit = (ref: DeckRef, log: NewEntry[] = [EDIT], rename?: (a: string, b: string) => void) =>
  withDeckLock(ref, () => writeDeck(ref, parseDeck(NEXT), { rename, record: { log, change: { id: "e-0001", before: readDeck(ref) } } }));

/** What a process leaves that dies right after the rename: new deck, change and pending record, no log line. */
async function afterRename(log: NewEntry[] = [EDIT]): Promise<DeckRef> {
  const ref = tempDeck(DECK);
  const file = join(ref.work, "log.jsonl");
  mkdirSync(ref.work, { recursive: true });
  appendFileSync(file, "");
  chmodSync(file, 0o444);
  try { await assert.rejects(edit(ref, log)); } finally { chmodSync(file, 0o644); }
  assert.equal(text(ref), NEXT);
  assert.ok(existsSync(pending(ref)));
  return ref;
}
/** One step earlier: the deck is still the old one and the new text waits in the temp file. */
async function beforeRename(): Promise<DeckRef> {
  const ref = await afterRename();
  writeFileSync(tmp(ref), NEXT);
  writeFileSync(ref.file, DECK);
  return ref;
}
function assertDiscarded(ref: DeckRef): void {
  assert.deepEqual(logged(ref), []);
  assert.deepEqual(readdirSync(join(ref.work, "changes")), []);
  assert.equal(existsSync(pending(ref)), false);
  assert.equal(existsSync(tmp(ref)), false);
}
function assertLogged(ref: DeckRef): void {
  assert.deepEqual(logged(ref), ["edit e-0001"]);
  assert.ok(hasChange(ref, "e-0001"));
  assert.equal(existsSync(pending(ref)), false);
}

describe("recorded writes", () => {
  test("a finished write leaves the change, the log line and no pending record", async () => {
    const ref = tempDeck(DECK);
    await edit(ref);
    assertLogged(ref);
  });
  test("several entries without a change", async () => {
    const ref = tempDeck(DECK);
    const log: NewEntry[] = [{ type: "undone", changeId: "e-000a" }, { type: "undone", changeId: "e-000b" }];
    await withDeckLock(ref, () => writeDeck(ref, parseDeck(NEXT), { record: { log } }));
    assert.deepEqual(logged(ref), ["undone e-000a", "undone e-000b"]);
    assert.equal(existsSync(join(ref.work, "changes")), false);
  });
  test("a locked deck and another device: the write lands and is logged, even when the first temp file cannot be deleted", async () => {
    const ref = tempDeck(DECK);
    const codes = ["EBUSY", "EXDEV", "EPERM"];
    await edit(ref, [EDIT], (from, to) => {
      const code = codes.shift();
      if (code) throw Object.assign(new Error(code), { code });
      renameSync(from, to);
      rmSync(tmp(ref));
      mkdirSync(tmp(ref)); // cannot be unlinked, like a locked file
    });
    assert.equal(text(ref), NEXT);
    assertLogged(ref);
  });
  test("a failed rename discards the record at once", async () => {
    const ref = tempDeck(DECK);
    await assert.rejects(edit(ref, [EDIT], () => { throw new Error("no"); }), /no/);
    assert.equal(text(ref), DECK);
    assertDiscarded(ref);
  });
});

describe("recovery", () => {
  test("died after the rename: logged once, however often it runs", async () => {
    const ref = await afterRename();
    const record = readFileSync(pending(ref));
    await recover(ref);
    assertLogged(ref);
    writeFileSync(pending(ref), record); // died after the log line, before the record was deleted
    await recover(ref);
    await recover(ref);
    assertLogged(ref);
  });
  test("a logged write keeps its change even when the deck has the old text again", async () => {
    const ref = await afterRename();
    const record = readFileSync(pending(ref));
    await recover(ref);
    writeFileSync(pending(ref), record);
    writeFileSync(ref.file, DECK);
    await recover(ref);
    assertLogged(ref);
  });
  test("died between two entries: only the missing one is added", async () => {
    const a: NewEntry = { type: "undone", changeId: "e-000a" };
    const b: NewEntry = { type: "undone", changeId: "e-000b" };
    const ref = await afterRename([a, b]);
    appendLog(ref, a);
    appendLog(ref, { type: "style-approved" }); // another process, without the lock
    await recover(ref);
    assert.deepEqual(logged(ref), ["undone e-000a", "style-approved", "undone e-000b"]);
  });
  test("died in the middle of a log line: the entry is added whole", async () => {
    const ref = await afterRename();
    appendFileSync(join(ref.work, "log.jsonl"), '{"type":"edit","chan');
    await recover(ref);
    assertLogged(ref);
  });
  test("edited by hand after the write: still logged", async () => {
    const ref = await afterRename();
    writeFileSync(ref.file, NEXT.replace("title: B", "title: B2"));
    await recover(ref);
    assertLogged(ref);
  });
  test("died before the rename: discarded", async () => {
    const ref = await beforeRename();
    await recover(ref);
    assertDiscarded(ref);
    assert.equal(text(ref), DECK);
    await edit(ref);
    assertLogged(ref);
  });
  test("died before the rename, then edited by hand: discarded", async () => {
    const ref = await beforeRename();
    writeFileSync(ref.file, DECK.replace("title: B", "title: B2"));
    await recover(ref);
    assertDiscarded(ref);
  });
  test("a torn or empty pending.json is discarded", async () => {
    const whole = readFileSync(pending(await afterRename()), "utf8");
    for (const keep of [0, 20, whole.length - 1]) {
      const ref = tempDeck(DECK);
      mkdirSync(ref.work, { recursive: true });
      writeFileSync(pending(ref), whole.slice(0, keep));
      await recover(ref);
      assert.equal(existsSync(pending(ref)), false);
      assert.deepEqual(logged(ref), []);
      await edit(ref);
      assertLogged(ref);
    }
  });
  const actions: [string, (ref: DeckRef) => Promise<unknown>][] = [
    ["repair", (ref) => repair(ref)],
    ["cancelMessage", (ref) => assert.rejects(cancelMessage(ref, "m-9999"))],
    ["sendChapter", (ref) => assert.rejects(sendChapter(ref, "c-zzzz"))],
  ];
  for (const [name, op] of actions) {
    test(`${name} recovers first`, async () => {
      const ref = await afterRename();
      await op(ref);
      assertLogged(ref);
    });
  }
  test("saveNotes recovers first, then logs its own edit", async () => {
    const ref = await afterRename();
    await saveNotes(ref, "s-0001", "hi");
    const [recovered, own, ...rest] = logged(ref);
    assert.equal(recovered, "edit e-0001");
    assert.match(own, /^edit e-(?!0001$)/);
    assert.deepEqual(rest, []);
    assert.ok(hasChange(ref, "e-0001"));
    assert.equal(existsSync(pending(ref)), false);
  });
});
