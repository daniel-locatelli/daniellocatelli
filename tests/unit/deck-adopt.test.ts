import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tempDeck } from "./deck-helpers";
import { adoptDeck, adoptedDeck, proposeChapters, stripAdoption } from "../../src/lib/deck/adopt";
import * as B from "../../src/lib/deck/blocks";

const DECK = [
  "---", "Name: T", "---", "",
  "import Slide from \"@/components/slides/Slide.astro\";", "",
  "{/* ──────── Cover ──────── */}", "",
  "---", "id: s-0001", "title: Hello", "---", "",
  "{/* ──────── Method and results ──────── */}", "",
  "<Slide id=\"s-0002\">", "  <SectionCover n=\"01\" title=\"Method\" rows={[\"m\"]} />", "</Slide>", "",
  "---", "id: s-0003", "title: Setup", "---", "",
  "<Slide id=\"s-0004\">", "  <SectionCover n=\"02\" title=\"Results\" />", "</Slide>", "",
  "---", "id: s-0005", "title: Numbers", "---", "",
].join("\n");

describe("proposeChapters", () => {
  test("finds section comments and SectionCover slides, one entry per slide", () => {
    const p = proposeChapters(B.parseDeck(DECK));
    assert.equal(p.slides, 5);
    assert.deepEqual(p.existing, []);
    assert.deepEqual(p.proposals, [
      { id: "s-0001", index: 0, title: "Cover", sources: ["comment"] },
      { id: "s-0002", index: 1, title: "Method", sources: ["comment", "cover"] },
      { id: "s-0004", index: 3, title: "Results", sources: ["cover"] },
    ]);
  });

  test("lists chapters the deck already has", () => {
    const deck = B.parseDeck("---\nName: T\n---\n\n---\nid: s-0001\nchapter: Intro\nchapterId: c-abcd\n---\n");
    assert.deepEqual(proposeChapters(deck).existing, [{ id: "s-0001", title: "Intro" }]);
  });
});

describe("adoptedDeck", () => {
  const deck = B.parseDeck(DECK);

  test("opens the chapters with new chapter ids and sets Style", () => {
    const out = adoptedDeck(deck, { chapters: [{ id: "s-0002", title: "Method" }, { id: "s-0004", title: "Results" }], style: "phd-progress-2026-11" });
    const chapters = B.chaptersOf(out);
    assert.deepEqual(chapters.map((c) => c.title), ["Front", "Method", "Results"]);
    for (const c of chapters.slice(1)) assert.match(c.chapterId, /^c-[0-9a-z]{4}$/);
    assert.equal(B.styleOf(out), "phd-progress-2026-11");
    assert.equal(stripAdoption(out), stripAdoption(deck));
  });

  test("keeps the chapter id of a slide that already opens a chapter", () => {
    const d = B.parseDeck("---\nName: T\n---\n\n---\nid: s-0001\nchapter: Old\nchapterId: c-abcd\n---\n");
    const out = adoptedDeck(d, { chapters: [{ id: "s-0001", title: "New" }] });
    assert.deepEqual(B.chaptersOf(out).map((c) => [c.chapterId, c.title]), [["c-abcd", "New"]]);
  });

  test("refuses an unknown slide, a bad style, an empty or em-dash title, a slide without id", () => {
    assert.throws(() => adoptedDeck(deck, { chapters: [{ id: "s-zzzz", title: "X" }] }), { code: "not-found" });
    assert.throws(() => adoptedDeck(deck, { chapters: [], style: "../x" }), { code: "bad-input" });
    assert.throws(() => adoptedDeck(deck, { chapters: [{ id: "s-0002", title: " " }] }), { code: "bad-input" });
    assert.throws(() => adoptedDeck(deck, { chapters: [{ id: "s-0002", title: "A \u2014 B" }] }), { code: "em-dash" });
    const noIds = B.parseDeck("---\nName: T\n---\n\n---\ntitle: A\n---\n");
    assert.throws(() => adoptedDeck(noIds, { chapters: [] }), { code: "bad-input" });
  });
});

describe("stripAdoption", () => {
  test("ignores exactly id, chapter, chapterId and Style", () => {
    const a = B.parseDeck("---\nName: T\nStyle: new\n---\n\n---\nid: s-0001\nchapter: C\nchapterId: c-abcd\ntitle: A\n---\n");
    const b = B.parseDeck("---\nName: T\n---\n\n---\ntitle: A\n---\n");
    const c = B.parseDeck("---\nName: T\n---\n\n---\ntitle: B\n---\n");
    assert.equal(stripAdoption(a), stripAdoption(b));
    assert.notEqual(stripAdoption(b), stripAdoption(c));
  });
});

describe("adoptDeck", () => {
  test("writes the adopted deck; everything but the four fields is unchanged", async () => {
    const ref = tempDeck(DECK);
    const before = B.parseDeck(readFileSync(ref.file, "utf8"));
    const r = await adoptDeck(ref, { chapters: [{ id: "s-0002", title: "Method" }], style: "new" });
    assert.deepEqual(r, { chapters: 1, style: "new" });
    const after = B.parseDeck(readFileSync(ref.file, "utf8"));
    assert.equal(stripAdoption(after), stripAdoption(before));
    assert.equal(B.chaptersOf(after)[1].title, "Method");
  });
});

describe("deck adopt CLI", () => {
  test("an empty --apply is bad input (exit 2), not a plain adopt", () => {
    const ref = tempDeck(DECK);
    const r = spawnSync(process.execPath, ["--import", "tsx", "src/scripts/deck.ts", "adopt", ref.key, "--apply", ""], { encoding: "utf8", env: { ...process.env, DECK_ROOT: ref.root } });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--apply/);
    assert.equal(readFileSync(ref.file, "utf8"), DECK);
  });
});
