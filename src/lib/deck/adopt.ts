import * as B from "./blocks";
import { SLIDE_ID, type DeckRef } from "./paths";
import { withDeckLock } from "./record";
import { hasEmDash, readDeck, SpliceError, writeDeck } from "./splice";

export interface Proposal { id: string; index: number; title: string; sources: ("comment" | "cover")[] }
export interface AdoptPlan { chapters: { id: string; title: string }[]; style?: string }

/** `{/* ──── Title ──── *\/}`: box-drawing, hyphen or equals rules around a title, as the site's decks write them. */
const SECTION_COMMENT = /\{\/\*\s*[\u2500-\u257F=-]*\s*(.*?)\s*[\u2500-\u257F=-]*\s*\*\/\}/g;
const COVER_TITLE = /<SectionCover\b[^>]*?\btitle="([^"]+)"/;
const STYLE = /^(new|[a-z0-9-]+)$/;

/** Chapter openers suggested by the deck's own structure: the last section comment above a slide, and SectionCover slides. Needs ids. */
export function proposeChapters(deck: B.Deck): { slides: number; existing: { id: string; title: string }[]; proposals: Proposal[] } {
  const slides = B.slideSegs(deck);
  const existing: { id: string; title: string }[] = [];
  const proposals: Proposal[] = [];
  slides.forEach((seg, index) => {
    const id = B.getField(seg, "id") ?? "";
    if (B.opensChapter(seg)) existing.push({ id, title: B.getField(seg, "chapter") ?? B.getField(seg, "chapterId") ?? "" });
    const comment = [...seg.leading.matchAll(SECTION_COMMENT)].map((m) => m[1]).filter(Boolean).at(-1);
    const cover = seg.syntax === "jsx" ? COVER_TITLE.exec(seg.body)?.[1] : undefined;
    const sources: Proposal["sources"] = [];
    if (comment) sources.push("comment");
    if (cover) sources.push("cover");
    if (sources.length) proposals.push({ id, index, title: cover ?? comment!, sources });
  });
  return { slides: slides.length, existing, proposals };
}

function checkTitle(title: string): string {
  const t = title.trim();
  if (!t || /[\r\n]/.test(t)) throw new SpliceError("bad-input", `bad chapter title: '${title}'`);
  if (hasEmDash(t)) throw new SpliceError("em-dash", "no em dashes in chapter titles; use a comma, colon or parentheses");
  return t;
}

/** The deck with the plan's chapters opened and its Style set. Pure. Every slide must already have an id (stamp first). */
export function adoptedDeck(deck: B.Deck, plan: AdoptPlan): B.Deck {
  if (B.slideSegs(deck).some((s) => !B.getField(s, "id"))) throw new SpliceError("bad-input", "a slide has no id; run 'deck stamp <key>' first");
  if (plan.style !== undefined && !STYLE.test(plan.style)) throw new SpliceError("bad-input", `bad Style: '${plan.style}'`);
  let d = deck;
  for (const c of plan.chapters) {
    if (!SLIDE_ID.test(c.id)) throw new SpliceError("bad-input", `bad slide id: '${c.id}'`);
    const title = checkTitle(c.title);
    const i = B.slideIndex(d, c.id);
    if (i < 0) throw new SpliceError("not-found", `no slide ${c.id}`);
    let seg = d.segments[i] as B.SlideSeg;
    const chapterId = B.getField(seg, "chapterId") ?? B.newChapterId(d);
    seg = B.setField(seg, "chapter", title, d.eol);
    seg = B.setField(seg, "chapterId", chapterId, d.eol);
    d = B.replaceSlideAt(d, i, seg);
  }
  if (plan.style !== undefined) d = B.setStyle(d, plan.style);
  return d;
}

/** The deck as text without the fields adopt may change: what production renders depends on nothing else adopt touches. */
export function stripAdoption(deck: B.Deck): string {
  const segments = deck.segments.map((s) => {
    if (s.kind === "header") return { ...s, text: s.text.replace(/^Style:.*(\r?\n)?/m, "") };
    if (s.kind !== "slide") return s;
    let seg = s;
    for (const f of ["id", "chapter", "chapterId"] as const) seg = B.setField(seg, f, undefined, deck.eol);
    return seg;
  });
  return B.serializeDeck({ ...deck, segments });
}

/** Applies the plan under the deck lock; refuses if anything besides the four adopt fields would change. */
export async function adoptDeck(ref: DeckRef, plan: AdoptPlan): Promise<{ chapters: number; style: string | undefined }> {
  return withDeckLock(ref, async () => {
    const read = readDeck(ref);
    const out = adoptedDeck(read, plan);
    if (stripAdoption(out) !== stripAdoption(read)) throw new SpliceError("conflict", "adopt would change more than id, chapter, chapterId and Style; nothing written");
    if (B.serializeDeck(out) !== B.serializeDeck(read)) await writeDeck(ref, read, out);
    return { chapters: plan.chapters.length, style: B.styleOf(out) };
  });
}
