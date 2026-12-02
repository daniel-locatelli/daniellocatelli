import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseDeck, serializeDeck, slideSegs, getField } from "../../src/lib/deck/blocks";
import { undoChange } from "../../src/lib/deck/merge";
import type { DeckError } from "../../src/lib/deck/errors";

const HEAD = "---\nName: T\n---\n";
const s = (id: string, ...rest: string[]) => `\n---\nid: ${id}\n${rest.map((r) => r + "\n").join("")}---\n`;
const deck = (...slides: string[]) => parseDeck(HEAD + slides.join(""));
const A = s("s-000a", "title: A"), B = s("s-000b", "title: B"), C = s("s-000c", "title: C"), D = s("s-000d", "title: D");
const ids = (d: ReturnType<typeof deck>) => slideSegs(d).map((x) => getField(x, "id")!.slice(-1)).join("");
const conflicts = (f: () => unknown) => assert.throws(f, (e: DeckError) => e.code === "conflict");

describe("undoChange", () => {
  test("with nothing in between it restores the bytes", () => {
    const cases: [ReturnType<typeof deck>, ReturnType<typeof deck>][] = [
      [deck(A, B, C), deck(A, C)],
      [deck(A, C), deck(A, B, C)],
      [deck(A, B, C), deck(C, A, B)],
      [deck(A, B), deck(A, s("s-000b", "title: B2"))],
    ];
    for (const [b, a] of cases) assert.equal(serializeDeck(undoChange(b, a, a)), serializeDeck(b));
  });
  test("a worker splice on another slide survives", () => {
    const worker = s("s-000a", "title: A by worker");
    assert.equal(serializeDeck(undoChange(deck(A, B, C), deck(A, C), deck(worker, C))), serializeDeck(deck(worker, B, C)));
  });
  test("a notes edit on the same slide survives a revert of its content", () => {
    const r = undoChange(deck(A), deck(s("s-000a", "title: New")), deck(s("s-000a", "title: New", "notes: mine")));
    assert.equal(serializeDeck(r), serializeDeck(deck(s("s-000a", "title: A", "notes: mine"))));
  });
  test("content changed since is a conflict", () => {
    conflicts(() => undoChange(deck(A), deck(s("s-000a", "title: New")), deck(s("s-000a", "title: Newer"))));
  });
  test("undoing an insert refuses when the new slide was worked on", () => {
    conflicts(() => undoChange(deck(A), deck(A, B), deck(A, s("s-000b", "title: filled in"))));
  });
  test("a slide deleted since cannot be reverted", () => {
    conflicts(() => undoChange(deck(A, B), deck(A, s("s-000b", "title: B2")), deck(A)));
  });
  test("undoing a move keeps a slide added since, refuses after another move", () => {
    assert.equal(ids(undoChange(deck(A, B, C), deck(C, A, B), deck(C, A, B, D))), "abcd");
    conflicts(() => undoChange(deck(A, B, C), deck(C, A, B), deck(B, C, A)));
  });
  test("content revert works after a move", () => {
    const n = s("s-000a", "title: New");
    assert.equal(serializeDeck(undoChange(deck(A, B), deck(n, B), deck(B, n))), serializeDeck(deck(B, A)));
  });
  test("a prompt edit whose prompt was sent since is a conflict", () => {
    conflicts(() => undoChange(deck(s("s-000a", "prompt: x")), deck(s("s-000a", "prompt: y")), deck(s("s-000a"))));
  });
  test("undoing the delete of a chapter opener takes the chapter back", () => {
    const open = s("s-000a", "chapter: M", "chapterId: c-mmmm", "title: A");
    const b = deck(open, B), a = deck(s("s-000b", "chapter: M", "chapterId: c-mmmm", "title: B"));
    assert.equal(serializeDeck(undoChange(b, a, a)), serializeDeck(b));
  });
});
