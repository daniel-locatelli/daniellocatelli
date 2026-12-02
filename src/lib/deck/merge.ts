import * as B from "./blocks";
import { DeckError } from "./errors";

const META = ["prompt", "chapter", "chapterId"] as const;
type Key = B.Field | "notes";

const refuse = (why: string) => new DeckError("conflict", `${why}; this can no longer be undone cleanly`);
const conflict = (what: string) => refuse(`${what} changed since`);

const idOf = (s: B.Segment) => (s.kind === "slide" ? B.getField(s, "id") : undefined);

/** Only the last segment of a file can lack a line break; with one, every segment can go anywhere. */
function closed(deck: B.Deck, eol: string): B.Deck {
  const close = (t: string) => (t === "" || t.endsWith("\n") ? t : t + eol);
  return { ...deck, segments: deck.segments.map((s) => (s.kind === "slide" ? { ...s, body: close(s.body) } : { ...s, text: close(s.text) })) };
}

function byId(deck: B.Deck): Map<string, B.SlideSeg> {
  const m = new Map<string, B.SlideSeg>();
  for (const s of B.slideSegs(deck)) {
    let id: string | undefined;
    try { id = idOf(s); } catch (e) { throw refuse((e as Error).message); }
    if (!id) continue;
    if (m.has(id)) throw refuse(`two slides have the id ${id}`);
    m.set(id, s);
  }
  return m;
}

const anonymous = (deck: B.Deck) => B.slideSegs(deck).filter((s) => !idOf(s)).map((s) => s.body).join("");

// --- One slide --------------------------------------------------------------

/** Notes text that MDX may read as more than plain words, so it means something else as a string. */
const MARKUP = /[<>{}&*_`~[\]\\|$#\n]|:\/\/|www\./;

/** A field or the notes for comparing: "=" and the text, or "?" and the source when there is no plain text to read. */
function value(s: B.SlideSeg, k: Key): string | undefined {
  const raw = B.rawOf(s, k);
  const text = k === "notes" ? B.getNotes(s) : B.getField(s, k);
  if (s.syntax === "jsx" && k === "notes") {
    if ((s.body.match(/<SlideNotes\b/g) ?? []).length !== (raw === undefined ? 0 : 1)) throw refuse("a slide has several or unreadable <SlideNotes>");
    const inner = raw?.match(/^<SlideNotes>([\s\S]*)<\/SlideNotes>$/)?.[1].trim();
    // getNotes returns the source itself unless that is a string expression.
    if (raw !== undefined && (inner === undefined || (inner === text && MARKUP.test(inner)))) return `?${raw}`;
  }
  // JSX decodes entities in a quoted attribute; getField does not.
  if (s.syntax === "jsx" && k !== "notes" && raw?.includes("&") && !raw.startsWith("{")) return `?${raw}`;
  return text !== undefined ? `=${text}` : raw !== undefined ? `?${raw}` : undefined;
}

/** `to` with the field or notes of `from`; untouched when they are the same already. */
function carry(to: B.SlideSeg, from: B.SlideSeg, k: Key, eol: string, what: string): B.SlideSeg {
  const want = value(from, k);
  if (value(to, k) === want) return to;
  let out: B.SlideSeg;
  if (k === "notes" && to.syntax === "jsx" && from.syntax === "jsx") out = B.copyJsxNotes(to, from, eol);
  else if (want?.startsWith("?") || value(to, k)?.startsWith("?")) throw refuse(`${what} cannot be rewritten safely`);
  else out = k === "notes" ? B.setNotes(to, B.getNotes(from), eol) : B.setField(to, k, B.getField(from, k), eol);
  if (value(out, k) !== want) throw refuse(`${what} cannot be rewritten safely`);
  return out;
}

/** The slide without its notes, prompt and chapter fields: what a worker builds. `<Slide />` and `<Slide></Slide>` are the same. */
function core(s: B.SlideSeg, eol: string): string {
  const { body } = B.setNotes(META.reduce((t, f) => B.setField(t, f, undefined, eol), s), undefined, eol);
  return s.syntax === "jsx" ? body.replace(/(\s*\/>|>\s*<\/Slide\s*>)\s*$/, ">") : body;
}

/** Inverts after -> before for one value, on `cur`. */
function inverse(b: string | undefined, a: string | undefined, c: string | undefined, what: string): string | undefined {
  if (a === b || c === b) return c;
  if (c === a) return b;
  throw conflict(what);
}

function undoSlide(id: string, b: B.SlideSeg, a: B.SlideSeg, c: B.SlideSeg, eol: string): B.SlideSeg {
  const reverted = { ...c, body: b.body, syntax: b.syntax };
  if (c.body === a.body) return reverted;
  const [cb, ca, cc] = [core(b, eol), core(a, eol), core(c, eol)];
  let out = inverse(cb, ca, cc, `slide ${id}`) === cc ? c : reverted;
  for (const k of [...META, "notes"] as const) {
    const what = `the ${k} of slide ${id}`;
    const vc = value(c, k);
    out = carry(out, inverse(value(b, k), value(a, k), vc, what) === vc ? c : b, k, eol, what);
  }
  return out;
}

// --- Chapters ---------------------------------------------------------------

const opens = (s: B.SlideSeg) => value(s, "chapterId") ?? value(s, "chapter");

/** The chapter each slide is in, as `chaptersOf` sees it; a chapter title that is not a string counts too. */
function chapters(deck: B.Deck): Map<B.SlideSeg, string> {
  let cur: string = B.FRONT.chapterId;
  return new Map(B.slideSegs(deck).map((s) => [s, (cur = opens(s) ?? cur)]));
}

function repeatedOpeners(deck: B.Deck): number {
  const keys = B.slideSegs(deck).map(opens).filter((k) => k !== undefined);
  return keys.length - new Set(keys).size;
}

/** Membership is positional, so a slide put back can pull its neighbours into another chapter: refuse that. */
function checkChapters(before: B.Deck, after: B.Deck, cur: B.Deck, out: B.Deck): void {
  const [b, a, c] = [before, after, cur].map((d) => {
    const of = chapters(d);
    return { of, slide: new Map([...of].map(([s, ch]) => [idOf(s), ch])) };
  });
  for (const [s, got] of chapters(out)) {
    const id = idOf(s);
    const what = `the chapter of slide ${id ?? "without an id"}`;
    const want = !id ? c.of.get(s)
      : !c.slide.has(id) ? b.slide.get(id)
      : !a.slide.has(id) ? c.slide.get(id)
      : inverse(b.slide.get(id), a.slide.get(id), c.slide.get(id), what);
    if (got !== want) throw conflict(what);
  }
  if (repeatedOpeners(out) > repeatedOpeners(cur)) throw conflict("a chapter's first slide");
}

// --- The deck ---------------------------------------------------------------

/**
 * The current deck with the change `before -> after` taken back, keeping every other change made since.
 * Throws a `conflict` when that is not possible without losing, moving or guessing at later work.
 * Header and text between slides always come from `cur` (an import added by the change stays).
 */
export function undoChange(before: B.Deck, after: B.Deck, cur: B.Deck): B.Deck {
  const eol = cur.eol;
  const [old, done, now] = [before, after, cur].map((d) => closed(d, eol));
  const [b, a, c] = [byId(old), byId(done), byId(now)];
  if (B.serializeDeck(cur) === B.serializeDeck(after)) { // nothing since: the exact bytes
    const had = new Set(B.splitLines(B.serializeDeck(before)).map((l) => l.trim()));
    return B.mergeImports(before, B.importLines(cur).filter((l) => !had.has(l)));
  }
  if (anonymous(old) !== anonymous(done)) throw refuse("the change touched a slide without an id");
  let segs = [...now.segments];

  for (const [id, sa] of a) { // content, and slides the change added
    const sb = b.get(id);
    const sc = c.get(id);
    if (sb && sb.body === sa.body) continue;
    if (!sc) throw conflict(`slide ${id} (deleted)`);
    const i = segs.indexOf(sc);
    if (sb) { segs[i] = undoSlide(id, sb, sa, sc, eol); continue; }
    if (sc.body !== sa.body || sc.leading !== sa.leading) throw conflict(`slide ${id}`);
    // The first slide of an empty deck took the header's last comments as its own.
    if (b.size === 0 && sc.leading.trim()) throw refuse(`the comment above slide ${id} would be lost`);
    segs.splice(i, 1);
  }

  const common = (m: Map<string, B.SlideSeg>, inCur = true) => [...m.keys()].filter((id) => a.has(id) && b.has(id) && (!inCur || c.has(id)));
  const order = common(b);
  if (order.join() !== common(a).join()) { // the change moved slides
    if (common(c).join() !== common(a).join()) throw conflict("the slide order");
    const want = new Map(segs.map((s) => [idOf(s), s]));
    const queue = [...order];
    segs = segs.map((s) => (order.includes(idOf(s) ?? "") ? want.get(queue.shift()!)! : s));
  } else if (common(b, false).join() !== common(a, false).join()) throw conflict("a moved slide (deleted)");

  const ids = [...b.keys()];
  ids.forEach((id, k) => { // slides the change deleted, each back behind its old predecessor
    if (a.has(id)) return;
    if (c.has(id)) throw conflict(`slide ${id}`);
    let at = 0; // the header segment
    for (let j = k - 1; j >= 0 && !at; j--) at = Math.max(0, segs.findIndex((s) => idOf(s) === ids[j]));
    segs.splice(at + 1, 0, b.get(id)!);
  });

  checkChapters(old, done, now, { ...cur, segments: segs });
  if (!B.serializeDeck(cur).endsWith("\n")) { // the file still ends the way it did
    const last = segs[segs.length - 1];
    const open = (t: string) => t.replace(/\r?\n$/, "");
    segs[segs.length - 1] = last.kind === "slide" ? { ...last, body: open(last.body) } : { ...last, text: open(last.text) };
  }
  return { ...cur, segments: segs };
}
