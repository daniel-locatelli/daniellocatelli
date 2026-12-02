import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { loadChange, saveChange } from "../../src/lib/deck/changes";
import { ensureIds, getField, serializeDeck, slideSegs } from "../../src/lib/deck/blocks";
import { undoChange } from "../../src/lib/deck/merge";
import { readLog } from "../../src/lib/deck/log";
import { getSlide, insertAfter, outPath, putSlide, readDeck, removeSlide } from "../../src/lib/deck/splice";
import type { DeckError } from "../../src/lib/deck/errors";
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

const text = (ref: DeckRef) => readFileSync(ref.file, "utf8");
const codeIs = (c: string) => (e: unknown) => (e as DeckError).code === c;
/** Runs a splice that dies between the deck write and the log line: the log is read-only, so it can be read but not appended to. */
const dieBeforeLog = async (ref: DeckRef, run: () => Promise<unknown>) => {
  const log = join(ref.work, "log.jsonl");
  mkdirSync(ref.work, { recursive: true });
  appendFileSync(log, "");
  chmodSync(log, 0o444);
  try { await assert.rejects(run()); } finally { chmodSync(log, 0o644); }
};
const undoAll = (ref: DeckRef) => {
  let cur = readDeck(ref);
  for (const e of spliced(ref).reverse()) {
    const c = loadChange(ref, e.changeId!);
    cur = undoChange(c.before, c.after, cur);
  }
  return serializeDeck(cur);
};

describe("ids are stamped in the same write", () => {
  const LOOSE = DECK.replace("id: s-0001\n", "id: s-0001\nchapter: Intro\n") + "\n---\ntitle: Loose\n---\n";
  const unstamped = (t: string) => t.replace(/^chapterId: .*\n/gm, "").replace(/^id: (?!s-000[12]$).*\n/gm, "");
  const ops: [string, (ref: DeckRef) => Promise<unknown>][] = [
    ["put", async (ref) => {
      await getSlide(ref, "s-0001", "m-0001");
      stage(ref, "m-0001", "---\ntitle: New\n---\n");
      assert.deepEqual(await putSlide(ref, "s-0001", "m-0001"), { merged: "none" });
    }],
    ["insert", async (ref) => {
      stage(ref, "m-0001", "---\ntitle: N\n---\n");
      await insertAfter(ref, "s-0001", "m-0001");
    }],
    ["delete", (ref) => removeSlide(ref, "s-0001", "m-0001")],
  ];
  for (const [name, op] of ops) {
    test(`${name}: one write, and undo gives the stamped deck`, async () => {
      const ref = tempDeck(LOOSE);
      await op(ref);
      assert.equal(readdirSync(join(ref.work, "history")).length, 1);
      assert.equal(ensureIds(readDeck(ref)).changed, false, "the written deck has every id");
      const c = loadChange(ref, spliced(ref)[0].changeId!);
      const before = serializeDeck(c.before);
      assert.equal(ensureIds(c.before).changed, false);
      assert.equal(unstamped(before), LOOSE);
      assert.equal(serializeDeck(c.after), text(ref));
      assert.equal(undoAll(ref), before);
      // With a later edit elsewhere, undo has to merge instead of returning `before`.
      writeFileSync(ref.file, text(ref).replace("title: Loose", "title: Loose2"));
      assert.equal(undoAll(ref), before.replace("title: Loose", "title: Loose2"));
    });
  }
  test("a put after someone else stamped the chapter is not a conflict", async () => {
    const ref = tempDeck(LOOSE);
    await getSlide(ref, "s-0001", "m-0001");
    await removeSlide(ref, "s-0002", "m-0002");
    stage(ref, "m-0001", "---\ntitle: New\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    assert.match(text(ref), /chapter: Intro\nchapterId: c-....\ntitle: New/);
  });
  test("a put repairs a deck that does not compile although a slide lacks an id", async () => {
    const ref = tempDeck('---\nName: T\n---\n\n<Slide id="s-0001">\n  <p>{</p>\n</Slide>\n\n---\ntitle: Loose\n---\n');
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: Fixed\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    assert.match(text(ref), /title: Fixed/);
  });
  test("a refused splice leaves a deck with id-less slides alone", async () => {
    const ref = tempDeck(LOOSE);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "<Slide>\n  <div>\n</Slide>\n");
    await assert.rejects(putSlide(ref, "s-0001", "m-0001"), codeIs("compile-error"));
    await assert.rejects(insertAfter(ref, "s-0001", "m-0001"), codeIs("compile-error"));
    assert.equal(text(ref), LOOSE);
    assert.deepEqual(readdirSync(ref.work), ["out"]);
  });
});

describe("a splice that dies before its log line", () => {
  const diedPut = async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: One\n---\n");
    await dieBeforeLog(ref, () => putSlide(ref, "s-0001", "m-0001"));
    assert.match(text(ref), /title: One/);
    return ref;
  };
  test("put: the retry logs it once, with its change", async () => {
    const ref = await diedPut();
    await putSlide(ref, "s-0001", "m-0001");
    await putSlide(ref, "s-0001", "m-0001");
    assert.equal(spliced(ref).length, 1);
    assert.equal(undoAll(ref), DECK);
  });
  test("put: a different put on the new text keeps both changes", async () => {
    const ref = await diedPut();
    rebase(ref, "m-0001", "s-0001");
    stage(ref, "m-0001", "---\ntitle: Two\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    assert.equal(spliced(ref).length, 2);
    assert.equal(undoAll(ref), DECK);
  });
  test("put: the next get logs it and says already-spliced", async () => {
    const ref = await diedPut();
    await assert.rejects(getSlide(ref, "s-0001", "m-0001"), codeIs("already-spliced"));
    assert.equal(spliced(ref).length, 1);
  });
  test("insert: the retry returns the slide that is there", async () => {
    const ref = tempDeck(DECK);
    stage(ref, "m-0001", "---\ntitle: N\n---\n");
    await dieBeforeLog(ref, () => insertAfter(ref, "s-0001", "m-0001"));
    const id = getField(slideSegs(readDeck(ref))[1], "id");
    assert.equal(await insertAfter(ref, "s-0001", "m-0001"), id);
    assert.equal(slideSegs(readDeck(ref)).length, 3);
    assert.equal(spliced(ref).length, 1);
    assert.equal(undoAll(ref), DECK);
  });
  test("delete: the retry succeeds and the deletion is logged", async () => {
    const ref = tempDeck(DECK);
    await dieBeforeLog(ref, () => removeSlide(ref, "s-0002", "m-0001"));
    await removeSlide(ref, "s-0002", "m-0001");
    assert.equal(spliced(ref).filter((e) => e.removed).length, 1);
    assert.equal(undoAll(ref), DECK);
  });
});

describe("repeats", () => {
  test("the same staged slide after two different slides is two slides", async () => {
    const ref = tempDeck(DECK);
    stage(ref, "m-0001", "---\ntitle: Break\n---\n");
    const a = await insertAfter(ref, "s-0001", "m-0001");
    const b = await insertAfter(ref, "s-0002", "m-0001");
    assert.notEqual(a, b);
    assert.equal(await insertAfter(ref, "s-0001", "m-0001"), a);
    assert.equal(await insertAfter(ref, "s-0002", "m-0001"), b);
    assert.equal(slideSegs(readDeck(ref)).length, 4);
  });
  test("an insert retry works when the slide before it is gone", async () => {
    const ref = tempDeck(DECK);
    stage(ref, "m-0001", "---\ntitle: N\n---\n");
    const id = await insertAfter(ref, "s-0001", "m-0001");
    await removeSlide(ref, "s-0001", "m-0002");
    assert.equal(await insertAfter(ref, "s-0001", "m-0001"), id);
  });
  test("an insert retry on a deck with unreadable YAML is bad-input", async () => {
    const ref = tempDeck(DECK);
    stage(ref, "m-0001", "---\ntitle: N\n---\n");
    await insertAfter(ref, "s-0001", "m-0001");
    // Behind s-0001, which the lookup of afterId finds first, and before the inserted slide.
    writeFileSync(ref.file, text(ref).replace("\n---\nid: s-0001\ntitle: A\n---\n", "$&\n---\ntitle: [A\n---\n"));
    await assert.rejects(insertAfter(ref, "s-0001", "m-0001"), codeIs("bad-input"));
  });
  test("deleting again after the slide came back is a conflict", async () => {
    const ref = tempDeck(DECK);
    await removeSlide(ref, "s-0002", "m-0001");
    writeFileSync(ref.file, DECK);
    await assert.rejects(removeSlide(ref, "s-0002", "m-0001"), codeIs("conflict"));
    assert.equal(text(ref), DECK);
  });
});

test("pruning keeps `before` while `after` is locked, and retries both", () => {
  const ref = tempDeck(DECK);
  const dir = join(ref.work, "changes");
  const locked = join(dir, "e-0000.after.mdx");
  mkdirSync(locked, { recursive: true }); // a directory cannot be unlinked, like a locked file
  writeFileSync(join(dir, "e-0000.before.mdx"), DECK);
  for (let k = 1; k <= 100; k++) saveChange(ref, `e-${String(k).padStart(4, "0")}`, DECK, DECK);
  assert.ok(existsSync(join(dir, "e-0000.before.mdx")));
  rmdirSync(locked);
  writeFileSync(locked, DECK);
  saveChange(ref, "e-0101", DECK, DECK);
  assert.equal(readdirSync(dir).length, 200);
  assert.equal(existsSync(join(dir, "e-0000.before.mdx")), false);
});
