import { describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import fs, { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { cancelMessage, repair, saveNotes, sendChapter } from "../../src/lib/deck/actions";
import { parseDeck } from "../../src/lib/deck/blocks";
import { hasChange } from "../../src/lib/deck/changes";
import * as E from "../../src/lib/deck/edits";
import type { DeckError } from "../../src/lib/deck/errors";
import { appendLog, readLog, type NewEntry } from "../../src/lib/deck/log";
import type { DeckRef } from "../../src/lib/deck/paths";
import { withDeckLock } from "../../src/lib/deck/record";
import { getSlide, insertAfter, outPath, putSlide, readDeck, removeSlide, writeDeck } from "../../src/lib/deck/splice";

const DECK = "---\nName: T\n---\n\n---\nid: s-0001\ntitle: A\n---\n\n---\nid: s-0002\ntitle: B\n---\n";
const NEXT = DECK.replace("title: A", "title: X");
const EDIT: NewEntry = { type: "edit", changeId: "e-0001", label: "rename" };
const pending = (ref: DeckRef) => join(ref.work, "pending.json");
const tmp = (ref: DeckRef) => join(ref.work, `deck.mdx.tmp-${process.pid}`);
const text = (ref: DeckRef) => readFileSync(ref.file, "utf8");
const logged = (ref: DeckRef) => readLog(ref).entries.map(({ entry }) => ("changeId" in entry ? `${entry.type} ${entry.changeId}` : entry.type));
const recover = (ref: DeckRef) => withDeckLock(ref, () => undefined);
const edit = (ref: DeckRef, log: NewEntry[] = [EDIT], rename?: (a: string, b: string) => void) =>
  withDeckLock(ref, () => writeDeck(ref, readDeck(ref), parseDeck(NEXT), { rename, record: { log, change: { id: "e-0001", before: readDeck(ref) } } }));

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
    await withDeckLock(ref, () => writeDeck(ref, readDeck(ref), parseDeck(NEXT), { record: { log } }));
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

describe("a hand edit made during a write is kept", () => {
  const FULL = "---\nName: T\nStyle: new\n---\n\n---\nid: s-0001\nchapter: M\nchapterId: c-mmmm\nprompt: draw\ntitle: A\n---\n\n---\nid: s-0002\ntitle: B\n---\n";
  const isConflict = (e: DeckError) => e.code === "conflict" && /edited/.test(e.message);
  const staged = (ref: DeckRef) => {
    mkdirSync(join(ref.work, "out"), { recursive: true });
    writeFileSync(outPath(ref, "m-0001"), "---\ntitle: By worker\n---\n");
  };
  const got = async (ref: DeckRef) => { await getSlide(ref, "s-0002", "m-0001"); staged(ref); };
  const send: NewEntry = { type: "chapter-send", chapterId: "c-mmmm", chapter: "M", msgs: [{ id: "s-0001", msgId: "m-0009", prompt: "draw" }] };
  const ops: [string, (ref: DeckRef) => unknown, (ref: DeckRef) => Promise<unknown>][] = [
    ["a browser edit", () => undefined, (r) => E.saveNotesEdit(r, "s-0001", "x")],
    ["undo", (r) => E.saveNotesEdit(r, "s-0001", "x"), (r) => E.undoLast(r)],
    ["revert", async (r) => {
      appendLog(r, { type: "deck-message", msgId: "m-0001", text: "x" });
      await got(r);
      await putSlide(r, "s-0002", "m-0001");
      appendLog(r, { type: "status", msgId: "m-0001", status: "done" });
    }, (r) => E.revertMessage(r, "m-0001")],
    ["approve style", () => undefined, (r) => E.approveStyle(r)],
    ["put", got, (r) => putSlide(r, "s-0002", "m-0001")],
    ["insert-after", staged, (r) => insertAfter(r, "s-0002", "m-0001")],
    ["delete", () => undefined, (r) => removeSlide(r, "s-0002", "m-0001")],
    ["send", () => undefined, (r) => sendChapter(r, "c-mmmm")],
    ["send that stamps ids", (r) => writeFileSync(r.file, FULL.replace("id: s-0002\n", "")), (r) => sendChapter(r, "c-mmmm")],
    ["repair", (r) => appendLog(r, send), (r) => repair(r)],
  ];
  /** Runs `op`; the file is edited by hand directly after the first call of `name` on a path that ends in `path`. */
  async function during(ref: DeckRef, name: "readFileSync" | "mkdirSync", path: string, op: () => Promise<unknown>): Promise<string> {
    const hand = `${text(ref)}\n{/* by hand */}\n`;
    const real = fs[name] as (...a: unknown[]) => unknown;
    let done = false;
    mock.method(fs, name, (...a: unknown[]) => {
      const out = real(...a);
      if (!done && String(a[0]).endsWith(path)) { done = true; writeFileSync(ref.file, hand); }
      return out;
    });
    syncBuiltinESMExports();
    try { await assert.rejects(op(), isConflict); } finally { mock.restoreAll(); syncBuiltinESMExports(); }
    assert.ok(done);
    return hand;
  }
  const changes = (ref: DeckRef) => (existsSync(join(ref.work, "changes")) ? readdirSync(join(ref.work, "changes")) : []);
  for (const [name, prepare, op] of ops) {
    for (const [when, fn, path] of [["after the deck was read", "readFileSync", "deck.mdx"], ["after the compile check", "mkdirSync", "history"]] as const) {
      test(`${name}, ${when}`, async () => {
        const ref = tempDeck(FULL);
        await prepare(ref);
        const [log, stored] = [logged(ref), changes(ref)];
        const hand = await during(ref, fn, path, () => op(ref));
        const live = name === "send" && fn === "mkdirSync"; // behind the log line a send counts; the next repair removes its prompts
        for (let k = 0; k < 2; k++) {
          assert.equal(text(ref), hand);
          assert.equal(existsSync(pending(ref)), false);
          assert.equal(existsSync(tmp(ref)), false);
          assert.deepEqual(changes(ref), stored);
          assert.deepEqual(logged(ref), live ? [...log, "chapter-send"] : log);
          await recover(ref);
        }
        if (!live) return;
        assert.equal(await repair(ref), 1);
        assert.equal(text(ref), hand.replace("prompt: draw\n", ""));
      });
    }
  }

  const HAND = DECK.replace("title: B", "title: by hand");
  for (const first of ["EBUSY", "EXDEV"]) {
    test(`while the rename is retried (${first})`, async () => {
      const ref = tempDeck(DECK);
      let calls = 0;
      await assert.rejects(edit(ref, [EDIT], (from, to) => {
        if (calls++) return renameSync(from, to);
        writeFileSync(ref.file, HAND);
        throw Object.assign(new Error(first), { code: first });
      }), isConflict);
      assert.equal(calls, 1);
      assert.equal(text(ref), HAND);
      assertDiscarded(ref);
      assert.equal(existsSync(`${ref.file}.tmp-${process.pid}`), false);
    });
  }
  test("a record that cannot be deleted at once is still discarded by the next recovery", async () => {
    const ref = tempDeck(DECK);
    const real = fs.rmSync;
    mock.method(fs, "rmSync", (...a: Parameters<typeof real>) => {
      if (String(a[0]).endsWith("pending.json")) throw Object.assign(new Error("no"), { code: "EIO" });
      return real(...a);
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(edit(ref, [EDIT], () => { writeFileSync(ref.file, HAND); throw new Error("no"); }));
    } finally { mock.restoreAll(); syncBuiltinESMExports(); }
    assert.ok(existsSync(pending(ref)));
    await recover(ref);
    assertDiscarded(ref);
    assert.equal(text(ref), HAND);
  });
  test("a deck file that is gone is not written again", async () => {
    const ref = tempDeck(DECK);
    let calls = 0;
    await assert.rejects(edit(ref, [EDIT], (from, to) => {
      if (calls++) return renameSync(from, to);
      rmSync(ref.file);
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    }), isConflict);
    assert.equal(existsSync(ref.file), false);
  });
});
