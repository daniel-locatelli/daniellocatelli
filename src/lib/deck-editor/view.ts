import type { DeckState } from "../deck/actions";
import type { Draft } from "./store";

export type Chapter = DeckState["chapters"][number];
export type Slide = Chapter["slides"][number];
export type Msg = DeckState["messages"][number];
export interface Target { chapterId: string; beforeId: string | undefined }
export type Item = { kind: "head" | "add"; chapterId: string } | { kind: "slide"; id: string; chapterId: string };

export const FRONT = "c-front";

/** `/pt/teaching/x/deck/` is `teaching/pt/x`; the default locale (en) has no prefix. Null on any other page. */
export function deckKey(pathname: string): string | null {
  const m = pathname.match(/^\/(?:([a-z]{2})\/)?teaching\/(_?[a-z0-9-]+)\/deck\/?$/);
  return m ? `teaching/${m[1] ?? "en"}/${m[2]}` : null;
}

/** The server leaves an empty Front out, though it is a valid target. */
export function chaptersOf(s: DeckState): Chapter[] {
  return s.chapters.some((c) => c.chapterId === FRONT) ? s.chapters : [{ chapterId: FRONT, title: "Front", live: false, slides: [] }, ...s.chapters];
}

export const needsIds = (s: DeckState): boolean => s.chapters.some((c) => !c.chapterId || c.slides.some((x) => !x.id));

export function layout(s: DeckState): Item[] {
  return chaptersOf(s).flatMap((c): Item[] => [
    { kind: "head", chapterId: c.chapterId },
    ...c.slides.map((x): Item => ({ kind: "slide", id: x.id!, chapterId: c.chapterId })),
    { kind: "add", chapterId: c.chapterId },
  ]);
}

export function find(s: DeckState, id: string): { chapter: Chapter; slide: Slide; ids: string[] } | undefined {
  const ids = s.chapters.flatMap((c) => c.slides.map((x) => x.id!));
  for (const chapter of s.chapters) {
    const slide = chapter.slides.find((x) => x.id === id);
    if (slide) return { chapter, slide, ids };
  }
  return undefined;
}

export const thread = (s: DeckState, id: string): Msg[] => s.messages.filter((m) => m.id === id);
/** Everything in the chapter, the messages about its slides too. */
export const chapterMessages = (s: DeckState, chapterId: string): Msg[] => s.messages.filter((m) => m.chapterId === chapterId);
/** Only the messages about the chapter as a whole. */
export const chapterThread = (s: DeckState, chapterId: string): Msg[] => chapterMessages(s, chapterId).filter((m) => m.kind === "chapter");
export const deckMessages = (s: DeckState): Msg[] => s.messages.filter((m) => m.kind === "deck");

/** `Style: new`: until the style is approved only the chapter sent first may send. */
export const pilotBlocked = (s: DeckState, chapterId: string): boolean =>
  s.style === "new" && !s.styleApproved && s.chapters.some((c) => c.live) && !s.chapters.some((c) => c.live && c.chapterId === chapterId);

export function dropOnSlide(s: DeckState, id: string, behind: boolean): Target {
  const { chapter } = find(s, id)!;
  const k = chapter.slides.findIndex((x) => x.id === id) + (behind ? 1 : 0);
  return { chapterId: chapter.chapterId, beforeId: chapter.slides[k]?.id ?? undefined };
}

export const dropOnHead = (s: DeckState, chapterId: string): Target =>
  ({ chapterId, beforeId: s.chapters.find((c) => c.chapterId === chapterId)?.slides[0]?.id ?? undefined });

export const idsOf = (s: DeckState, chapterId: string): string[] =>
  s.chapters.filter((c) => c.chapterId === chapterId).flatMap((c) => c.slides.map((x) => x.id!));

/** The slide of an insert whose answer was lost: the only new one in its chapter. */
export function inserted(s: DeckState, insert: { chapterId: string; known: string[] }): string | undefined {
  const added = idsOf(s, insert.chapterId).filter((id) => !insert.known.includes(id));
  return added.length === 1 ? added[0] : undefined;
}

export const statusText = (m: Msg): string => (m.reverted ? "reverted" : m.status);

/**
 * The texts that went out and are not being saved now. `arrived`: the deck or the thread has them. `unsaved`: it does not;
 * `slide` is the slide's number, none for a field of the overview. A slide or chapter that is gone has neither: nothing can save its text.
 */
export function sentDrafts(s: DeckState, drafts: Record<string, Draft>, saving: (field: string) => boolean): { arrived: string[]; unsaved: { field: string; slide: number | undefined }[] } {
  const out: ReturnType<typeof sentDrafts> = { arrived: [], unsaved: [] };
  for (const [field, d] of Object.entries(drafts)) {
    if (!d.sent || saving(field)) continue;
    const at = arrival(s, field, d);
    if (at?.there) out.arrived.push(field); else if (at) out.unsaved.push({ field, slide: at.slide });
  }
  return out;
}
function arrival(s: DeckState, field: string, d: Draft): { there: boolean; slide?: number } | undefined {
  const [, kind, id] = field.match(/^(notes|input|title|chapter|deck):(.*)$/) ?? [];
  const isNew = (messages: Msg[]) => messages.some((m) => m.text === d.text && !d.known?.includes(m.msgId));
  if (kind === "deck") return { there: isNew(deckMessages(s)) };
  if (kind === "title" || kind === "chapter") {
    const chapter = s.chapters.find((c) => c.chapterId === id);
    return chapter && { there: kind === "title" ? chapter.title === d.text.trim() : isNew(chapterThread(s, id)) };
  }
  const slide = id && find(s, id)?.slide;
  if (!slide) return undefined;
  // `known` marks a message. A prompt of only white space is saved as none.
  const there = kind === "notes" ? lf(slide.notes ?? "") === d.text
    : isNew(thread(s, id)) || (!d.known && lf(slide.prompt ?? "") === (d.text.trim() ? d.text : ""));
  return { there, slide: slide.index + 1 };
}

/** A textarea always gives LF; a deck can hold CRLF. */
export const lf = (text: string): string => text.replace(/\r\n/g, "\n");
