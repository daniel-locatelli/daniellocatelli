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

// Triples as raw slide text, so that what is compared is the whole file.
const y = (id: string, ...rest: string[]) => s(`s-000${id}`, ...rest);
const j = (text: string, notes = "", at = "") =>
  `\n<Slide id="s-000a"${at}>\n  <p>${text}</p>\n${notes ? `  <SlideNotes>${notes}</SlideNotes>\n` : ""}</Slide>\n`;
const undo = (b: string, a: string, c: string) => serializeDeck(undoChange(deck(b), deck(a), deck(c))).slice(HEAD.length);
const refuses = (b: string, a: string, c: string, message = /./) =>
  assert.throws(() => undo(b, a, c), (e: DeckError) => e.code === "conflict" && message.test(e.message));
const M = ["chapter: M", "chapterId: c-mmmm"], N = ["chapter: N", "chapterId: c-nnnn"];

describe("undoChange: values it cannot read", () => {
  test("a numeric chapter and numeric notes stay", () => {
    assert.equal(
      undo(y("a", "chapter: 2024", "prompt: x"), y("a", "chapter: 2024", "prompt: y"), y("a", "chapter: 2024", "prompt: y", "notes: 42")),
      y("a", "chapter: 2024", "prompt: x", "notes: 42"));
  });
  test("a chapter expression stays", () => {
    assert.equal(
      undo(j("T", "", ' chapter={TITLE} prompt="x"'), j("T", "", ' chapter={TITLE} prompt="y"'), j("T", "n", ' chapter={TITLE} prompt="y"')),
      j("T", "n", ' chapter={TITLE} prompt="x"'));
  });
  test("having to write one is a conflict", () => {
    refuses(y("a", "title: A"), y("a", "title: A2"), y("a", "title: A2", "notes: 42"));
    refuses(y("a", "prompt: 1"), y("a", "prompt: x"), y("a", "prompt: x", "notes: n"));
    refuses(j("T", "", ' chapter="A &amp; B"'), j("T", "", ' chapter="C"'), j("T", "n", ' chapter="C"'));
  });
});

describe("undoChange: notes with markup", () => {
  const em = "say <em>this</em> slowly";
  test("added since, they survive a content revert", () => {
    assert.equal(undo(j("Old"), j("New"), j("New", em)), j("Old", em));
  });
  test("undoing a notes edit brings them back", () => {
    assert.equal(undo(j("T", em), j("T", "plain"), j("T", "plain", ' prompt="p"')), j("T", em, ' prompt="p"'));
  });
  test("between two syntaxes they are a conflict", () => {
    refuses(y("a", "title: A"), j("T"), j("T", em));
  });
  test("several or self-closing notes elements are a conflict", () => {
    refuses(j("Old", "n"), j("New", "n"), j("New", "n</SlideNotes><SlideNotes>m"));
    refuses(j("Old"), j("New<SlideNotes />"), j("New<SlideNotes />", "", ' prompt="p"'));
  });
  test("notes added to a self-closing slide survive a content revert", () => {
    const tag = (t: string) => `\n<Slide id="s-000a" t="${t}"`;
    const notes = ">\n  <SlideNotes>n</SlideNotes>\n</Slide>\n";
    assert.equal(undo(tag("1") + " />\n", tag("2") + " />\n", tag("2") + notes), tag("1") + notes);
  });
});

describe("undoChange: chapters", () => {
  test("no slide changes chapter silently", () => {
    refuses(y("z") + y("a", ...M) + y("b"), y("z") + y("b", ...M), y("z") + y("d") + y("b", ...M));
    refuses(y("z") + y("a", ...M) + y("b") + y("c", ...N), y("z") + y("b", ...M) + y("c", ...N), y("z") + y("c", ...N) + y("b", ...M));
    refuses(y("a", ...M) + y("b", ...N) + y("c"), y("b", ...N) + y("c") + y("a", ...M), y("b", ...N) + y("c") + y("a", ...M) + y("d"));
    refuses(y("z") + y("a", ...M) + y("b") + y("c"), y("z") + y("a", ...M) + y("c"), y("z") + y("c", ...M));
  });
  test("a slide without an id keeps its chapter too", () => {
    const anon = "\n---\ntitle: new\n---\n";
    refuses(y("z") + y("a", ...M) + y("b"), y("z") + y("b", ...M), y("z") + anon + y("b", ...M));
    assert.equal(undo(y("z") + y("a", ...M) + y("b"), y("z") + y("b", ...M), y("z") + y("b", ...M) + anon), y("z") + y("a", ...M) + y("b") + anon);
  });
  test("a chapter never gets two openers", () => {
    refuses(y("a", ...M) + y("b") + y("c"), y("b", ...M) + y("c"), y("c", ...M) + y("b"));
  });
  test("undos across chapters work when another slide changed since", () => {
    const z = y("z", "title: worker");
    const cases = [
      [y("a", ...M) + y("b") + y("c", ...N), y("a", ...M) + y("c", ...N) + y("b")], // move to another chapter
      [y("a", ...M) + y("b") + y("c", ...N), y("b", ...M) + y("c", ...N) + y("a")], // move an opener
      [y("a", ...M), y("a", ...M) + y("b", ...N)], // new chapter
      [y("a", ...M) + y("b"), y("a", "chapter: M2", "chapterId: c-mmmm") + y("b")], // rename
      [y("a", ...M) + y("b"), y("b", ...M)], // delete of an opener
    ];
    for (const [b, a] of cases) assert.equal(undo(y("z") + b, y("z") + a, z + a), z + b);
  });
  test("a new chapter that holds another slide by now stays", () => {
    refuses(y("a"), y("a") + y("b", ...N), y("a") + y("b", ...N) + y("d"));
  });
});

describe("undoChange: ids, newlines, comments", () => {
  test("a repeated id is a conflict in any deck", () => {
    refuses(y("a", "title: A"), y("a", "title: A2"), y("a", "title: Mine") + y("a", "title: A2"), /s-000a/);
    refuses(y("a") + y("b"), y("b") + y("a"), y("b") + y("a") + y("a", "title: copy"));
    refuses(y("a") + y("a"), y("a"), y("a"));
    refuses(y("a"), y("a") + y("a"), y("a"));
  });
  test("a changed slide without an id is a conflict", () => {
    refuses("\n---\ntitle: A\n---\n", "\n---\ntitle: A2\n---\n", "\n---\ntitle: A2\n---\n" + y("b"));
  });
  test("moving a slide that was deleted since cannot be undone", () => {
    refuses(y("a") + y("b") + y("c"), y("c") + y("a") + y("b"), y("a") + y("b"));
  });
  test("a missing final newline never joins two slides", () => {
    const J = (i: string) => `<Slide id="s-000${i}">\n</Slide>`;
    assert.equal(undo(`${J("a")}\n${J("b")}`, `${J("a")}\n`, `${J("a")}\n${J("d")}\n`), `${J("a")}\n${J("b")}\n${J("d")}\n`);
    assert.equal(undo(`${J("a")}\n${J("b")}`, `${J("b")}\n${J("a")}`, `${J("b")}\n${J("a")}\n${J("d")}`), `${J("a")}\n${J("b")}\n${J("d")}`);
    // Nothing in between: the exact bytes.
    assert.equal(undo(`${J("a")}\n${J("b")}\n${J("c")}`, `${J("a")}\n${J("b")}`, `${J("a")}\n${J("b")}`), `${J("a")}\n${J("b")}\n${J("c")}`);
    const b = (y("a") + y("b")).trimEnd(), a = y("b") + y("a");
    assert.equal(undo(b, a, a), b);
  });
  test("unparsable YAML elsewhere is a conflict that says so", () => {
    refuses(y("a", "title: A") + y("b"), y("a", "title: A2") + y("b"), y("a", "title: A2") + y("b", "title: [x"), /YAML does not parse/);
  });
  test("undoing an insert refuses when a comment was added above the slide", () => {
    refuses(y("a"), y("a") + y("b"), `${y("a")}\n{/* todo */}${y("b")}`);
  });
  test("the first slide of an empty deck takes no header text with it", () => {
    const c = "\n{/* plan */}\n";
    assert.equal(undo(c, c + y("a"), c + y("a")), c);
    refuses(c, c + y("a"), c + y("a") + y("b"));
  });
});

describe("undoChange: whole decks", () => {
  const before = y("a", "title: A", "prompt: p", "notes: n") + y("b");
  const after = j("T", "n", ' prompt="p"') + y("b");
  test("a YAML slide turned into JSX and back", () => {
    assert.equal(undo(before, after, after), before);
    assert.equal(undo(before, after, after + y("c")), before + y("c"));
    assert.equal(undo(before, after, j("T", "mine", ' prompt="p"') + y("b")), y("a", "title: A", "prompt: p", "notes: mine") + y("b"));
    assert.equal(undo(before, after, j("T", "n", ' prompt="q"') + y("b")), y("a", "title: A", "prompt: q", "notes: n") + y("b"));
    assert.equal(undo(before, after, j("T", "n") + y("b")), y("a", "title: A", "notes: n") + y("b"));
  });
  test("a CRLF deck stays CRLF", () => {
    const crlf = (t: string) => parseDeck((HEAD + t).replace(/\n/g, "\r\n"));
    const r = undoChange(crlf(y("a", "title: A") + y("b")), crlf(y("a", "title: A2")), crlf(y("a", "title: A2", "notes: mine")));
    assert.equal(serializeDeck(r), (HEAD + y("a", "title: A", "notes: mine") + y("b")).replace(/\n/g, "\r\n"));
  });
  test("text between slides is kept once, and an import added by the change stays", () => {
    const css = "\n<style>x</style>\n";
    assert.equal(undo(y("a") + css + y("b"), css + y("b"), css + y("b")), y("a") + css + y("b"));
    assert.equal(undo(y("a") + css + y("b"), y("a") + css, y("a") + css), y("a") + css + y("b"));
    assert.equal(undo(y("a", "t: 1") + css + y("b"), y("a", "t: 2") + css + y("b"), y("a", "t: 2") + css + y("b", "t: 3")), y("a", "t: 1") + css + y("b", "t: 3"));
    const imp = 'import X from "./X.astro";\n';
    assert.equal(undo(y("a", "t: 1"), imp + y("a", "t: 2"), imp + y("a", "t: 2")), imp + y("a", "t: 1"));
  });
});

describe("undoChange: act markers and other text between slides", () => {
  const act = (id: string) => `\n<Act id="${id}" />\n`;
  const X = act("x"), Y = act("y"), a = y("a"), b = y("b"), c = y("c"), d = y("d"), a2 = y("a", "t: 2"), b2 = y("b", "t: 2"), c2 = y("c", "t: 2");
  test("a deleted slide comes back into its act", () => {
    assert.equal(undo(a + X + b + c, a + X + c, a + X + c2), a + X + b + c2);
    assert.equal(undo(X + a + Y + b, X + Y + b, X + Y + b2), X + a + Y + b2);
    assert.equal(undo(a + X + b + Y + c, a + X + Y + c, a + X + Y + c2), a + X + b + Y + c2);
    assert.equal(undo(a + b + X + c, a + X + c, a + X + c2), a + b + X + c2);
    assert.equal(undo(a + X + b, X + b, X + b2), a + X + b2);
  });
  test("a marker used twice is no problem while the text is unchanged", () => {
    assert.equal(undo(a + X + b + Y + X + c, a + X + b + Y + X, a + X + b2 + Y + X), a + X + b2 + Y + X + c);
  });
  test("a moved slide goes back across markers, alone", () => {
    assert.equal(undo(a + X + b + c, c + a + X + b, c + a2 + X + b), a2 + X + b + c);
    assert.equal(undo(a + X + b + c, X + a + b + c, X + a + b + c2), a + X + b + c2);
    assert.equal(undo(a + X + b + Y + c, a + X + Y + c + b, a + X + Y + c2 + b), a + X + b + Y + c2);
    assert.equal(undo(a + X + b + c, c + a + X + b, c + a + X + b + d), a + X + b + c + d);
  });
  test("swapped neighbours go back, unless a slide added between them makes it ambiguous", () => {
    assert.equal(undo(a + b + c, b + a + c, b + a + c2), a + b + c2);
    refuses(a + b, b + a, b + d + a);
  });
  test("text changed since: only next to the same text, and only when that occurs once", () => {
    assert.equal(undo(a + X + b + c, a + X + c, a + X + c + Y), a + X + b + c + Y);
    assert.equal(undo(a + X + b + c, a + X + c, a + Y + d + X + c), a + Y + d + X + b + c);
    assert.equal(undo(a + b + X + c, a + X + c, a + Y + c), a + b + Y + c);
    refuses(a + X + b + c, a + X + c, a + Y + c);
    refuses(a + X + b + c, a + X + c, a + X + c + X + d);
    refuses(a + b, b, Y + b);
  });
  test("a slide moved to another act since is not moved again", () => {
    const Z = act("z");
    refuses(X + a + Y + Z + b, X + Y + a + Z + b, X + Y + Z + a + b2);
    assert.equal(undo(X + a + Y + b, X + Y + a + b, X + a + Y + b2), X + a + Y + b2); // already back
  });
  test("several slides moved at once is a conflict once something else changed", () => {
    refuses(a + b + c + d, d + c + b + a, d + c + b + a2);
  });
  test("an import or a new frontmatter since does not matter", () => {
    const imp = '\nimport Z from "./Z.astro";\n';
    assert.equal(undo(imp + a + X + b, imp + X + b, imp.trimEnd() + '\nimport W from "./W.astro";\n' + X + b2), imp.trimEnd() + '\nimport W from "./W.astro";\n' + a + X + b2);
    const styled = parseDeck("---\nName: T\nStyle: t\n---\n" + b);
    assert.equal(serializeDeck(undoChange(deck(a, b), deck(b), styled)), "---\nName: T\nStyle: t\n---\n" + a + b);
  });
  test("the refusal names the slide that would change chapter", () => {
    refuses(y("z") + y("a", ...M) + b, y("z") + y("b", ...M), y("z") + d + y("b", ...M), /undoing this would move slide s-000d to another chapter/);
  });
});

describe("a deck whose line ends were converted since", () => {
  type D = ReturnType<typeof deck>;
  const to = (eol: string, d: D) => parseDeck(serializeDeck(d).replace(/\r?\n/g, eol));
  const worker = s("s-000a", "title: A by worker");
  const A2 = s("s-000a", "title: A2");
  const cases: [string, D, D, D, D][] = [
    ["a deleted slide, nothing else since", deck(A, B, C), deck(A, C), deck(A, C), deck(A, B, C)],
    ["a deleted slide, then a splice", deck(A, B, C), deck(A, C), deck(worker, C), deck(worker, B, C)],
    ["a changed slide", deck(A, B), deck(A2, B), deck(A2, B, C), deck(A, B, C)],
    ["an added slide", deck(A, C), deck(A, B, C), deck(worker, B, C), deck(worker, C)],
  ];
  for (const [way, was, is] of [["CRLF to LF", "\r\n", "\n"], ["LF to CRLF", "\n", "\r\n"]]) {
    for (const [name, b, a, c, want] of cases) {
      test(`${way}: ${name}`, () => {
        assert.equal(serializeDeck(undoChange(to(was, b), to(was, a), to(is, c))), serializeDeck(to(is, want)));
      });
    }
  }
  test("a file that only mixes line ends is not converted", () => {
    const mixed = parseDeck(serializeDeck(deck(A, C)) + "\r\n");
    assert.equal(serializeDeck(undoChange(deck(A, B, C), deck(A, C), mixed)), serializeDeck(deck(A, B, C)) + "\r\n");
  });
});
