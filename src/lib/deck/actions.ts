import { randomBytes } from "node:crypto";
import * as B from "./blocks";
import { appendLog, project, readLog, type BrowserEntry, type Message } from "./log";
import { withLock } from "./lock";
import type { DeckRef } from "./paths";
import { readDeck, writeDeck } from "./splice";

export const MAX_TEXT = 65_536;

export function newMsgId(): string {
  return `m-${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
}

function checkText(text: string): void {
  if (text.length > MAX_TEXT) throw new Error(`text too long (${text.length} > ${MAX_TEXT} characters)`);
}

async function stampIds(ref: DeckRef): Promise<B.Deck> {
  const { deck, changed } = B.ensureIds(readDeck(ref));
  if (changed) await writeDeck(ref, deck);
  return deck;
}

/** Order: stamp ids (write), append the log line, remove the sent prompts (write). A crash between the last two is fixed by repair(). */
export async function sendChapter(ref: DeckRef, chapterId: string): Promise<BrowserEntry> {
  return withLock(ref.work, async () => {
    let deck = await stampIds(ref);
    const ch = B.chaptersOf(deck).find((c) => c.chapterId === chapterId);
    if (!ch) throw new Error(`no chapter ${chapterId} in ${ref.key}`);
    const msgs = ch.segIndexes
      .map((i) => deck.segments[i] as B.SlideSeg)
      .filter((s) => B.getField(s, "prompt"))
      .map((s) => ({ id: B.getField(s, "id")!, msgId: newMsgId(), prompt: B.getField(s, "prompt")! }));
    if (!msgs.length) throw new Error(`chapter ${chapterId} has no draft prompts`);
    const entry: BrowserEntry = { type: "chapter-send", chapterId, chapter: ch.title, msgs };
    appendLog(ref, entry);
    for (const m of msgs) {
      const i = B.slideIndex(deck, m.id);
      if (i < 0) throw new Error(`slide ${m.id} vanished while sending ${chapterId}`);
      deck = B.replaceSlideAt(deck, i, B.setField(deck.segments[i] as B.SlideSeg, "prompt", undefined, deck.eol));
    }
    await writeDeck(ref, deck);
    return entry;
  });
}

export type MessageInput =
  | { kind: "slide"; id: string; text: string }
  | { kind: "chapter"; chapterId: string; text: string }
  | { kind: "deck"; text: string };

export async function postMessage(ref: DeckRef, input: MessageInput): Promise<string> {
  checkText(input.text);
  const msgId = newMsgId();
  if (input.kind === "slide") {
    const deck = readDeck(ref);
    const i = B.slideIndex(deck, input.id);
    if (i < 0) throw new Error(`slide ${input.id} is not in the deck`);
    const ch = B.chaptersOf(deck).find((c) => c.segIndexes.includes(i));
    if (!ch) throw new Error(`slide ${input.id} is not in a chapter`);
    appendLog(ref, { type: "slide-message", chapterId: ch.chapterId, id: input.id, msgId, text: input.text });
  } else if (input.kind === "chapter") {
    appendLog(ref, { type: "chapter-message", chapterId: input.chapterId, msgId, text: input.text });
  } else {
    appendLog(ref, { type: "deck-message", msgId, text: input.text });
  }
  return msgId;
}

export async function saveNotes(ref: DeckRef, id: string, text: string | undefined): Promise<void> {
  if (text !== undefined) checkText(text);
  await withLock(ref.work, async () => {
    const deck = readDeck(ref);
    const i = B.slideIndex(deck, id);
    if (i < 0) throw new Error(`slide ${id} is not in the deck`);
    await writeDeck(ref, B.replaceSlideAt(deck, i, B.setNotes(deck.segments[i] as B.SlideSeg, text || undefined, deck.eol)));
  });
}

export async function cancelMessage(ref: DeckRef, msgId: string): Promise<void> {
  const m = project(readLog(ref).entries.map((e) => e.entry)).messages.get(msgId);
  if (!m || m.status !== "queued") throw new Error(`message ${msgId} is not queued`);
  appendLog(ref, { type: "cancel", msgId });
}

/** Removes prompts that a logged chapter-send already carries (crash between log append and deck patch). */
export async function repair(ref: DeckRef): Promise<number> {
  return withLock(ref.work, async () => {
    let deck = readDeck(ref);
    let removed = 0;
    for (const { entry } of readLog(ref).entries) {
      if (entry.type !== "chapter-send") continue;
      for (const m of entry.msgs) {
        const i = B.slideIndex(deck, m.id);
        if (i < 0) continue;
        const seg = deck.segments[i] as B.SlideSeg;
        if (B.getField(seg, "prompt") === m.prompt) {
          deck = B.replaceSlideAt(deck, i, B.setField(seg, "prompt", undefined, deck.eol));
          removed++;
        }
      }
    }
    if (removed) await writeDeck(ref, deck);
    return removed;
  });
}

export interface DeckState {
  chapters: { chapterId: string; title: string; live: boolean; slides: { id: string | null; draft: boolean }[] }[];
  messages: Message[];
  chapterReplies: Record<string, string[]>;
  styleApproved: boolean;
}

export function deckState(ref: DeckRef): DeckState {
  const deck = readDeck(ref);
  const p = project(readLog(ref).entries.map((e) => e.entry));
  return {
    chapters: B.chaptersOf(deck).map((c) => ({
      chapterId: c.chapterId,
      title: c.title,
      live: p.liveChapters.has(c.chapterId),
      slides: c.segIndexes.map((i) => {
        const s = deck.segments[i] as B.SlideSeg;
        return { id: B.getField(s, "id") ?? null, draft: !!B.getField(s, "prompt") };
      }),
    })),
    messages: [...p.messages.values()],
    chapterReplies: Object.fromEntries(p.chapterReplies),
    styleApproved: p.styleApproved,
  };
}

/** Every block of a chapter, for a worker's context; with history, each slide's thread. */
export function chapterDump(ref: DeckRef, chapterId: string, withHistory: boolean): string {
  const deck = readDeck(ref);
  const ch = B.chaptersOf(deck).find((c) => c.chapterId === chapterId);
  if (!ch) throw new Error(`no chapter ${chapterId} in ${ref.key}`);
  const p = project(readLog(ref).entries.map((e) => e.entry));
  const out: string[] = [];
  ch.segIndexes.forEach((i, k) => {
    const s = deck.segments[i] as B.SlideSeg;
    const id = B.getField(s, "id") ?? "(no id)";
    out.push(`<!-- slide ${id} (${k + 1} of ${ch.segIndexes.length} in "${ch.title}") -->`, s.body.trimEnd());
    if (withHistory) {
      for (const msgId of p.threads.get(id) ?? []) {
        const m = p.messages.get(msgId)!;
        out.push(`<!-- [${m.status}] Daniel: ${m.text} -->`);
        for (const r of m.replies) out.push(`<!--   reply: ${r} -->`);
      }
    }
    out.push("");
  });
  return out.join("\n");
}
