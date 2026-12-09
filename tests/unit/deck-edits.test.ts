import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import * as E from "../../src/lib/deck/edits";
import {
  chaptersOf, deleteSlideAt, ensureIds, getField, parseDeck, rawOf, serializeDeck, setStyle, slideIndex, slideSegs, styleOf, type SlideSeg,
} from "../../src/lib/deck/blocks";
import { loadChange } from "../../src/lib/deck/changes";
import { undoChange } from "../../src/lib/deck/merge";
import { appendLog, readLog } from "../../src/lib/deck/log";
import { getSlide, insertAfter, outPath, putSlide, readDeck, removeSlide } from "../../src/lib/deck/splice";
import { cancelMessage, deckState, postMessage, sendChapter } from "../../src/lib/deck/actions";
import type { DeckRef } from "../../src/lib/deck/paths";
import type { DeckError } from "../../src/lib/deck/errors";

const DECK = [
  "---", "Name: T", "---", "",
  "---", "id: s-0001", "title: Cover", "---", "",
  "---", "id: s-0002", "chapter: M", "chapterId: c-mmmm", "title: B", "---", "",
  "---", "id: s-0003", "title: C", "---", "",
  "---", "id: s-0004", "chapter: R", "chapterId: c-rrrr", "title: D", "---", "",
].join("\n");
const shape = (ref: DeckRef) => {
  const d = readDeck(ref);
  return chaptersOf(d).map((c) => `${c.chapterId}:${c.segIndexes.map((i) => getField(d.segments[i] as never, "id")!.slice(-1)).join("")}`).join(" ");
};
const text = (ref: DeckRef) => readFileSync(ref.file, "utf8");
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return (e as DeckError).code; } };
const splice = async (ref: DeckRef, id: string, msgId: string, body: string) => {
  await getSlide(ref, id, msgId);
  mkdirSync(join(ref.work, "out"), { recursive: true });
  writeFileSync(outPath(ref, msgId), body);
  await putSlide(ref, id, msgId);
};

describe("structure edits", () => {
  test("moving within, across, to the end of a chapter, and into Front", async () => {
    const ref = tempDeck(DECK);
    await E.moveSlide(ref, { id: "s-0003", chapterId: "c-mmmm", beforeId: "s-0002" });
    assert.equal(shape(ref), "c-front:1 c-mmmm:32 c-rrrr:4");
    await E.moveSlide(ref, { id: "s-0003", chapterId: "c-rrrr" });
    assert.equal(shape(ref), "c-front:1 c-mmmm:2 c-rrrr:43");
    await E.moveSlide(ref, { id: "s-0004", chapterId: "c-front", beforeId: "s-0001" });
    assert.equal(shape(ref), "c-front:41 c-mmmm:2 c-rrrr:3");
  });
  test("a chapter whose last slide leaves disappears", async () => {
    const ref = tempDeck(DECK);
    await E.moveSlide(ref, { id: "s-0004", chapterId: "c-mmmm" });
    assert.equal(shape(ref), "c-front:1 c-mmmm:234");
  });
  test("insert, delete of an opener, new chapter, rename", async () => {
    const ref = tempDeck(DECK);
    const id = await E.insertSlide(ref, { chapterId: "c-mmmm", afterId: "s-0002" });
    assert.equal(shape(ref), `c-front:1 c-mmmm:2${id.slice(-1)}3 c-rrrr:4`);
    await E.deleteSlide(ref, "s-0002");
    assert.equal(shape(ref), `c-front:1 c-mmmm:${id.slice(-1)}3 c-rrrr:4`);
    const n = await E.newChapter(ref, "New one");
    assert.match(shape(ref), new RegExp(`${n.chapterId}:.$`));
    await E.renameChapter(ref, "c-rrrr", "Results: 2026");
    assert.equal(chaptersOf(readDeck(ref)).find((c) => c.chapterId === "c-rrrr")!.title, "Results: 2026");
  });
  test("deleting a chapter removes its slides; undo brings back the bytes", async () => {
    const ref = tempDeck(DECK);
    await E.deleteChapter(ref, "c-mmmm");
    assert.equal(shape(ref), "c-front:1 c-rrrr:4");
    await E.deleteChapter(ref, "c-rrrr");
    assert.equal(shape(ref), "c-front:1");
    await E.undoLast(ref);
    await E.undoLast(ref);
    assert.equal(text(ref), DECK);
  });
  test("a chapter delete is refused for Front, an unknown chapter, and the deck's last slides", async () => {
    const ref = tempDeck(DECK);
    assert.equal(await code(E.deleteChapter(ref, "c-front")), "bad-input");
    assert.equal(await code(E.deleteChapter(ref, "c-zzzz")), "not-found");
    const only = tempDeck(["---", "Name: T", "---", "", "---", "id: s-0002", "chapter: M", "chapterId: c-mmmm", "title: B", "---", ""].join("\n"));
    assert.equal(await code(E.deleteChapter(only, "c-mmmm")), "bad-input");
    assert.equal(text(ref), DECK);
  });
  test("a deck file without a final newline can be reordered", async () => {
    const ref = tempDeck(DECK.trimEnd());
    await E.moveSlide(ref, { id: "s-0004", chapterId: "c-front", beforeId: "s-0001" });
    assert.equal(slideSegs(readDeck(ref)).length, 4);
  });
  test("bad targets and em dashes are refused, nothing is written", async () => {
    const ref = tempDeck(DECK);
    assert.equal(await code(E.moveSlide(ref, { id: "s-zzzz", chapterId: "c-mmmm" })), "not-found");
    assert.equal(await code(E.moveSlide(ref, { id: "s-0003", chapterId: "c-zzzz" })), "not-found");
    assert.equal(await code(E.moveSlide(ref, { id: "s-0003", chapterId: "c-mmmm", beforeId: "s-0004" })), "not-found");
    assert.equal(await code(E.insertSlide(ref, { chapterId: "c-mmmm", afterId: "s-0001" })), "not-found");
    assert.equal(await code(E.renameChapter(ref, "c-front", "X")), "bad-input");
    assert.equal(await code(E.newChapter(ref, "a \u2014 b")), "em-dash");
    assert.equal(await code(E.saveNotesEdit(ref, "s-0001", "a \u2014 b")), "em-dash");
    assert.equal(text(ref), DECK);
    assert.equal(readLog(ref).entries.length, 0);
  });
});

describe("undo and revert", () => {
  test("undo walks back through browser edits to the original bytes", async () => {
    const ref = tempDeck(DECK);
    await E.moveSlide(ref, { id: "s-0003", chapterId: "c-rrrr" });
    await E.deleteSlide(ref, "s-0002");
    await E.savePrompt(ref, "s-0001", "make it \u2014 bold");
    assert.equal(await E.undoLast(ref), "edit prompt");
    await E.undoLast(ref);
    await E.undoLast(ref);
    assert.equal(text(ref), DECK);
    assert.equal(await code(E.undoLast(ref)), "not-found");
  });
  test("undo keeps a worker splice made after the edit", async () => {
    const ref = tempDeck(DECK);
    await E.deleteSlide(ref, "s-0003");
    await splice(ref, "s-0001", "m-0001", "---\ntitle: By worker\n---\n");
    await E.undoLast(ref);
    assert.equal(shape(ref), "c-front:1 c-mmmm:23 c-rrrr:4");
    assert.match(text(ref), /By worker/);
  });
  test("an edit that changes nothing is not recorded", async () => {
    const ref = tempDeck(DECK);
    await E.saveNotesEdit(ref, "s-0001", undefined);
    assert.equal(readLog(ref).entries.length, 0);
  });
  test("revert takes back one message's splice, once, and only when finished", async () => {
    const ref = tempDeck(DECK);
    const m = await postMessage(ref, { kind: "slide", id: "s-0002", text: "x" });
    await splice(ref, "s-0002", m, "---\ntitle: By worker\n---\n");
    assert.equal(await code(E.revertMessage(ref, m)), "conflict");
    appendLog(ref, { type: "status", msgId: m, status: "done" });
    await E.saveNotesEdit(ref, "s-0002", "my notes");
    await E.revertMessage(ref, m);
    assert.match(text(ref), /title: B\nnotes: my notes/);
    assert.equal(await code(E.revertMessage(ref, m)), "not-found");
  });
});

describe("style pilot", () => {
  const NEW = DECK.replace("Name: T", "Name: T\nStyle: new").replace("title: B", "prompt: p\ntitle: B").replace("title: D", "prompt: q\ntitle: D");
  test("a second chapter waits for approval; the pilot may send again", async () => {
    const ref = tempDeck(NEW);
    await sendChapter(ref, "c-mmmm");
    assert.equal(await code(sendChapter(ref, "c-rrrr")), "conflict");
    await E.savePrompt(ref, "s-0003", "more");
    await sendChapter(ref, "c-mmmm");
    await E.approveStyle(ref);
    assert.equal(styleOf(readDeck(ref)), "t");
    await sendChapter(ref, "c-rrrr");
  });
  test("approving is refused when the style is not new", async () => {
    assert.equal(await code(E.approveStyle(tempDeck(DECK))), "conflict");
  });
});

// Act markers between the slides: every slide after a marker, up to the next one, belongs to that act.
const slide = (id: string, ...rest: string[]) => ["---", `id: ${id}`, ...rest, "---", ""].join("\n");
const ACTS = [
  "---\nName: T\n---\n\nimport Act from \"./Act.astro\";\n\n<Act id=\"one\" />\n\n",
  slide("s-0001", "title: Cover"), "\n{/* about two */}\n\n",
  slide("s-0002", "chapter: \"M\"", "chapterId: c-mmmm", "title: B"), "\n<Act id=\"two\" />\n\n",
  slide("s-0003", "title: C"), "\n",
  slide("s-0004", "title: D"), "\n{/* results */}\n\n<Act id=\"three\" />\n\n",
  slide("s-0005", "chapter: R", "chapterId: c-rrrr", "title: E"), "\n",
  "<Slide id=\"s-0006\">\n  <p>F</p>\n</Slide>\n", "\n<style>{`.x { color: red }`}</style>\n\n{/* the end */}\n",
].join("");
/** Slides by act, e.g. "one:12 two:34 three:56". */
const acts = (ref: DeckRef) =>
  readDeck(ref).segments.flatMap((s) => (s.kind === "slide" ? [getField(s, "id")!.slice(-1)] : [...s.text.matchAll(/<Act id="(\w+)"/g)].map((m) => ` ${m[1]}:`))).join("").trim();
const outside = (ref: DeckRef) =>
  readDeck(ref).segments.map((s) => (s.kind === "slide" ? "" : s.text)).join("").split("\n").filter((l) => l.trim()).join("\n");
const bodies = (ref: DeckRef) => new Map(slideSegs(readDeck(ref)).map((s) => [getField(s, "id")!, s.body]));

describe("a deck with act markers", () => {
  const cases: [string, (ref: DeckRef) => Promise<unknown>, acts: string, chapters: string, changed: string[]][] = [
    ["insert behind a slide", (r) => E.insertSlide(r, { chapterId: "c-mmmm", afterId: "s-0003" }), "one:12 two:3N4 three:56", "c-front:1 c-mmmm:23N4 c-rrrr:56", []],
    ["insert before a marker", (r) => E.insertSlide(r, { chapterId: "c-mmmm", afterId: "s-0002" }), "one:12N two:34 three:56", "c-front:1 c-mmmm:2N34 c-rrrr:56", []],
    ["insert at the end of a chapter", (r) => E.insertSlide(r, { chapterId: "c-mmmm" }), "one:12 two:34N three:56", "c-front:1 c-mmmm:234N c-rrrr:56", []],
    ["insert behind the last slide", (r) => E.insertSlide(r, { chapterId: "c-rrrr" }), "one:12 two:34 three:56N", "c-front:1 c-mmmm:234 c-rrrr:56N", []],
    ["move within a chapter", (r) => E.moveSlide(r, { id: "s-0004", chapterId: "c-mmmm", beforeId: "s-0003" }), "one:12 two:43 three:56", "c-front:1 c-mmmm:243 c-rrrr:56", []],
    ["move an opener within its chapter", (r) => E.moveSlide(r, { id: "s-0002", chapterId: "c-mmmm" }), "one:1 two:342 three:56", "c-front:1 c-mmmm:342 c-rrrr:56", ["s-0002", "s-0003"]],
    ["move to the front of a chapter in another act", (r) => E.moveSlide(r, { id: "s-0004", chapterId: "c-mmmm", beforeId: "s-0002" }), "one:142 two:3 three:56", "c-front:1 c-mmmm:423 c-rrrr:56", ["s-0002", "s-0004"]],
    ["move to another chapter", (r) => E.moveSlide(r, { id: "s-0003", chapterId: "c-rrrr", beforeId: "s-0006" }), "one:12 two:4 three:536", "c-front:1 c-mmmm:24 c-rrrr:536", []],
    ["move to the end of another chapter", (r) => E.moveSlide(r, { id: "s-0006", chapterId: "c-front" }), "one:162 two:34 three:5", "c-front:16 c-mmmm:234 c-rrrr:5", []],
    ["empty the front", (r) => E.moveSlide(r, { id: "s-0001", chapterId: "c-mmmm" }), "one:2 two:341 three:56", "c-mmmm:2341 c-rrrr:56", []],
    ["move an opener to the end of the chapter before", (r) => E.moveSlide(r, { id: "s-0005", chapterId: "c-mmmm" }), "one:12 two:345 three:6", "c-front:1 c-mmmm:2345 c-rrrr:6", ["s-0005"]],
    ["new chapter", (r) => E.newChapter(r, "New"), "one:12 two:34 three:56N", "c-front:1 c-mmmm:234 c-rrrr:56 c-new:N", []],
    ["delete an opener", (r) => E.deleteSlide(r, "s-0002"), "one:1 two:34 three:56", "c-front:1 c-mmmm:34 c-rrrr:56", ["s-0003"]],
  ];
  for (const eol of ["\n", "\r\n"]) {
    for (const [name, change, wantActs, wantChapters, changed] of cases) {
      test(`${name}, and back${eol === "\n" ? "" : " (CRLF)"}`, async () => {
        const source = ACTS.replaceAll("\n", eol);
        const ref = tempDeck(source);
        const old = bodies(ref);
        const lines = outside(ref);
        await change(ref);
        const added = [...bodies(ref).keys()].find((id) => !old.has(id));
        const named = (s: string) => s.replace("N", added?.slice(-1) ?? "");
        assert.equal(acts(ref), named(wantActs));
        assert.equal(shape(ref).replace(/c-(?!front|mmmm|rrrr)\w{4}/, "c-new"), named(wantChapters));
        assert.equal(outside(ref), lines, "the text between the slides keeps its order");
        // s-0006 is changed here too where it becomes the opener of R.
        const touched = [...bodies(ref)].filter(([id, body]) => old.has(id) && old.get(id) !== body).map(([id]) => id).sort();
        assert.deepEqual(touched, wantChapters.endsWith("c-rrrr:6") ? [...changed, "s-0006"] : changed);
        await E.undoLast(ref);
        assert.equal(text(ref), source);

        const later = tempDeck(source);
        await change(later);
        await E.saveNotesEdit(later, "s-0001", "later"); // an unrelated edit, which stays
        const { changeId } = readLog(later).entries.map((e) => e.entry).find((e) => e.type === "edit")!;
        const { before, after } = loadChange(later, changeId);
        assert.equal(serializeDeck(undoChange(before, after, readDeck(later))), source.replace(`title: Cover${eol}`, `title: Cover${eol}notes: later${eol}`));
      });
    }
  }
  test("a worker's splice after a move survives its undo", async () => {
    const ref = tempDeck(ACTS);
    await E.moveSlide(ref, { id: "s-0004", chapterId: "c-mmmm", beforeId: "s-0002" });
    await splice(ref, "s-0006", "m-0001", "<Slide>\n  <p>By worker</p>\n</Slide>\n");
    await E.undoLast(ref);
    assert.equal(text(ref), ACTS.replace("<p>F</p>", "<p>By worker</p>"));
  });
  test("a comment above a slide moves with it", async () => {
    const ref = tempDeck(ACTS);
    await E.moveSlide(ref, { id: "s-0002", chapterId: "c-rrrr" });
    assert.match(text(ref), /<\/Slide>\n\n\{\/\* about two \*\/\}\n\n---\nid: s-0002\ntitle: B\n/);
  });
  test("the title's spelling goes along to the chapter's new first slide", async () => {
    const ref = tempDeck(ACTS);
    await E.moveSlide(ref, { id: "s-0002", chapterId: "c-front" });
    assert.match(text(ref), /id: s-0003\nchapter: "M"\nchapterId: c-mmmm\n/);
  });
  test("into an empty front: before the first slide, behind the header", async () => {
    const ref = tempDeck(ACTS);
    await E.moveSlide(ref, { id: "s-0001", chapterId: "c-mmmm" });
    await E.moveSlide(ref, { id: "s-0004", chapterId: "c-front" });
    assert.equal(acts(ref), "one:42 two:31 three:56");
    assert.equal(shape(ref), "c-front:4 c-mmmm:231 c-rrrr:56");
  });
  test("moving to where the slide already is changes and records nothing", async () => {
    const ref = tempDeck(ACTS);
    await E.moveSlide(ref, { id: "s-0004", chapterId: "c-mmmm" });
    await E.moveSlide(ref, { id: "s-0003", chapterId: "c-mmmm", beforeId: "s-0004" });
    await E.moveSlide(ref, { id: "s-0003", chapterId: "c-mmmm", beforeId: "s-0003" });
    assert.equal(text(ref), ACTS);
    assert.equal(readLog(ref).entries.length, 0);
  });
});

describe("file endings", () => {
  test("a file without a final newline: edits at its end are undone exactly, later work kept", async () => {
    const changes: ((r: DeckRef) => Promise<unknown>)[] = [
      (r) => E.newChapter(r, "New"),
      (r) => E.insertSlide(r, { chapterId: "c-rrrr" }),
      (r) => E.moveSlide(r, { id: "s-0003", chapterId: "c-rrrr" }),
    ];
    for (const change of changes) {
      const ref = tempDeck(DECK.trimEnd());
      await change(ref);
      await splice(ref, "s-0001", "m-0001", "---\ntitle: By worker\n---\n");
      await E.undoLast(ref);
      assert.equal(text(ref), DECK.trimEnd().replace("title: Cover", "title: By worker"));
    }
  });
  test("a deck without slides gets its first one, and goes back", async () => {
    const empty = "---\nName: T\n---\n\n{/* slides go here */}\n";
    for (const change of [(r: DeckRef) => E.newChapter(r, "New"), (r: DeckRef) => E.insertSlide(r, { chapterId: "c-front" })]) {
      const ref = tempDeck(empty);
      await change(ref);
      assert.equal(slideSegs(readDeck(ref)).length, 1);
      assert.match(text(ref), /slides go here/);
      await E.undoLast(ref);
      assert.equal(text(ref), empty);
    }
  });
  test("an edit after which the file would read as other slides is refused", async () => {
    // Without frontmatter, a fence on the first line would be taken for it.
    const bare = '<Slide id="s-0001" />\n---\nid: s-0002\ntitle: B\n---\n';
    const ref = tempDeck(bare);
    assert.equal(await code(E.deleteSlide(ref, "s-0001")), "conflict");
    assert.equal(text(ref), bare);
    // A lone --- behind the last slide would pair up with the new slide's fence.
    const rule = tempDeck(`${DECK}\nText\n\n---\n`);
    assert.equal(await code(E.newChapter(rule, "New")), "conflict");
    assert.equal(text(rule), `${DECK}\nText\n\n---\n`);
  });
});

describe("chapter titles that are not plain text", () => {
  const HEAD = '---\nName: T\n---\n\nexport const TITLE = "Results";\n\n';
  const YAML = slide("s-0002", "title: B");
  const jsx = (title: string, next = '<Slide id="s-0002" />\n') =>
    `${HEAD}<Slide id="s-0001" chapter=${title} chapterId="c-mmmm" />\n\n${next}\n<Slide id="s-0003" chapter="R" chapterId="c-rrrr" />\n`;
  const changes: ((r: DeckRef) => Promise<unknown>)[] = [
    (r) => E.deleteSlide(r, "s-0001"),
    (r) => E.moveSlide(r, { id: "s-0001", chapterId: "c-rrrr" }),
  ];
  for (const [name, title] of [["an entity", '"A &amp; B"'], ["a number", "{2024}"], ["an expression", "{TITLE}"]]) {
    test(`${name} moves on as it is written, or not at all`, async () => {
      for (const change of changes) {
        const ref = tempDeck(jsx(title));
        await change(ref);
        assert.equal(rawOf(slideSegs(readDeck(ref))[0], "chapter"), title);
        assert.equal(shape(ref).split(" ")[0], "c-mmmm:2");
        await E.undoLast(ref);
        assert.equal(text(ref), jsx(title));
        const mixed = tempDeck(jsx(title, YAML));
        assert.equal(await code(change(mixed)), "conflict");
        assert.equal(text(mixed), jsx(title, YAML));
        assert.equal(readLog(mixed).entries.length, 0);
      }
    });
    test(`${name} stays as it is where the opener stays`, async () => {
      const ref = tempDeck(jsx(title, YAML));
      await E.insertSlide(ref, { chapterId: "c-mmmm" });
      await E.moveSlide(ref, { id: "s-0002", chapterId: "c-rrrr" });
      assert.equal(rawOf(slideSegs(readDeck(ref))[0], "chapter"), title);
    });
  }
  test("a chapter without an id gets one, also when its title is an expression", async () => {
    const ref = tempDeck(jsx("{TITLE}").replace(' chapterId="c-mmmm"', ""));
    await E.deleteSlide(ref, "s-0001");
    assert.match(text(ref), /<Slide id="s-0002" chapter=\{TITLE\} chapterId="c-\w{4}" \/>/);
  });
  test("a worker's delete of such an opener is refused too", async () => {
    const ref = tempDeck(jsx('"A &amp; B"', YAML));
    assert.equal(await code(removeSlide(ref, "s-0001", "m-0001")), "conflict");
    assert.equal(text(ref), jsx('"A &amp; B"', YAML));
  });
  test("deleteSlideAt copies a YAML number as it is, and plain titles between the syntaxes", () => {
    const num = parseDeck(`---\nName: T\n---\n\n${slide("s-0001", "chapter: 2024", "chapterId: c-mmmm")}\n${YAML}`);
    assert.match(serializeDeck(deleteSlideAt(num, slideIndex(num, "s-0001"))), /id: s-0002\nchapter: 2024\nchapterId: c-mmmm\ntitle: B\n/);
    for (const title of ["Method", "R & D"]) {
      const plain = parseDeck(jsx(`"${title}"`, YAML));
      const next = deleteSlideAt(plain, slideIndex(plain, "s-0001"));
      assert.equal(getField(next.segments[slideIndex(next, "s-0002")] as SlideSeg, "chapter"), title);
    }
  });
});

describe("ids and the log", () => {
  test("a repeated slide or chapter id is a conflict", async () => {
    const slides = DECK.replace("s-0003", "s-0002");
    const ref = tempDeck(slides);
    assert.equal(await code(E.savePrompt(ref, "s-0001", "x")), "conflict");
    assert.equal(text(ref), slides);
    const chapters = DECK.replace("c-rrrr", "c-mmmm");
    const other = tempDeck(chapters);
    assert.equal(await code(E.moveSlide(other, { id: "s-0001", chapterId: "c-mmmm" })), "conflict");
    assert.equal(text(other), chapters);
  });
  test("missing ids are stamped with the edit, and stay when it is undone", async () => {
    const ref = tempDeck("---\nName: T\n---\n\n---\nid: s-0001\ntitle: A\n---\n\n---\ntitle: B\n---\n");
    await E.savePrompt(ref, "s-0001", "x");
    const stamped = text(ref);
    assert.ok(slideSegs(readDeck(ref)).every((s) => getField(s, "id")));
    await E.undoLast(ref);
    assert.equal(text(ref), stamped.replace("prompt: x\n", ""));
  });
  test("a deck whose ids cannot be read is bad input", async () => {
    assert.equal(await code(E.savePrompt(tempDeck(DECK.replace("id: s-0003", "id: 3")), "s-0001", "x")), "bad-input");
  });
  test("revertable names each change once, newest first, without the undone ones", () => {
    const at = { deck: "d", ts: "t" };
    const spliced = (changeId?: string) => ({ type: "spliced" as const, msgId: "m-0001", id: "s-0001", previous: "", changeId, ...at });
    const log = [spliced("a"), spliced("b"), spliced("a"), spliced(), spliced("c"), { type: "undone" as const, changeId: "c", ...at }];
    assert.deepEqual(E.revertable(log, "m-0001"), ["b", "a"]);
  });
  test("a message that changed two slides is reverted whole, or not at all", async () => {
    const ref = tempDeck(DECK);
    const m = await postMessage(ref, { kind: "deck", text: "x" });
    await splice(ref, "s-0002", m, "---\ntitle: B2\n---\n");
    await splice(ref, "s-0003", m, "---\ntitle: C2\n---\n");
    appendLog(ref, { type: "status", msgId: m, status: "done" });
    await E.deleteSlide(ref, "s-0002");
    const now = text(ref);
    assert.equal(await code(E.revertMessage(ref, m)), "conflict");
    assert.equal(text(ref), now);
    await E.undoLast(ref);
    await E.revertMessage(ref, m);
    assert.equal(text(ref), DECK);
  });
  test("edits made at the same time all land", async () => {
    const ref = tempDeck(DECK);
    await Promise.all([E.savePrompt(ref, "s-0001", "x"), E.saveNotesEdit(ref, "s-0001", "y"), E.insertSlide(ref, { chapterId: "c-mmmm" })]);
    for (let k = 0; k < 3; k++) await E.undoLast(ref);
    assert.equal(text(ref), DECK);
  });
});

describe("the Style line", () => {
  test("is read and set without touching the rest of the header", () => {
    const d = parseDeck('---\r\nName: T\r\nStyle: "new" # pilot\r\nEvent: E\r\n---\r\n');
    assert.equal(styleOf(d), "new");
    assert.equal(serializeDeck(setStyle(d, "t")), "---\r\nName: T\r\nStyle: t # pilot\r\nEvent: E\r\n---\r\n");
    const none = parseDeck("---\nName: T\n---\n");
    assert.equal(styleOf(none), undefined);
    assert.equal(serializeDeck(setStyle(none, "t")), "---\nName: T\nStyle: t\n---\n");
  });
  test("approving is logged with the write, and an older edit can still be undone", async () => {
    const styled = DECK.replace("Name: T", "Name: T\nStyle: new");
    const ref = tempDeck(styled);
    await E.savePrompt(ref, "s-0001", "x");
    await E.approveStyle(ref);
    assert.equal(readLog(ref).entries.at(-1)!.entry.type, "style-approved");
    await E.undoLast(ref);
    assert.equal(text(ref), styled.replace("Style: new", "Style: t"));
  });
});

describe("a worker's put on a chapter opener keeps the title", () => {
  const deck = (chapter: string) =>
    `---\nName: T\n---\n\nexport const TITLE = "Results";\n\n<Slide id="s-0001" ${chapter}chapterId="c-mmmm">\n  <p>A</p>\n</Slide>\n\n<Slide id="s-0002" />\n`;
  const put = async (source: string, body: string) => {
    const ref = tempDeck(source);
    const refused = await splice(ref, "s-0001", "m-0001", body).then(() => undefined, (e: DeckError) => e);
    return { ref, refused, first: slideSegs(readDeck(ref))[0] };
  };
  /** The same put once more, as after a lost result: it is in place already. */
  const again = async (ref: DeckRef) => {
    const now = text(ref);
    await putSlide(ref, "s-0001", "m-0001");
    assert.equal(text(ref), now);
    assert.equal(readLog(ref).entries.length, 1);
  };
  for (const chapter of ["chapter={TITLE}", "chapter={2024}", 'chapter="A &amp; B"']) {
    const staged = [["kept", `<Slide ${chapter}>`], ["left out", "<Slide>"], ["changed", '<Slide title="T" chapter="Other">']];
    for (const [how, tag] of staged) {
      test(`${chapter}, ${how} by the worker`, async () => {
        const { ref, refused, first } = await put(deck(`${chapter} `), `${tag}\n  <p>New</p>\n</Slide>\n`);
        assert.equal(refused, undefined);
        assert.equal(`chapter=${rawOf(first, "chapter")}`, chapter);
        assert.equal(getField(first, "chapterId"), "c-mmmm");
        assert.match(first.body, /<p>New<\/p>/);
        await again(ref);
      });
    }
    test(`${chapter}, put as YAML: refused, with what to do instead`, async () => {
      const { ref, refused } = await put(deck(`${chapter} `), "---\ntitle: New\n---\n");
      assert.equal(refused?.code, "conflict");
      assert.match(refused!.message, /keep the slide a <Slide>.*rename the chapter/);
      assert.equal(text(ref), deck(`${chapter} `));
    });
  }
  test("a YAML title that looks like an entity stays literal in a JSX slide", async () => {
    const yaml = `---\nName: T\n---\n\n${slide("s-0001", 'chapter: "A &amp; B"', "chapterId: c-mmmm", "title: A")}`;
    const { ref, refused, first } = await put(yaml, '<Slide title="A" chapter="A &amp; B" />\n');
    assert.equal(refused, undefined);
    assert.equal(rawOf(first, "chapter"), '{"A &amp; B"}');
    await again(ref);
  });
  test("a put that changes nothing leaves the fields where they are", async () => {
    const body = '<Slide\n  chapterId="c-mmmm"\n  title="A"\n  chapter={TITLE}\n  id="s-0001"\n/>\n';
    const source = `---\nName: T\n---\n\nexport const TITLE = "Results";\n\n${body}`;
    assert.equal(text((await put(source, body)).ref), source);
  });
  test("a missing chapter id is stamped beside an expression", async () => {
    const { ref, first } = await put(deck("chapter={TITLE} ").replace('chapterId="c-mmmm"', ""), "<Slide>\n  <p>New</p>\n</Slide>\n");
    assert.equal(rawOf(first, "chapter"), "{TITLE}");
    assert.match(getField(first, "chapterId")!, /^c-\w{4}$/);
    await again(ref);
  });
  test("a chapter renamed while the worker was busy keeps its new name", async () => {
    const ref = tempDeck(deck("chapter={TITLE} "));
    await getSlide(ref, "s-0001", "m-0001");
    await E.renameChapter(ref, "c-mmmm", "Mine");
    mkdirSync(join(ref.work, "out"), { recursive: true });
    writeFileSync(outPath(ref, "m-0001"), "<Slide chapter={TITLE}>\n  <p>New</p>\n</Slide>\n");
    assert.deepEqual(await putSlide(ref, "s-0001", "m-0001"), { merged: "metadata" });
    assert.equal(getField(slideSegs(readDeck(ref))[0], "chapter"), "Mine");
  });
});

describe("undo after a send", () => {
  test("skips the prompt edits that were sent, and reaches the older edits", async () => {
    const ref = tempDeck(DECK);
    await E.saveNotesEdit(ref, "s-0001", "older");
    await E.savePrompt(ref, "s-0002", "draw");
    await E.savePrompt(ref, "s-0002", "draw it better");
    await sendChapter(ref, "c-mmmm");
    assert.equal(E.lastEdit(readLog(ref).entries.map((e) => e.entry))?.label, "edit notes");
    assert.equal(await E.undoLast(ref), "edit notes");
    assert.equal(text(ref), DECK);
    assert.equal(await code(E.undoLast(ref)), "not-found");
  });
  test("a prompt edit after the send, or on a slide that was not sent, is undone", async () => {
    const ref = tempDeck(DECK);
    await E.savePrompt(ref, "s-0004", "not sent");
    await E.savePrompt(ref, "s-0002", "sent");
    await sendChapter(ref, "c-mmmm");
    await E.savePrompt(ref, "s-0002", "next");
    assert.equal(await E.undoLast(ref), "edit prompt");
    assert.doesNotMatch(text(ref), /prompt: next/);
    assert.match(text(ref), /prompt: not sent/);
    assert.equal(await E.undoLast(ref), "edit prompt");
    assert.equal(text(ref), DECK);
  });
});

describe("an empty chapter field", () => {
  for (const line of ["chapter:", "chapter: ~"]) {
    const source = DECK.replace("id: s-0003", `id: s-0003\n${line}`);
    test(`"${line}" gets no chapter id`, () => {
      assert.equal(serializeDeck(ensureIds(parseDeck(source)).deck), source);
    });
    test(`deleteSlideAt sees no chapter in "${line}"`, () => {
      const d = parseDeck(source);
      assert.match(serializeDeck(deleteSlideAt(d, slideIndex(d, "s-0002"))), /id: s-0003\nchapter: M\nchapterId: c-mmmm\ntitle: C\n/);
      const plain = parseDeck(source.replace("chapter: R\nchapterId: c-rrrr\n", ""));
      assert.match(serializeDeck(deleteSlideAt(plain, slideIndex(plain, "s-0003"))), /id: s-0004\ntitle: D\n/);
    });
    test(`undo after later work sees no chapter in "${line}"`, () => {
      // Putting slide 2 back would pull slide 3, added since, into its chapter if it opened one.
      const [a, b, c] = [slide("s-0001", "title: A"), slide("s-0002", line, "title: B"), slide("s-0003", "title: C")];
      const of = (...s: string[]) => parseDeck(`---\nName: T\n---\n\n${s.join("\n")}`);
      assert.equal(serializeDeck(undoChange(of(a, b), of(a), of(a, c))), serializeDeck(of(a, b, c)));
    });
  }
});

describe("text around a slide that leaves", () => {
  const HEAD = "---\nName: T\n---\n\n";
  const [A, X, C] = [slide("s-0001", "title: A"), slide("s-0002", "title: B"), slide("s-0003", "title: C")];
  const leave: [string, (r: DeckRef) => Promise<void>][] = [
    ["delete", (r) => E.deleteSlide(r, "s-0002")],
    ["move", (r) => E.moveSlide(r, { id: "s-0002", chapterId: "c-front", beforeId: "s-0001" })],
    ["worker's delete", (r) => removeSlide(r, "s-0002", "m-0001")],
  ];
  for (const [name, change] of leave) {
    test(`${name}: the text above and below stays two paragraphs`, async () => {
      for (const eol of ["\n", "\r\n"]) {
        const source = `${HEAD}${A}\nAbove\n${X}Below\n\n${C}`.replaceAll("\n", eol);
        const ref = tempDeck(source);
        await change(ref);
        assert.ok(text(ref).includes(`Above${eol}${eol}Below${eol}`), text(ref));
        if (name === "worker's delete") continue;
        await E.undoLast(ref);
        assert.equal(text(ref), source);
      }
    });
  }
  test("a slide directly below does not become part of the paragraph above", async () => {
    const ref = tempDeck(`${HEAD}${A}\nAbove\n${X}<Slide id="s-0003" />\n`);
    await E.deleteSlide(ref, "s-0002");
    assert.match(text(ref), /Above\n\n<Slide id="s-0003" \/>\n$/);
  });
  test("no line is added where a blank one is left, or behind the frontmatter", async () => {
    const ref = tempDeck(`${HEAD}${A}\nAbove\n${X}\nBelow\n\n${C}`);
    await E.deleteSlide(ref, "s-0002");
    assert.equal(text(ref), `${HEAD}${A}\nAbove\n\nBelow\n\n${C}`);
    const tight = tempDeck(`---\nName: T\n---\n${A}${C}`);
    await E.deleteSlide(tight, "s-0001");
    assert.equal(text(tight), `---\nName: T\n---\n${C}`);
  });
});

describe("a Style line with only a comment", () => {
  test("is no style, and takes one", () => {
    const d = parseDeck("---\nName: T\nStyle: # pick one\n---\n");
    assert.equal(styleOf(d), undefined);
    assert.equal(serializeDeck(setStyle(d, "t")), "---\nName: T\nStyle: t # pick one\n---\n");
  });
});

describe("a slide that a message points at is not taken away", () => {
  /** Refused with the slide's id in the message, and nothing written. */
  const refused = async (ref: DeckRef, id: string, p: () => Promise<unknown>) => {
    const [now, entries] = [text(ref), readLog(ref).entries.length];
    await assert.rejects(p(), (e: DeckError) => e.code === "conflict" && e.message.includes(id));
    assert.equal(text(ref), now);
    assert.equal(readLog(ref).entries.length, entries);
  };
  test("undo of add slide after its prompt was sent; possible again once that is cancelled", async () => {
    const ref = tempDeck(DECK);
    const id = await E.insertSlide(ref, { chapterId: "c-mmmm" });
    await E.savePrompt(ref, id, "draw");
    const sent = await sendChapter(ref, "c-mmmm");
    await refused(ref, id, () => E.undoLast(ref));
    assert.ok(sent.type === "chapter-send");
    await cancelMessage(ref, sent.msgs[0].msgId);
    assert.equal(await E.undoLast(ref), "add slide");
    assert.equal(text(ref), DECK);
  });
  test("undo of add slide after a slide message, queued or done", async () => {
    const ref = tempDeck(DECK);
    const id = await E.insertSlide(ref, { chapterId: "c-mmmm" });
    const m = await postMessage(ref, { kind: "slide", id, text: "draw" });
    await refused(ref, id, () => E.undoLast(ref));
    appendLog(ref, { type: "status", msgId: m, status: "done" });
    await refused(ref, id, () => E.undoLast(ref));
  });
  test("undo of a new chapter whose prompt was sent", async () => {
    const ref = tempDeck(DECK);
    const { chapterId, id } = await E.newChapter(ref, "New");
    await E.savePrompt(ref, id, "draw");
    await sendChapter(ref, chapterId);
    await refused(ref, id, () => E.undoLast(ref));
  });
  test("revert of a worker's insert after a message on the new slide", async () => {
    const ref = tempDeck(DECK);
    const m = await postMessage(ref, { kind: "slide", id: "s-0002", text: "one more" });
    mkdirSync(join(ref.work, "out"), { recursive: true });
    writeFileSync(outPath(ref, m), "---\ntitle: By worker\n---\n");
    const id = await insertAfter(ref, "s-0002", m);
    appendLog(ref, { type: "status", msgId: m, status: "done" });
    const later = await postMessage(ref, { kind: "slide", id, text: "bigger" });
    await refused(ref, id, () => E.revertMessage(ref, m));
    await cancelMessage(ref, later);
    await E.revertMessage(ref, m);
    assert.equal(text(ref), DECK);
  });
  test("undo of a new chapter with an open chapter message; possible once that is over", async () => {
    for (const end of ["cancelled", "done", "failed"] as const) {
      const ref = tempDeck(DECK);
      const { chapterId } = await E.newChapter(ref, "New");
      const m = await postMessage(ref, { kind: "chapter", chapterId, text: "three slides" });
      await refused(ref, chapterId, () => E.undoLast(ref));
      if (end === "cancelled") await cancelMessage(ref, m);
      else {
        appendLog(ref, { type: "status", msgId: m, status: "working" });
        await refused(ref, chapterId, () => E.undoLast(ref));
        appendLog(ref, { type: "status", msgId: m, status: end });
      }
      await E.undoLast(ref);
      assert.equal(text(ref), DECK);
    }
  });
  test("undo of an edit that leaves the slide in place is not affected", async () => {
    const ref = tempDeck(DECK);
    await postMessage(ref, { kind: "slide", id: "s-0002", text: "x" });
    await E.saveNotesEdit(ref, "s-0002", "n");
    await E.undoLast(ref);
    assert.equal(text(ref), DECK);
  });
});

describe("state for the browser editor", () => {
  test("the state says which messages were reverted", async () => {
    const ref = tempDeck(DECK);
    const msgId = await postMessage(ref, { kind: "slide", id: "s-0002", text: "new title" });
    await splice(ref, "s-0002", msgId, "---\ntitle: B2\n---\n");
    appendLog(ref, { type: "status", msgId, status: "done" });
    const of = () => deckState(ref).messages.find((m) => m.msgId === msgId)!;
    assert.deepEqual([of().reverted, of().canRevert], [false, true]);
    await E.revertMessage(ref, msgId);
    assert.deepEqual([of().reverted, of().canRevert], [true, false]);
  });
  test("undo refuses when the edit it names is not the last one any more", async () => {
    const ref = tempDeck(DECK);
    await E.saveNotesEdit(ref, "s-0001", "first");
    const seen = deckState(ref).undoId!;
    await E.saveNotesEdit(ref, "s-0002", "second");
    const before = text(ref);
    assert.equal(await code(E.undoLast(ref, seen)), "conflict");
    assert.equal(text(ref), before);
    assert.equal(await E.undoLast(ref, deckState(ref).undoId), "edit notes");
    assert.equal(deckState(ref).undoId, seen);
  });
});
