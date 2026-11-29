import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parse as parseYaml } from "yaml";
import {
  parseDeck, serializeDeck, slideSegs, getField, setField, getNotes, setNotes,
  hashBody, slideIndex, chaptersOf, ensureIds, deleteSlideAt, insertSlideAfter,
  replaceSlideAt, mergeImports, parseSingleSlide, type SlideSeg,
} from "../../src/lib/deck/blocks";

const yaml = (body: string): SlideSeg => ({ kind: "slide", leading: "", body, syntax: "yaml" });
const jsx = (body: string): SlideSeg => ({ kind: "slide", leading: "", body, syntax: "jsx" });
const inner = (b: string) => parseYaml(b.split("\n").slice(1, -2).join("\n"));

describe("fields on YAML slides", () => {
  const s = yaml("---\ntitle: T\ntext: |\n  ## H\n   \n---\n");
  test("set puts meta fields at the top in a fixed order", () => {
    let t = setField(s, "chapterId", "c-ab12");
    t = setField(t, "id", "s-aaaa");
    t = setField(t, "chapter", "02 Method");
    assert.equal(t.body.split("\n").slice(1, 4).join("|"), 'id: "s-aaaa"|chapter: "02 Method"|chapterId: "c-ab12"');
    assert.equal(getField(t, "chapter"), "02 Method");
  });
  test("whitespace-only slot lines in text survive", () => {
    const t = setField(s, "id", "s-aaaa");
    assert.equal(inner(t.body).text, inner(s.body).text);
    assert.match(t.body, /\n   \n---\n$/);
  });
  test("multi-line prompt uses a block scalar and reads back", () => {
    const t = setField(s, "prompt", "line one\nline: two");
    assert.match(t.body, /prompt: \|-\n  line one\n  line: two\n/);
    assert.equal(getField(t, "prompt"), "line one\nline: two");
  });
  test("unset removes the key and its continuation lines", () => {
    const t = setField(setField(s, "prompt", "a\nb"), "prompt", undefined);
    assert.equal(t.body, s.body);
  });
});

describe("fields on JSX slides", () => {
  const s = jsx('<Slide image={cover} imageAlt="a id=x">\n  <p>x</p>\n</Slide>\n');
  test("reads nothing from inside other attribute values", () => {
    assert.equal(getField(s, "id"), undefined);
  });
  test("set and read string and expression forms", () => {
    let t = setField(s, "id", "s-aaaa");
    t = setField(t, "prompt", 'say "hi"\nthen');
    assert.match(t.body, /^<Slide id="s-aaaa" prompt=\{"say \\"hi\\"\\nthen"\} image=/);
    assert.equal(getField(t, "prompt"), 'say "hi"\nthen');
  });
  test("unset removes the attribute", () => {
    assert.equal(setField(setField(s, "id", "s-aaaa"), "id", undefined).body, s.body);
  });
});

describe("notes", () => {
  test("YAML notes round trip", () => {
    const s = setNotes(yaml("---\ntitle: T\n---\n"), "Say this.\nThen that.");
    assert.equal(getNotes(s), "Say this.\nThen that.");
    assert.equal(setNotes(s, undefined).body, "---\ntitle: T\n---\n");
  });
  test("JSX raw-text notes are read and replaced", () => {
    const s = jsx("<Slide>\n  <p>x</p>\n  <SlideNotes>Old notes.</SlideNotes>\n</Slide>\n");
    assert.equal(getNotes(s), "Old notes.");
    const t = setNotes(s, "New {notes}");
    assert.match(t.body, /<SlideNotes>\{"New \{notes\}"\}<\/SlideNotes>/);
    assert.equal(getNotes(t), "New {notes}");
    assert.equal(setNotes(s, undefined).body, "<Slide>\n  <p>x</p>\n</Slide>\n");
  });
  test("JSX notes are added before </Slide>", () => {
    const t = setNotes(jsx("<Slide>\n  <p>x</p>\n</Slide>\n"), "N");
    assert.equal(t.body, '<Slide>\n  <p>x</p>\n  <SlideNotes>{"N"}</SlideNotes>\n</Slide>\n');
  });
  test("a self-closing slide is opened to take notes", () => {
    const t = setNotes(jsx('<Slide title="x" />\n'), "N");
    assert.equal(t.body, '<Slide title="x">\n  <SlideNotes>{"N"}</SlideNotes>\n</Slide>\n');
  });
});

const DECK = [
  "---", "Name: T", "---", "",
  'import Slide from "@/components/slides/Slide.astro";', "",
  "---", "id: s-0001", "title: Cover", "---", "",
  "---", "id: s-0002", "chapter: Method", "chapterId: c-meth", "prompt: draft", "---", "",
  '<Slide id="s-0003">', "  x", "</Slide>", "",
  "---", "chapter: Results", "---", "",
].join("\n");

describe("chapters, ids, edits", () => {
  const d = parseDeck(DECK);
  test("chapters: implicit Front, then each chapter opener", () => {
    const c = chaptersOf(d);
    assert.deepEqual(c.map((x) => [x.chapterId, x.title, x.segIndexes.length]), [
      ["c-front", "Front", 1], ["c-meth", "Method", 2], ["", "Results", 1],
    ]);
  });
  test("ensureIds stamps missing slide and chapter ids only", () => {
    const { deck, changed } = ensureIds(d);
    assert.ok(changed);
    const last = slideSegs(deck)[3];
    assert.match(getField(last, "id")!, /^s-[0-9a-z]{4}$/);
    assert.match(getField(last, "chapterId")!, /^c-[0-9a-z]{4}$/);
    assert.equal(getField(slideSegs(deck)[0], "id"), "s-0001");
    assert.equal(ensureIds(deck).changed, false);
  });
  test("slideIndex finds by id", () => {
    assert.equal(d.segments[slideIndex(d, "s-0003")].kind, "slide");
    assert.equal(slideIndex(d, "s-zzzz"), -1);
  });
  test("deleting a chapter opener hands the chapter to its next slide", () => {
    const after = deleteSlideAt(d, slideIndex(d, "s-0002"));
    const s3 = after.segments[slideIndex(after, "s-0003")] as SlideSeg;
    assert.equal(getField(s3, "chapterId"), "c-meth");
    assert.equal(getField(s3, "chapter"), "Method");
  });
  test("deleting the last slide of a chapter removes the chapter", () => {
    const a = deleteSlideAt(d, slideIndex(d, "s-0001"));
    assert.deepEqual(chaptersOf(a).map((c) => c.chapterId), ["c-meth", ""]);
  });
  test("insert and replace keep the rest byte for byte", () => {
    const i = slideIndex(d, "s-0001");
    const ins = insertSlideAfter(d, i, { ...parseSingleSlide("---\nid: s-0009\n---\n"), leading: "\n" });
    assert.equal(slideSegs(ins).length, 5);
    const back = deleteSlideAt(ins, slideIndex(ins, "s-0009"));
    assert.equal(serializeDeck(back), DECK);
    const rep = replaceSlideAt(d, i, { ...(d.segments[i] as SlideSeg), body: "---\nid: s-0001\ntitle: New\n---\n" });
    assert.match(serializeDeck(rep), /title: New/);
  });
  test("mergeImports adds after the last import, skipping duplicates", () => {
    const m = mergeImports(d, [
      'import Slide from "@/components/slides/Slide.astro";',
      'import pic from "@/assets/content/teaching/t/pic.jpg";',
    ]);
    assert.match(serializeDeck(m), /Slide.astro";\nimport pic from "@\/assets\/content\/teaching\/t\/pic.jpg";\n/);
    assert.throws(() => mergeImports(d, ["console.log(1)"]), /not an import/);
  });
  test("hashBody ignores line-ending style", () => {
    assert.equal(hashBody("a\r\nb\r\n"), hashBody("a\nb\n"));
    assert.notEqual(hashBody("a\n"), hashBody("b\n"));
  });
});

describe("fix round 1", () => {
  const bad = "---\nid: s-0001\ntitle: [unclosed\n---\n";
  const badDeck = () => parseDeck(["---", "Name: T", "---", "", bad].join("\n"));
  test("invalid YAML throws from getField and ensureIds", () => {
    assert.throws(() => getField(yaml(bad), "id"), /YAML/);
    assert.throws(() => ensureIds(badDeck()), /segment \d+/);
  });
  test("a present but invalid id throws and leaves the input alone", () => {
    const d = parseDeck("---\nName: T\n---\n\n---\nid: 123\ntitle: x\n---\n");
    const before = serializeDeck(d);
    assert.throws(() => ensureIds(d), /id/);
    assert.equal(serializeDeck(d), before);
    const j = parseDeck('---\nName: T\n---\n\n<Slide id={x}>\n  y\n</Slide>\n');
    assert.throws(() => ensureIds(j), /id/);
  });
  test("ensureIds leaves identified slides byte-identical", () => {
    const text = "---\nName: T\n---\n\n---\nid: s-0001\ntitle: x\n---\n\n<Slide id=\"s-0002\">\n  y\n</Slide>\n";
    const r = ensureIds(parseDeck(text));
    assert.equal(r.changed, false);
    assert.equal(serializeDeck(r.deck), text);
  });
  test("index arguments are checked", () => {
    const d = parseDeck(DECK);
    assert.throws(() => replaceSlideAt(d, 0, d.segments[1] as SlideSeg), /slide/);
    assert.throws(() => replaceSlideAt(d, 99, d.segments[1] as SlideSeg), /slide/);
    assert.throws(() => deleteSlideAt(d, 0), /slide/);
    assert.throws(() => deleteSlideAt(d, -1), /slide/);
    assert.throws(() => insertSlideAfter(d, -1, d.segments[1] as SlideSeg), /index/);
    assert.throws(() => insertSlideAfter(d, 99, d.segments[1] as SlideSeg), /index/);
    assert.equal(slideSegs(insertSlideAfter(d, 0, d.segments[1] as SlideSeg)).length, 5);
  });
  test("special characters round-trip in JSX notes and fields", () => {
    const s = jsx("<Slide>\n  <p>x</p>\n</Slide>\n");
    const n = setNotes(s, "a </SlideNotes> b");
    assert.equal(getNotes(n), "a </SlideNotes> b");
    assert.equal(n.body.match(/<\/SlideNotes>/g)?.length, 1);
    const f = setField(s, "prompt", "R&D <x>");
    assert.equal(getField(f, "prompt"), "R&D <x>");
    assert.ok(!f.body.slice(0, f.body.indexOf("\n")).includes("<x>"));
  });
});
