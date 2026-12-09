import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { sketchProblems } from "../../src/lib/deck/sketch";
import * as B from "../../src/lib/deck/blocks";

const slide = (id: string, extra = "") => `---\nid: ${id}\n${extra}title: T\nprompt: Build it\n---\n`;
const GOOD = `---\nName: T\nStyle: new\n---\n\n${slide("s-0001")}\n${slide("s-0002", "chapter: One\nchapterId: c-aaaa\n")}\n${slide("s-0003")}`;

describe("sketchProblems", () => {
  test("a complete sketch has none", () => {
    assert.deepEqual(sketchProblems(B.parseDeck(GOOD)), []);
  });

  test("names each missing piece", () => {
    const bad = "---\nName: T\n---\n\n---\ntitle: T\n---\n\n---\nid: s-0002\nchapter: One\ntitle: T\nnotes: N\n---\n";
    assert.deepEqual(sketchProblems(B.parseDeck(bad)), [
      "no Style: in the frontmatter (a past deck's slug, or new)",
      "slide 1 has no id",
      "slide 1 has no prompt",
      "slide 2 opens chapter 'One' without a chapterId",
      "slide 2 has no prompt",
    ]);
  });

  test("a deck with no chapter besides Front is incomplete", () => {
    const d = `---\nName: T\nStyle: new\n---\n\n${slide("s-0001")}`;
    assert.deepEqual(sketchProblems(B.parseDeck(d)), ["no chapters: open at least one with chapter: and chapterId:"]);
  });

  test("missing notes are not a problem: notes are Daniel's", () => {
    assert.deepEqual(sketchProblems(B.parseDeck(GOOD)), []);
    assert.ok(!GOOD.includes("notes:"));
  });

  test("an em dash in a prompt or notes is a problem", () => {
    const d = GOOD.replace("prompt: Build it", "prompt: Build \u2014 it");
    assert.deepEqual(sketchProblems(B.parseDeck(d)), ["slide 1 has an em dash in its prompt or notes"]);
  });
});
