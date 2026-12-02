import * as B from "./blocks";
import { DeckError } from "./errors";

const META = ["prompt", "chapter", "chapterId"] as const;
type Key = B.Field | "notes";

const refuse = (why: string) => new DeckError("conflict", `${why}; this can no longer be undone cleanly`);
const conflict = (what: string) => refuse(`${what} changed since`);

const idOf = (s: B.Segment) => (s.kind === "slide" ? B.getField(s, "id") : undefined);

/**
 * The deck with its text as one segment per line (the frontmatter stays whole), so that a slide can go between any two:
 * the parser joins the texts around a deleted slide. Every segment ends its line, so none can join the next.
 */
function inLines(deck: B.Deck, eol: string): B.Deck {
  const close = (t: string) => (t === "" || t.endsWith("\n") ? t : t + eol);
  const segments = deck.segments.flatMap((s): B.Segment[] => {
    if (s.kind === "slide") return [{ ...s, body: close(s.body) }];
    const front = (s.kind === "header" && s.text.match(/^---\r?\n(?:[^]*?\n)?---(?:\r?\n|$)/)?.[0]) || "";
    const lines = B.splitLines(close(s.text.slice(front.length))).map((text) => ({ kind: "other" as const, text }));
    return s.kind === "header" ? [{ kind: "header", text: close(front) }, ...lines] : lines;
  });
  return { ...deck, segments };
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

const opens = (s: B.SlideSeg) => (B.opensChapter(s) ? value(s, "chapterId") ?? value(s, "chapter") : undefined);

/** The chapter each slide is in, as `chaptersOf` sees it; a chapter title that is not a string counts too. */
function chapters(deck: B.Deck): Map<B.SlideSeg, string> {
  let cur: string = B.FRONT.chapterId;
  return new Map(B.slideSegs(deck).map((s) => [s, (cur = opens(s) ?? cur)]));
}

/** The slides that open a chapter an earlier slide opens already. */
function repeatedOpeners(deck: B.Deck): B.SlideSeg[] {
  const keys = B.slideSegs(deck).map(opens);
  return B.slideSegs(deck).filter((_, i) => keys[i] !== undefined && keys.indexOf(keys[i]) < i);
}

/** Finds the same slide in another deck: by id, or by identity when it has none. */
const keyOf = (s: B.SlideSeg) => idOf(s) ?? s;
const keyed = <T>(m: Map<B.SlideSeg, T>) => new Map([...m].map(([s, v]) => [keyOf(s), v]));

/** Membership is positional, so a slide put back can pull its neighbours into another chapter: refuse that. */
function checkChapters(before: B.Deck, after: B.Deck, cur: B.Deck, out: B.Deck): void {
  const [b, a, c] = [before, after, cur].map((d) => keyed(chapters(d)));
  const moves = (s: B.SlideSeg) => refuse(`undoing this would move slide ${idOf(s) ?? "without an id"} to another chapter`);
  for (const [s, got] of chapters(out)) {
    const k = keyOf(s);
    const [cb, ca, cc] = [b.get(k), a.get(k), c.get(k)];
    let want = cc; // added since, or not touched by the change
    if (!c.has(k)) want = cb; // restored
    else if (b.has(k) && a.has(k) && ca !== cb) want = cc === ca || cc === cb ? cb : undefined;
    if (got !== want) throw moves(s);
  }
  const repeated = repeatedOpeners(out);
  if (repeated.length > repeatedOpeners(cur).length) throw moves(repeated[repeated.length - 1]);
}

// --- Text between slides ----------------------------------------------------

const isImport = (s: B.Segment) => s.kind === "other" && B.IMPORT_LINE.test(s.text.trim());

/** The text of a line that counts for where a slide is: an act marker, a style block; not blank lines and imports. */
const textOf = (s: B.Segment) => (s.kind === "other" && !isImport(s) ? s.text.trim() : "");

/** A slide's place among the text: `line` lines come before it, those from `from` on since the last slide in other text. */
interface Place { from: number; line: number }
interface Text { lines: string[]; places: Map<string | B.SlideSeg, Place> }

function textAround(deck: B.Deck): Text {
  const lines: string[] = [];
  const places: Text["places"] = new Map();
  let last: Place = { from: 0, line: 0 };
  for (const s of deck.segments) {
    if (s.kind === "slide") {
      if (last.line !== lines.length) last = { from: last.line, line: lines.length };
      places.set(keyOf(s), last);
    } else if (textOf(s)) lines.push(textOf(s));
  }
  return { lines, places };
}

/** How many lines of `cur` come before a place of `old`: behind the same text, if that occurs exactly once. */
function locate(old: Text, at: Place, cur: Text): number | undefined {
  if (old.lines.join("\n") === cur.lines.join("\n")) return at.line;
  if (at.line === 0) return [...cur.places.values()][0]?.line === 0 ? 0 : undefined; // no text before it, then or now
  const text = old.lines.slice(at.from, at.line);
  const hits = cur.lines.flatMap((_, i) => (text.every((l, k) => cur.lines[i + k] === l) ? [i + text.length] : []));
  return hits.length === 1 ? hits[0] : undefined;
}

/** Slides belong to the act marker before them: each must be where it was, or where the change took it from. */
function checkText(old: Text, done: Text, now: Text, out: Text): void {
  for (const [k, { line }] of out.places) {
    const [b, a, c] = [old, done, now].map((t) => t.places.get(k));
    let want = c?.line; // added since, or not touched by the change
    if (b && (!c || (a && a.line !== b.line))) {
      want = locate(old, b, now);
      if (c && a && c.line !== want && c.line !== locate(done, a, now)) want = undefined;
    }
    if (line !== want) throw refuse(`undoing this would move slide ${typeof k === "string" ? k : "without an id"} across the text between slides`);
  }
}

/** `segs` with the slide behind `line` lines of text, there behind the nearest of its old predecessors. */
function put(segs: B.Segment[], slide: B.SlideSeg, line: number, predecessors: string[]): B.Segment[] {
  let [seen, at, nearest] = [0, 0, -1];
  for (const [i, s] of segs.entries()) {
    if (textOf(s)) {
      if (seen === line) break;
      seen++;
      at = i;
    } else if (seen === line && s.kind === "slide") {
      const p = predecessors.indexOf(idOf(s) ?? "");
      if (p > nearest) [nearest, at] = [p, i];
    } else if (isImport(s) && nearest < 0) at = i;
  }
  return [...segs.slice(0, at + 1), slide, ...segs.slice(at + 1)];
}

/** The slides that, each taken alone, account for the new order: one, or both of two swapped neighbours. */
function movedSlides(before: B.Deck, after: B.Deck): string[] {
  const [b, a] = [textAround(before).places, textAround(after).places];
  const shared = [...b.keys()].filter((k) => typeof k === "string" && a.has(k)) as string[];
  // Reading an id parses the slide's YAML, so each deck is listed once and only the lists are compared per candidate.
  const list = (d: B.Deck) => d.segments
    .map((s) => (s.kind === "slide" ? idOf(s) ?? "" : textOf(s) && `|${textOf(s)}`))
    .filter((k) => k.startsWith("|") || shared.includes(k));
  const [was, is] = [list(before), list(after)];
  const same = (without?: string) => was.filter((k) => k !== without).join("\n") === is.filter((k) => k !== without).join("\n");
  if (same()) return [];
  const moved = shared.filter((id) => same(id));
  if (!moved.length) throw refuse("the change moved several slides");
  return moved;
}

// --- The deck ---------------------------------------------------------------

const withEol = (deck: B.Deck, eol: string): B.Deck => ({ ...B.parseDeck(B.serializeDeck(deck).replace(/\r?\n/g, eol)), eol });

/**
 * The current deck with the change `before -> after` taken back, keeping every other change made since.
 * Throws a `conflict` when that is not possible without losing, moving or guessing at later work.
 * Header and text between slides come from `cur`. With nothing changed since, the result is `before` itself;
 * either way an import added by the change stays.
 */
export function undoChange(before: B.Deck, after: B.Deck, cur: B.Deck): B.Deck {
  const eol = cur.eol;
  // The whole file was converted since: compare and restore with its line ends. One that only mixes them stays as it is.
  if (after.eol !== eol && (eol === "\n" || !/(^|[^\r])\n/.test(B.serializeDeck(cur)))) {
    return undoChange(withEol(before, eol), withEol(after, eol), cur);
  }
  const [old, done, now] = [before, after, cur].map((d) => inLines(d, eol));
  const [b, a, c] = [byId(old), byId(done), byId(now)];
  if (B.serializeDeck(cur) === B.serializeDeck(after)) { // nothing since: the exact bytes
    // Other text can have become part of cur's header, so only lines that are new to the file count as added imports.
    const had = new Set(B.splitLines(B.serializeDeck(before)).map((l) => l.trim()));
    return B.mergeImports(before, B.importLines(cur).filter((l) => !had.has(l)));
  }
  if (anonymous(old) !== anonymous(done)) throw refuse("the change touched a slide without an id");
  const [oldText, doneText, nowText] = [old, done, now].map(textAround);
  if (oldText.lines.join("\n") !== doneText.lines.join("\n")) throw refuse("the change touched text outside the slides");
  let segs = [...now.segments];

  for (const [id, sa] of a) { // content, and slides the change added
    const sb = b.get(id);
    const sc = c.get(id);
    if (sb && sb.body === sa.body) continue;
    if (!sc) throw conflict(`slide ${id} (deleted)`);
    const i = segs.indexOf(sc);
    if (sb) { segs[i] = undoSlide(id, sb, sa, sc, eol); continue; }
    if (sc.body !== sa.body || sc.leading !== sa.leading) throw conflict(`slide ${id}`);
    segs.splice(i, 1);
  }

  const ids = [...b.keys()];
  const putBack = (id: string, slide: B.SlideSeg, rest: B.Segment[]) => {
    const line = locate(oldText, oldText.places.get(id)!, nowText);
    if (line === undefined) throw conflict(`the text before slide ${id}`);
    return put(rest, slide, line, ids.slice(0, ids.indexOf(id)));
  };

  const moved = movedSlides(old, done);
  if (moved.length) {
    const order = (m: Map<string, B.SlideSeg>) => [...m.keys()].filter((id) => a.has(id) && b.has(id) && c.has(id)).join();
    if (order(c) !== order(a) || moved.some((id) => !c.has(id))) throw conflict("the slide order");
    const results = moved.map((id) => {
      const slide = segs.find((s) => idOf(s) === id) as B.SlideSeg;
      return putBack(id, slide, segs.filter((s) => s !== slide));
    });
    const text = (segments: B.Segment[]) => B.serializeDeck({ ...cur, segments });
    if (results.some((r) => text(r) !== text(results[0]))) throw refuse("it is unclear which of the swapped slides to move back");
    segs = results[0];
  }

  for (const id of ids) { // slides the change deleted
    if (a.has(id)) continue;
    if (c.has(id)) throw conflict(`slide ${id}`);
    segs = putBack(id, b.get(id)!, segs);
  }

  const out = { ...cur, segments: segs };
  checkChapters(old, done, now, out);
  checkText(oldText, doneText, nowText, textAround(out));
  const text = B.serializeDeck(out);
  // The file still ends the way it did; parsing joins the text lines again.
  return { ...B.parseDeck(B.serializeDeck(cur).endsWith("\n") ? text : text.replace(/\r?\n$/, "")), eol };
}
