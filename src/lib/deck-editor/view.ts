import type { DeckState } from "../deck/actions";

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
export const chapterMessages = (s: DeckState, chapterId: string): Msg[] => s.messages.filter((m) => m.chapterId === chapterId);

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

/** A textarea always gives LF; a deck can hold CRLF. */
export const lf = (text: string): string => text.split(String.fromCharCode(13, 10)).join(String.fromCharCode(10));
