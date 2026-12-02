import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { getNotes, mergeImports, parseDeck, serializeDeck, setField, setNotes, type SlideSeg } from "../../src/lib/deck/blocks";
import { DeckError, EXIT, HTTP } from "../../src/lib/deck/errors";
import { withLock } from "../../src/lib/deck/lock";
import { cancelMessage, chapterDump, saveNotes, sendChapter } from "../../src/lib/deck/actions";

const yaml = (body: string): SlideSeg => ({ kind: "slide", leading: "", body, syntax: "yaml" });
const jsx = (body: string): SlideSeg => ({ kind: "slide", leading: "", body, syntax: "jsx" });
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return (e as DeckError).code; } };

describe("writes leave untouched bytes alone", () => {
  test("setting a field to its current value changes nothing", () => {
    for (const s of [yaml("---\nid: 's-0001' # mine\ntitle: A\n---\n"), jsx("<Slide id='s-0001'>\n  x\n</Slide>\n")]) {
      assert.equal(setField(s, "id", "s-0001").body, s.body);
      assert.equal(setField(s, "prompt", undefined).body, s.body);
    }
  });
  test("setting notes to their current value changes nothing", () => {
    const y = yaml("---\nnotes: >-\n  folded\n  text\n---\n");
    assert.equal(setNotes(y, getNotes(y)).body, y.body);
    const j = jsx("<Slide>\n  <SlideNotes>Old notes.</SlideNotes>\n</Slide>\n");
    assert.equal(setNotes(j, "Old notes.").body, j.body);
  });
  test("simple values are written as plain scalars, ambiguous ones quoted", () => {
    assert.match(setField(yaml("---\n---\n"), "id", "s-0001").body, /^id: s-0001$/m);
    for (const v of ["true", "null", "12", "1e3", "a: b", "a #b", "- x", " x", "yes"]) {
      const s = setField(yaml("---\n---\n"), "chapter", v);
      assert.match(s.body, /chapter: "/, v);
    }
  });
  test("plain JSX notes stay plain and keep the tag's attributes", () => {
    const j = jsx('<Slide>\n  <SlideNotes lang="en">Old notes.</SlideNotes>\n</Slide>\n');
    assert.match(setNotes(j, "New notes").body, /<SlideNotes lang="en">New notes<\/SlideNotes>/);
    assert.match(setNotes(j, "a *b* {c}").body, /<SlideNotes lang="en">\{"a \*b\* \{c\}"\}<\/SlideNotes>/);
  });
  test("removing an attribute that has its own line removes the line", () => {
    const j = jsx('<Slide\n  id="s-0001"\n  prompt="x"\n  title="T"\n>\n  y\n</Slide>\n');
    assert.equal(setField(j, "prompt", undefined).body, '<Slide\n  id="s-0001"\n  title="T"\n>\n  y\n</Slide>\n');
  });
  test("an import is added after a multi-line import, not inside it", () => {
    const d = parseDeck('---\nName: T\n---\n\nimport {\n  a,\n  b,\n} from "./x";\n\n---\ntitle: A\n---\n');
    assert.match(serializeDeck(mergeImports(d, ['import p from "./p.jpg";'])), /\} from "\.\/x";\nimport p from "\.\/p\.jpg";\n/);
  });
});

describe("review fixes", () => {
  test("changing an attribute on its own line keeps the tag layout", () => {
    const j = jsx('<Slide\n  id="s-0001"\n  title="T"\n  prompt="x"\n>\n  y\n</Slide>\n');
    assert.equal(setField(j, "prompt", "z").body, '<Slide\n  id="s-0001"\n  title="T"\n  prompt="z"\n>\n  y\n</Slide>\n');
    assert.equal(setField(jsx('<Slide id="s-0001" prompt="x">\n</Slide>\n'), "prompt", "z").body, '<Slide id="s-0001" prompt="z">\n</Slide>\n');
  });
  test("notes with edges that getNotes trims are written in expression form and read back", () => {
    const j = jsx("<Slide>\n  <SlideNotes>Old notes.</SlideNotes>\n</Slide>\n");
    for (const v of ["trailing ", " leading"]) assert.equal(getNotes(setNotes(j, v)), v);
  });
  test("an import with a trailing comment is one import; the scan stops at blank lines", () => {
    const d = parseDeck('---\nName: T\n---\n\nimport {\n  a,\n} from "./x"; // why\nconst z = 1;\n\n---\ntitle: A\n---\n');
    assert.match(serializeDeck(mergeImports(d, ['import p from "./p.jpg";'])), /\} from "\.\/x"; \/\/ why\nimport p from "\.\/p\.jpg";\nconst z/);
    const d2 = parseDeck('---\nName: T\n---\n\nimport q from "./q"\nimport {\n\nconst z = "./z"\n\n---\ntitle: A\n---\n');
    assert.match(serializeDeck(mergeImports(d2, ['import p from "./p.jpg";'])), /import \{\nimport p from "\.\/p\.jpg";\n\nconst z/);
  });
});

describe("DeckError contract", () => {
  test("every code has an exit code and an HTTP status", () => {
    assert.deepEqual(Object.keys(EXIT).sort(), Object.keys(HTTP).sort());
    assert.equal(EXIT.conflict, 3);
    assert.equal(EXIT["already-spliced"], 9);
  });
  test("actions fail with codes", async () => {
    const ref = tempDeck();
    assert.equal(await code(sendChapter(ref, "c-zzzz")), "not-found");
    assert.equal(await code(Promise.resolve().then(() => chapterDump(ref, "c-zzzz", false))), "not-found");
    assert.equal(await code(saveNotes(ref, "s-zzzz", "x")), "not-found");
    assert.equal(await code(saveNotes(ref, "s-0001", "x".repeat(70_000))), "bad-input");
    assert.equal(await code(cancelMessage(ref, "m-zzzz")), "conflict");
  });
  test("a lock timeout is 'locked'", async () => {
    const ref = tempDeck();
    mkdirSync(ref.work, { recursive: true });
    writeFileSync(join(ref.work, "lock"), JSON.stringify({ pid: process.pid, ts: Date.now(), token: "x" }));
    assert.equal(await code(withLock(ref.work, () => 1, { timeoutMs: 100 })), "locked");
  });
});
