import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import * as B from "./blocks";
import { hasChange } from "./changes";
import { checkText, lastEdit, revertable, saveNotesEdit, undoneIds } from "./edits";
import { retryLocked } from "./lock";
import { appendLog, isOpen, project, readLog, type BrowserEntry, type LogEntry, type Message } from "./log";
import type { DeckRef } from "./paths";
import { hasPending, withDeckLock } from "./record";
import { checkUnedited, compileCheck, readDeck, SpliceError, stampIds, writeDeck } from "./splice";

export { MAX_TEXT } from "./edits";

/** base36 time (8 chars) + 6 random bytes: 21 chars, inside MSG_ID's 4..32. */
export function newMsgId(): string {
  return `m-${Date.now().toString(36)}${randomBytes(6).toString("hex")}`;
}

export type MsgIdGen = () => string;

/** An id absent from `taken` (the log's ids plus this batch's); records it in `taken`. */
function freshMsgId(taken: Set<string>, gen: MsgIdGen): string {
  for (let k = 0; k < 100; k++) {
    const id = gen();
    if (!taken.has(id)) { taken.add(id); return id; }
  }
  throw new Error("could not generate a unique message id");
}

const loggedMsgIds = (ref: DeckRef): Set<string> => new Set(project(readLog(ref).entries.map((e) => e.entry)).messages.keys());

/** Writes the missing slide and chapter ids; false when none were missing. */
export async function stampDeck(ref: DeckRef): Promise<boolean> {
  return withDeckLock(ref, async () => {
    const read = readDeck(ref);
    const deck = stampIds(read);
    const changed = B.serializeDeck(deck) !== B.serializeDeck(read);
    if (changed) await writeDeck(ref, read, deck);
    return changed;
  });
}

/** Order: check everything, stamp ids (write), append the log line, remove the sent prompts (write). A crash between the last two is fixed by the next repair or send. */
export async function sendChapter(ref: DeckRef, chapterId: string, gen: MsgIdGen = newMsgId): Promise<BrowserEntry> {
  return withDeckLock(ref, async () => {
    const { deck: read } = await applyRepair(ref); // else a send that a crash interrupted would go out again
    const stamped = B.ensureIds(read);
    let { deck } = stamped;
    const ch = B.chaptersOf(deck).find((c) => c.chapterId === chapterId);
    if (!ch) throw new SpliceError("not-found", `no chapter ${chapterId} in ${ref.key}`);
    const live = project(readLog(ref).entries.map((e) => e.entry));
    if (B.styleOf(deck) === "new" && !live.styleApproved && live.liveChapters.size && !live.liveChapters.has(chapterId)) {
      throw new SpliceError("conflict", "the style pilot chapter is not approved yet; approve the style first");
    }
    const taken = loggedMsgIds(ref);
    const msgs = ch.segIndexes
      .map((i) => deck.segments[i] as B.SlideSeg)
      .filter((s) => B.getField(s, "prompt"))
      .map((s) => ({ id: B.getField(s, "id")!, msgId: freshMsgId(taken, gen), prompt: B.getField(s, "prompt")! }));
    if (!msgs.length) throw new SpliceError("bad-input", `chapter ${chapterId} has no draft prompts`);
    const entry: BrowserEntry = { type: "chapter-send", chapterId, chapter: ch.title, msgs };
    for (const m of msgs) {
      const i = B.slideIndex(deck, m.id);
      if (i < 0) throw new SpliceError("not-found", `slide ${m.id} vanished while sending ${chapterId}`);
      deck = B.replaceSlideAt(deck, i, B.setField(deck.segments[i] as B.SlideSeg, "prompt", undefined, deck.eol));
    }
    // Check the patched deck before logging: once the line is written the send is live, so the write after it must not fail.
    await compileCheck(B.serializeDeck(deck), ref.file);
    if (stamped.changed) await writeDeck(ref, read, stamped.deck);
    await retryLocked(() => checkUnedited(ref, stamped.deck));
    appendLog(ref, entry);
    await writeDeck(ref, stamped.deck, deck, { check: false });
    return entry;
  });
}

export type MessageInput =
  | { kind: "slide"; id: string; text: string }
  | { kind: "chapter"; chapterId: string; text: string }
  | { kind: "deck"; text: string };

export async function postMessage(ref: DeckRef, input: MessageInput, gen: MsgIdGen = newMsgId): Promise<string> {
  checkText(input.text);
  if (!input.text.trim()) throw new SpliceError("bad-input", "message text is empty");
  // Locked so that the slide or chapter cannot go, in an undo say, between the check and the log line.
  return withDeckLock(ref, () => logMessage(ref, input, gen));
}

function logMessage(ref: DeckRef, input: MessageInput, gen: MsgIdGen): string {
  const msgId = freshMsgId(loggedMsgIds(ref), gen);
  if (input.kind === "slide") {
    const deck = readDeck(ref);
    const i = B.slideIndex(deck, input.id);
    if (i < 0) throw new SpliceError("not-found", `slide ${input.id} is not in the deck`);
    const ch = B.chaptersOf(deck).find((c) => c.segIndexes.includes(i));
    if (!ch) throw new SpliceError("not-found", `slide ${input.id} is not in a chapter`);
    if (!ch.chapterId) throw new SpliceError("bad-input", "chapter has no id yet; 'deck stamp <deck key>' or any edit in the deck editor writes the missing ids");
    appendLog(ref, { type: "slide-message", chapterId: ch.chapterId, id: input.id, msgId, text: input.text });
  } else if (input.kind === "chapter") {
    if (!input.chapterId || !B.chaptersOf(readDeck(ref)).some((c) => c.chapterId === input.chapterId)) throw new SpliceError("not-found", `no chapter ${input.chapterId} in ${ref.key}`);
    appendLog(ref, { type: "chapter-message", chapterId: input.chapterId, msgId, text: input.text });
  } else {
    appendLog(ref, { type: "deck-message", msgId, text: input.text });
  }
  return msgId;
}

export const saveNotes = saveNotesEdit;

export async function cancelMessage(ref: DeckRef, msgId: string): Promise<void> {
  await withDeckLock(ref, () => {
    const m = project(readLog(ref).entries.map((e) => e.entry)).messages.get(msgId);
    if (!m || m.status !== "queued") throw new SpliceError("conflict", `message ${msgId} is not queued`);
    appendLog(ref, { type: "cancel", msgId });
  });
}

function planRepair(ref: DeckRef): { read: B.Deck; deck: B.Deck; removed: number } {
  const read = readDeck(ref);
  let deck = read;
  const entries = readLog(ref).entries.map((e) => e.entry);
  const undone = undoneIds(entries);
  // A prompt edited after the send was typed since, so that send no longer speaks for the slide.
  const edited = new Set<string>();
  const sends: { id: string; prompt: string }[][] = [];
  for (const e of [...entries].reverse()) {
    if (e.type === "edit" && e.id && !undone.has(e.changeId)) edited.add(e.id);
    if (e.type === "chapter-send") sends.unshift(e.msgs.filter((m) => !edited.has(m.id)));
  }
  if (!sends.some((msgs) => msgs.length)) return { read, deck, removed: 0 };
  // Removing a prompt keeps every slide at its index, and a slide's prompt is only removed by its latest send, so these stay valid.
  const where = new Map<string, number>();
  let next = 0;
  /** Index of the first slide with this id. Scans forward only as far as needed, so a broken slide behind it is never parsed. */
  const find = (id: string): number | undefined => {
    for (; !where.has(id) && next < deck.segments.length; next++) {
      const s = deck.segments[next];
      const sid = s.kind === "slide" ? B.getField(s, "id") : undefined;
      if (sid !== undefined && !where.has(sid)) where.set(sid, next);
    }
    return where.get(id);
  };
  const prompts = new Map<string, string | undefined>();
  const promptOf = (id: string) => {
    if (!prompts.has(id)) prompts.set(id, B.getField(deck.segments[find(id)!] as B.SlideSeg, "prompt"));
    return prompts.get(id);
  };
  const latest = new Map<string, number>(); // slide id -> index of the latest send naming it
  sends.forEach((msgs, k) => msgs.forEach((m) => latest.set(m.id, k)));
  let removed = 0;
  sends.forEach((msgs, k) => {
    // A crash leaves every prompt of the send in place; a retype touches one, so it needs all of them.
    const intact = msgs.every((m) => {
      return find(m.id) !== undefined && promptOf(m.id) === m.prompt;
    });
    if (!intact) return;
    for (const m of msgs) {
      if (latest.get(m.id) !== k) continue;
      const i = find(m.id)!;
      deck = B.replaceSlideAt(deck, i, B.setField(deck.segments[i] as B.SlideSeg, "prompt", undefined, deck.eol));
      removed++;
    }
  });
  return { read, deck, removed };
}

/** Lock-free check, cheap enough for every read: a write a crash interrupted, or a send whose prompts are still in the deck. */
export const needsRepair = (ref: DeckRef): boolean => hasPending(ref) || planRepair(ref).removed > 0;

/** Caller holds withDeckLock. `deck` is the deck as it is in the file now. */
async function applyRepair(ref: DeckRef): Promise<{ deck: B.Deck; removed: number }> {
  const { read, deck, removed } = planRepair(ref);
  // Removing a prompt field cannot break MDX, and one broken slide elsewhere must not block repair.
  if (removed) await writeDeck(ref, read, deck, { check: false });
  return { deck, removed };
}

/** Finishes a write a crash interrupted (withDeckLock), then removes prompts that a logged chapter-send already carries. */
export async function repair(ref: DeckRef): Promise<number> {
  return withDeckLock(ref, async () => (await applyRepair(ref)).removed);
}

/** A message whose changes (one or more) have all been taken back. */
function isReverted(entries: LogEntry[], undone: Set<string>, msgId: string): boolean {
  const own = entries.flatMap((e) => (e.type === "spliced" && e.msgId === msgId ? [e] : []));
  return own.length > 0 && own.every((e) => !!e.changeId && undone.has(e.changeId));
}

export interface SlideState { id: string | null; draft: boolean; index: number; prompt?: string; notes?: string }
export interface DeckState {
  chapters: { chapterId: string; title: string; live: boolean; slides: SlideState[] }[];
  messages: (Message & { canRevert: boolean; reverted: boolean })[];
  chapterReplies: Record<string, string[]>;
  styleApproved: boolean;
  style?: string;
  /** Label of the edit the next undo takes back; none when its change is no longer stored. */
  undo?: string;
  /** The change `undo` names. */
  undoId?: string;
  /** A watcher refreshed its heartbeat in the last 15 s. */
  listening: boolean;
}

function isListening(ref: DeckRef): boolean {
  try { return Date.now() - statSync(join(ref.work, "heartbeat")).mtimeMs < 15_000; } catch { return false; }
}

export function deckState(ref: DeckRef): DeckState {
  const deck = readDeck(ref);
  const entries = readLog(ref).entries.map((e) => e.entry);
  const p = project(entries);
  const undo = lastEdit(entries);
  const undone = undoneIds(entries);
  const canRevert = (m: Message) => {
    const ids = isOpen(m.status) ? [] : revertable(entries, m.msgId);
    return ids.length > 0 && ids.every((id) => hasChange(ref, id));
  };
  let index = 0;
  return {
    chapters: B.chaptersOf(deck).map((c) => ({
      chapterId: c.chapterId,
      title: c.title,
      live: p.liveChapters.has(c.chapterId),
      slides: c.segIndexes.map((i) => {
        const s = deck.segments[i] as B.SlideSeg;
        const prompt = B.getField(s, "prompt");
        const notes = B.getNotes(s);
        return { id: B.getField(s, "id") ?? null, draft: !!prompt, index: index++, ...(prompt && { prompt }), ...(notes && { notes }) };
      }),
    })),
    messages: [...p.messages.values()].map((m) => ({ ...m, canRevert: canRevert(m), reverted: isReverted(entries, undone, m.msgId) })),
    chapterReplies: Object.fromEntries(p.chapterReplies),
    styleApproved: p.styleApproved,
    style: B.styleOf(deck),
    undo: undo && hasChange(ref, undo.changeId) ? undo.label : undefined,
    undoId: undo && hasChange(ref, undo.changeId) ? undo.changeId : undefined,
    listening: isListening(ref),
  };
}

/** Every block of a chapter, for a worker's context; with history, each slide's thread. */
export function chapterDump(ref: DeckRef, chapterId: string, withHistory: boolean): string {
  const deck = readDeck(ref);
  const ch = B.chaptersOf(deck).find((c) => c.chapterId === chapterId);
  if (!ch) throw new SpliceError("not-found", `no chapter ${chapterId} in ${ref.key}`);
  const entries = readLog(ref).entries.map((e) => e.entry);
  const p = project(entries);
  const undone = undoneIds(entries);
  const mark = (msgId: string) => {
    if (!entries.some((e) => e.type === "spliced" && e.msgId === msgId)) return "";
    return isReverted(entries, undone, msgId) ? " [reverted]" : " [spliced]";
  };
  const out: string[] = [];
  ch.segIndexes.forEach((i, k) => {
    const s = deck.segments[i] as B.SlideSeg;
    const id = B.getField(s, "id") ?? "(no id)";
    out.push(`<!-- slide ${id} (${k + 1} of ${ch.segIndexes.length} in "${ch.title}") -->`, s.body.trimEnd());
    if (withHistory) {
      for (const msgId of p.threads.get(id) ?? []) {
        const m = p.messages.get(msgId)!;
        out.push(`<!-- [${m.status}]${mark(msgId)} Daniel: ${m.text} -->`);
        for (const r of m.replies) out.push(`<!--   reply: ${r} -->`);
      }
    }
    out.push("");
  });
  return out.join("\n");
}
