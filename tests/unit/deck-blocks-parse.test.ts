import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDeck, serializeDeck, slideSegs, parseSingleSlide } from "../../src/lib/deck/blocks";

const CONTENT = join(import.meta.dirname, "..", "..", "src", "content");
const decks = (readdirSync(CONTENT, { recursive: true }) as string[])
  .filter((p) => p.replace(/\\/g, "/").endsWith("/deck.mdx"))
  .map((p) => join(CONTENT, p));

describe("parseDeck on every deck in the repo", () => {
  test("finds at least one deck", () => assert.ok(decks.length >= 5));
  for (const file of decks) {
    test(`round-trips byte for byte: ${file}`, () => {
      const text = readFileSync(file, "utf8");
      assert.equal(serializeDeck(parseDeck(text)), text);
    });
    test(`finds every top-level slide: ${file}`, () => {
      const text = readFileSync(file, "utf8");
      const lines = text.split(/\r?\n/);
      const fm = lines[0] === "---" ? lines.indexOf("---", 1) + 1 : 0;
      let yaml = 0;
      for (let i = fm; i < lines.length; i++) {
        if (lines[i] === "---") {
          yaml++;
          const close = lines.indexOf("---", i + 1);
          if (close < 0) break; // unterminated block: indexOf would return -1 and loop forever
          i = close;
        }
      }
      const jsx = lines.filter((l) => /^<Slide(?=[\s>/]|$)/.test(l)).length;
      assert.equal(slideSegs(parseDeck(text)).length, yaml + jsx);
    });
  }
});

const SAMPLE = [
  "---",
  "Name: T",
  "---",
  "",
  'import Slide from "@/components/slides/Slide.astro";',
  "",
  "{/* ── Cover ── */}",
  "",
  "---",
  "title: One",
  "---",
  "",
  '<Slide id="s-aaaa">',
  "  <p>two</p>",
  "</Slide>",
  "",
  "<style>{`",
  "  .x { color: red; }",
  "`}</style>",
  "",
  "<Slide title=\"three\" />",
  "",
].join("\n");

describe("parseDeck segments", () => {
  const deck = parseDeck(SAMPLE);
  test("header holds frontmatter and imports", () => {
    assert.equal(deck.segments[0].kind, "header");
    assert.match((deck.segments[0] as { text: string }).text, /import Slide/);
  });
  test("a section comment above a slide is its leading text", () => {
    const first = slideSegs(deck)[0];
    assert.match(first.leading, /Cover/);
    assert.equal(first.syntax, "yaml");
    assert.equal(first.body, "---\ntitle: One\n---\n");
  });
  test("non-slide content between slides is a fixed 'other' segment", () => {
    const other = deck.segments.find((s) => s.kind === "other");
    assert.ok(other && /<style>/.test((other as { text: string }).text));
  });
  test("JSX and self-closing slides", () => {
    const s = slideSegs(deck);
    assert.equal(s.length, 3);
    assert.equal(s[1].syntax, "jsx");
    assert.equal(s[1].body, '<Slide id="s-aaaa">\n  <p>two</p>\n</Slide>\n');
    assert.equal(s[2].body, '<Slide title="three" />\n');
  });
  test("nested <Slide…> components do not end the slide early", () => {
    const d = parseDeck('---\nName: T\n---\n\n<Slide>\n  <SlideNotes>n</SlideNotes>\n  <SlideImage src={a} />\n</Slide>\n');
    assert.equal(slideSegs(d).length, 1);
    assert.match(slideSegs(d)[0].body, /<\/Slide>\n$/);
  });
  test("a '>' inside an attribute value does not close the tag", () => {
    const d = parseDeck('---\nName: T\n---\n\n<Slide imageAlt="a > b" data={{ x: "}" }}>\n  hi\n</Slide>\n');
    assert.equal(slideSegs(d)[0].body, '<Slide imageAlt="a > b" data={{ x: "}" }}>\n  hi\n</Slide>\n');
  });
  test("CRLF is preserved", () => {
    const crlf = SAMPLE.replace(/\n/g, "\r\n");
    const d = parseDeck(crlf);
    assert.equal(d.eol, "\r\n");
    assert.equal(serializeDeck(d), crlf);
  });
});

describe("parseSingleSlide", () => {
  test("accepts one YAML slide (no frontmatter detection)", () => {
    assert.equal(parseSingleSlide("---\ntitle: x\n---\n").syntax, "yaml");
  });
  test("accepts one JSX slide", () => {
    assert.equal(parseSingleSlide("<Slide>\n  x\n</Slide>\n").syntax, "jsx");
  });
  test("rejects two slides", () => {
    assert.throws(() => parseSingleSlide("---\na: 1\n---\n\n---\nb: 2\n---\n"), /exactly one slide/);
  });
  test("rejects stray text", () => {
    assert.throws(() => parseSingleSlide("hello\n---\na: 1\n---\n"), /exactly one slide/);
  });
});
