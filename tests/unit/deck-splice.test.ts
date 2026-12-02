import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDeck } from "./deck-helpers";
import { compileCheck, getSlide, putSlide, insertAfter, removeSlide, outPath, SpliceError, readDeck, writeDeck } from "../../src/lib/deck/splice";
import { replaceSlideAt, getField, getNotes, setNotes, slideIndex, slideSegs, setField, type SlideSeg } from "../../src/lib/deck/blocks";
import { readLog } from "../../src/lib/deck/log";
import { saveNotes } from "../../src/lib/deck/actions";

const DECK = [
  "---", "Name: T", "---", "",
  'import Slide from "@/components/slides/Slide.astro";',
  'import SlideNotes from "@/components/slides/SlideNotes.astro";', "",
  "---", "id: s-0001", "chapter: Method", "chapterId: c-meth", "title: A", "notes: old", "---", "",
  "---", "id: s-0002", "title: B", "---", "",
].join("\n");

const stage = (ref: { work: string }, msgId: string, text: string) => {
  mkdirSync(join(ref.work, "out"), { recursive: true });
  writeFileSync(outPath(ref as never, msgId), text);
};
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return (e as SpliceError).code; } };

describe("compileCheck", () => {
  test("every deck in the repo compiles", async () => {
    const content = join(import.meta.dirname, "..", "..", "src", "content");
    const decks = (readdirSync(content, { recursive: true }) as string[]).filter((p) => p.replace(/\\/g, "/").endsWith("/deck.mdx"));
    for (const d of decks) await compileCheck(readFileSync(join(content, d), "utf8"), join(content, d));
  });
  test("broken JSX is a compile-error", async () => {
    assert.equal(await code(compileCheck(DECK + "<Slide>\n  <div>\n</Slide>\n", "/x/deck.mdx")), "compile-error");
  });
});

describe("get / put", () => {
  test("replaces the slide, keeps id and chapter, logs the previous block", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: New A\nnotes: old\n---\n");
    assert.deepEqual(await putSlide(ref, "s-0001", "m-0001"), { merged: "none" });
    const text = readFileSync(ref.file, "utf8");
    assert.match(text, /id: s-0001\nchapter: Method\nchapterId: c-meth\ntitle: New A/);
    const spliced = readLog(ref).entries.map((e) => e.entry).find((e) => e.type === "spliced");
    assert.ok(spliced && "previous" in spliced && /title: A/.test(spliced.previous));
    assert.equal(readdirSync(join(ref.work, "history")).length, 1);
  });

  test("a content edit since get is a conflict", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0002", "m-0001");
    writeFileSync(ref.file, DECK.replace("title: B", "title: B2"));
    stage(ref, "m-0001", "---\ntitle: C\n---\n");
    assert.equal(await code(putSlide(ref, "s-0002", "m-0001")), "conflict");
  });

  test("a notes-only edit since get is merged", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    writeFileSync(ref.file, DECK.replace("notes: old", "notes: Daniel's new notes"));
    stage(ref, "m-0001", "---\ntitle: New A\nnotes: old\n---\n");
    assert.deepEqual(await putSlide(ref, "s-0001", "m-0001"), { merged: "metadata" });
    const seg = readDeck(ref).segments[slideIndex(readDeck(ref), "s-0001")] as SlideSeg;
    assert.equal(getNotes(seg), "Daniel's new notes");
  });

  test("both sides changing the notes is a conflict", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    writeFileSync(ref.file, DECK.replace("notes: old", "notes: mine"));
    stage(ref, "m-0001", "---\ntitle: New A\nnotes: theirs\n---\n");
    assert.equal(await code(putSlide(ref, "s-0001", "m-0001")), "conflict");
  });

  test("a deleted slide is not-found", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0002", "m-0001");
    writeFileSync(ref.file, DECK.replace("\n---\nid: s-0002\ntitle: B\n---\n", ""));
    stage(ref, "m-0001", "---\ntitle: C\n---\n");
    assert.equal(await code(putSlide(ref, "s-0002", "m-0001")), "not-found");
  });

  test("em dash and broken MDX are refused and nothing is written", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0002", "m-0001");
    stage(ref, "m-0001", "---\ntitle: A \u2014 B\n---\n");
    assert.equal(await code(putSlide(ref, "s-0002", "m-0001")), "em-dash");
    stage(ref, "m-0001", "<Slide>\n  <div>\n</Slide>\n");
    assert.equal(await code(putSlide(ref, "s-0002", "m-0001")), "compile-error");
    assert.equal(readFileSync(ref.file, "utf8"), DECK);
  });

  test("imports are merged", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0002", "m-0001");
    stage(ref, "m-0001", "---\ntitle: C\nimage: pic\nimageAlt: a picture\n---\n");
    await putSlide(ref, "s-0002", "m-0001", { imports: ['import pic from "./pic.jpg";'] });
    assert.match(readFileSync(ref.file, "utf8"), /SlideNotes.astro";\nimport pic from ".\/pic.jpg";\n/);
  });

  test("put without get is bad-input", async () => {
    const ref = tempDeck(DECK);
    stage(ref, "m-0009", "---\ntitle: C\n---\n");
    assert.equal(await code(putSlide(ref, "s-0002", "m-0009")), "bad-input");
  });
});

describe("insert and delete", () => {
  test("insertAfter stamps a new id and joins the predecessor's chapter", async () => {
    const ref = tempDeck(DECK);
    stage(ref, "m-0001", "---\nchapter: Sneaky\ntitle: Inserted\n---\n");
    const id = await insertAfter(ref, "s-0001", "m-0001");
    const d = readDeck(ref);
    assert.match(id, /^s-[0-9a-z]{4}$/);
    assert.equal(slideSegs(d).length, 3);
    assert.doesNotMatch(readFileSync(ref.file, "utf8"), /Sneaky/);
  });
  test("removeSlide deletes and logs the removed block", async () => {
    const ref = tempDeck(DECK);
    await removeSlide(ref, "s-0002", "m-0001");
    assert.equal(slideIndex(readDeck(ref), "s-0002"), -1);
    const e = readLog(ref).entries.at(-1)!.entry;
    assert.ok(e.type === "spliced" && e.removed === true);
  });
  test("writeDeck keeps 100 history copies", async () => {
    const ref = tempDeck(DECK);
    let d = readDeck(ref);
    for (let k = 0; k < 103; k++) {
      d = { ...d, segments: d.segments.map((s) => (s.kind === "slide" ? setNotes(setField(s, "prompt", undefined), String(k)) : s)) };
      await writeDeck(ref, readDeck(ref), d, { check: false });
    }
    assert.equal(readdirSync(join(ref.work, "history")).length, 100);
  });
});

describe("fix round 1", () => {
  const spliced = (ref: never) => readLog(ref).entries.filter((e) => e.entry.type === "spliced");

  test("retry after a crash between write and log is idempotent", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: New A\nnotes: old\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    const logFile = join(ref.work, "log.jsonl");
    const lines = readFileSync(logFile, "utf8").split("\n").filter(Boolean);
    writeFileSync(logFile, lines.slice(0, -1).map((l) => l + "\n").join(""));
    assert.equal(spliced(ref as never).length, 0);
    assert.deepEqual(await putSlide(ref, "s-0001", "m-0001"), { merged: "none" });
    assert.equal(spliced(ref as never).length, 1);
    assert.equal(readdirSync(join(ref.work, "history")).length, 1);
  });

  test("a double put leaves one log entry and one history copy", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: New A\nnotes: old\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    assert.deepEqual(await putSlide(ref, "s-0001", "m-0001"), { merged: "none" });
    assert.equal(spliced(ref as never).length, 1);
    assert.equal(readdirSync(join(ref.work, "history")).length, 1);
  });

  const forms: [string, string][] = [
    ["entity name", "&mdash;"], ["decimal", "&#8212;"], ["decimal zeros", "&#0008212;"],
    ["hex lower", "&#x2014;"], ["hex upper", "&#X2014;"], ["escape text", String.raw`\u2014`], ["escape braces", String.raw`\u{2014}`], ["escape braces zeros", String.raw`\u{0002014}`],["real character", "\u2014"],
  ];
  for (const [name, form] of forms) {
    test(`escaped em dash (${name}) in the slide is refused`, async () => {
      const ref = tempDeck(DECK);
      await getSlide(ref, "s-0002", "m-0001");
      stage(ref, "m-0001", `---\ntitle: A ${form} B\n---\n`);
      assert.equal(await code(putSlide(ref, "s-0002", "m-0001")), "em-dash");
      assert.equal(readFileSync(ref.file, "utf8"), DECK);
    });
    test(`escaped em dash (${name}) in imports is refused`, async () => {
      const ref = tempDeck(DECK);
      await getSlide(ref, "s-0002", "m-0001");
      stage(ref, "m-0001", "---\ntitle: C\n---\n");
      assert.equal(await code(putSlide(ref, "s-0002", "m-0001", { imports: [`import pic from "./a${form}b.jpg";`] })), "em-dash");
    });
  }

  test("a prompt added after get is kept and does not conflict", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0002", "m-0001");
    writeFileSync(ref.file, DECK.replace("title: B\n", "title: B\nprompt: make it shorter\n"));
    stage(ref, "m-0001", "---\ntitle: C\n---\n");
    await putSlide(ref, "s-0002", "m-0001");
    const d = readDeck(ref);
    assert.equal(getField(d.segments[slideIndex(d, "s-0002")] as SlideSeg, "prompt"), "make it shorter");
    assert.match(readFileSync(ref.file, "utf8"), /title: C/);
  });
});

describe("already-spliced", () => {
  test("get after a put with the same msgId is refused and leaves the base alone", async () => {
    const ref = tempDeck(DECK);
    await getSlide(ref, "s-0001", "m-0001");
    stage(ref, "m-0001", "---\ntitle: New A\nnotes: old\n---\n");
    await putSlide(ref, "s-0001", "m-0001");
    assert.equal(await code(getSlide(ref, "s-0001", "m-0001")), "already-spliced");
    assert.equal(await code(getSlide(ref, "s-0001", "m-0002")), "ok");
  });
});

describe("CRLF working tree (core.autocrlf=true)", () => {
  const CRLF = [
    "---", "Name: T", "---", "",
    'import Slide from "@/components/slides/Slide.astro";',
    'import SlideNotes from "@/components/slides/SlideNotes.astro";', "",
    "---", "id: s-0001", "title: A", "notes: old", "---", "",
    '<Slide id="s-0003" title="J">',
    "  <p>x</p>",
    '  <SlideNotes>{"old"}</SlideNotes>',
    "</Slide>", "",
  ].join("\r\n");
  const allCrlf = (t: string) => !/(?<!\r)\n/.test(t);
  const cases: [string, string, string, string][] = [
    ["yaml", "s-0001", "---\ntitle: New A\nnotes: old\n---\n", "title: New A"],
    ["jsx", "s-0003", '<Slide title="New J">\n  <p>y</p>\n  <SlideNotes>{"old"}</SlideNotes>\n</Slide>\n', 'title="New J"'],
  ];
  for (const [kind, id, staged, marker] of cases) {
    test(`${kind}: get then put keeps CRLF`, async () => {
      const ref = tempDeck(CRLF);
      await getSlide(ref, id, "m-0001");
      stage(ref, "m-0001", staged);
      assert.deepEqual(await putSlide(ref, id, "m-0001"), { merged: "none" });
      const out = readFileSync(ref.file, "utf8");
      assert.ok(out.includes(marker));
      assert.ok(allCrlf(out), "every line ending is CRLF");
    });
    test(`${kind}: get, Daniel edits the notes, put merges the metadata and keeps CRLF`, async () => {
      const ref = tempDeck(CRLF);
      await getSlide(ref, id, "m-0001");
      await saveNotes(ref, id, "new notes");
      stage(ref, "m-0001", staged);
      assert.deepEqual(await putSlide(ref, id, "m-0001"), { merged: "metadata" });
      const out = readFileSync(ref.file, "utf8");
      assert.ok(out.includes(marker));
      assert.equal(getNotes(slideSegs(readDeck(ref))[kind === "yaml" ? 0 : 1]), "new notes");
      assert.ok(allCrlf(out), "every line ending is CRLF");
    });
  }
});

describe("Windows robustness", () => {
  const eperm = () => Object.assign(new Error("locked"), { code: "EPERM" });
  const exdev = () => Object.assign(new Error("cross-device"), { code: "EXDEV" });

  test("a locked history file does not abort the deck write", async () => {
    const ref = tempDeck(DECK);
    mkdirSync(join(ref.work, "history"), { recursive: true });
    for (let k = 0; k < 105; k++) writeFileSync(join(ref.work, "history", `${String(k).padStart(4, "0")}.mdx`), "x");
    const deck = readDeck(ref);
    const i = slideIndex(deck, "s-0002");
    await writeDeck(ref, deck, replaceSlideAt(deck, i, setField(deck.segments[i] as SlideSeg, "chapter", "Z")), { unlink: () => { throw eperm(); } });
    assert.match(readFileSync(ref.file, "utf8"), /chapter: Z/);
  });

  test("the temp file lives in the runtime folder, not next to the deck", async () => {
    const ref = tempDeck(DECK);
    const seen: string[] = [];
    await writeDeck(ref, readDeck(ref), readDeck(ref), { rename: (from, to) => { seen.push(from); renameSync(from, to); } });
    assert.equal(seen.length, 1);
    assert.ok(seen[0].startsWith(ref.work), seen[0]);
    assert.deepEqual(readdirSync(dirname(ref.file)), ["deck.mdx"]);
  });

  test("a cross-device rename falls back to a temp file next to the deck", async () => {
    const ref = tempDeck(DECK);
    const seen: string[] = [];
    await writeDeck(ref, readDeck(ref), readDeck(ref), {
      rename: (from, to) => { seen.push(from); if (from.startsWith(ref.work)) throw exdev(); renameSync(from, to); },
    });
    assert.equal(seen.length, 2);
    assert.ok(seen[1].startsWith(dirname(ref.file)));
    assert.deepEqual(readdirSync(dirname(ref.file)), ["deck.mdx"]);
    assert.deepEqual(readdirSync(ref.work).filter((f) => f.includes(".tmp-")), []);
    assert.equal(readFileSync(ref.file, "utf8"), DECK);
  });
});
