import * as B from "./blocks";
import { DeckError } from "./errors";

const META = ["prompt", "chapter", "chapterId"] as const;

const conflict = (what: string) => new DeckError("conflict", `${what} changed since; this can no longer be undone cleanly`);

function byId(deck: B.Deck): Map<string, B.SlideSeg> {
  const m = new Map<string, B.SlideSeg>();
  for (const s of B.slideSegs(deck)) {
    const id = B.getField(s, "id");
    if (id) m.set(id, s);
  }
  return m;
}

/** The slide without its notes, prompt and chapter fields: what a worker builds. */
const core = (s: B.SlideSeg, eol: string): string =>
  B.setNotes(META.reduce((t, f) => B.setField(t, f, undefined, eol), s), undefined, eol).body;

/** Inverts after -> before for one value, on `cur`. */
function inverse(b: string | undefined, a: string | undefined, c: string | undefined, what: string): string | undefined {
  if (a === b || c === b) return c;
  if (c === a) return b;
  throw conflict(what);
}

function undoSlide(id: string, b: B.SlideSeg, a: B.SlideSeg, c: B.SlideSeg, eol: string): B.SlideSeg {
  if (a.body === b.body) return c;
  if (c.body === a.body) return { ...c, body: b.body, syntax: b.syntax };
  const [cb, ca, cc] = [core(b, eol), core(a, eol), core(c, eol)];
  let base = c;
  if (cb !== ca && cc !== cb) {
    if (cc !== ca) throw conflict(`slide ${id}`);
    base = { ...c, body: b.body, syntax: b.syntax };
  }
  let out = base;
  for (const f of META) {
    out = B.setField(out, f, inverse(B.getField(b, f), B.getField(a, f), B.getField(c, f), `the ${f} of slide ${id}`), eol);
  }
  return B.setNotes(out, inverse(B.getNotes(b), B.getNotes(a), B.getNotes(c), `the notes of slide ${id}`), eol);
}

/**
 * The current deck with the change `before -> after` taken back, keeping every other change made since.
 * Header and text between slides always come from `cur` (an import added by the change stays).
 */
export function undoChange(before: B.Deck, after: B.Deck, cur: B.Deck): B.Deck {
  const [b, a, c] = [byId(before), byId(after), byId(cur)];
  const eol = cur.eol;
  const idOf = (s: B.Segment) => (s.kind === "slide" ? B.getField(s, "id") : undefined);
  let segs = [...cur.segments];

  for (const [id, sa] of a) { // content, and slides the change added
    const sb = b.get(id);
    const sc = c.get(id);
    if (sb && sb.body === sa.body) continue;
    if (!sc) throw conflict(`slide ${id} (deleted)`);
    if (!sb && sc.body !== sa.body) throw conflict(`slide ${id}`);
    const i = segs.findIndex((s) => idOf(s) === id);
    if (sb) segs[i] = undoSlide(id, sb, sa, sc, eol);
    else segs.splice(i, 1);
  }

  const common = (m: Map<string, B.SlideSeg>) => [...m.keys()].filter((id) => a.has(id) && b.has(id) && c.has(id));
  const order = common(b);
  if (order.join() !== common(a).join()) { // the change moved slides
    if (common(c).join() !== common(a).join()) throw conflict("the slide order");
    const want = new Map(segs.flatMap((s) => { const id = idOf(s); return id ? [[id, s] as const] : []; }));
    const queue = [...order];
    segs = segs.map((s) => (order.includes(idOf(s) ?? "") ? want.get(queue.shift()!)! : s));
  }

  const ids = [...b.keys()];
  ids.forEach((id, k) => { // slides the change deleted, each back behind its old predecessor
    if (a.has(id)) return;
    if (c.has(id)) throw conflict(`slide ${id}`);
    let at = 0; // the header segment
    for (let j = k - 1; j >= 0; j--) {
      const i = segs.findIndex((s) => idOf(s) === ids[j]);
      if (i >= 0) { at = i; break; }
    }
    segs.splice(at + 1, 0, b.get(id)!);
  });
  return { ...cur, segments: segs };
}
