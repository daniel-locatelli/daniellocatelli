import { randomBytes } from "node:crypto";
import * as B from "./blocks";
import { loadChange } from "./changes";
import { DeckError } from "./errors";
import { isOpen, project, readLog, type LogEntry } from "./log";
import { undoChange } from "./merge";
import type { DeckRef } from "./paths";
import { withDeckLock } from "./record";
import { hasEmDash, readDeck, stampIds, writeDeck } from "./splice";

export const MAX_TEXT = 65_536;

export function checkText(text: string): void {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_TEXT) throw new DeckError("bad-input", `text too long (${bytes} > ${MAX_TEXT} bytes)`);
}

function checkVisible(text: string): void {
  checkText(text);
  if (hasEmDash(text)) throw new DeckError("em-dash", "no em dashes in slide text or notes; use a comma, colon, semicolon or parentheses");
}

function cleanTitle(title: string): string {
  const t = title.trim();
  if (!t || /[\r\n]/.test(t)) throw new DeckError("bad-input", "a title needs one line of text");
  checkVisible(t);
  return t;
}

const entriesOf = (ref: DeckRef): LogEntry[] => readLog(ref).entries.map((e) => e.entry);

const idsOf = (deck: B.Deck): string[] => B.slideSegs(deck).map((s) => B.getField(s, "id")!);

function refuseRepeats(ids: string[]): void {
  const twice = ids.find((id, k) => ids.indexOf(id) < k);
  if (twice) throw new DeckError("conflict", `the id ${twice} is in the deck twice; change one of them in the file first`);
}

/** In a new place, the lines of a slide or of the text around it can read as something else, such as another slide's fence. */
function checkReadsBack(deck: B.Deck): void {
  const bodies = (d: B.Deck) => JSON.stringify(B.slideSegs(d).map((s) => s.body));
  if (bodies(B.parseDeck(B.serializeDeck(deck))) !== bodies(deck)) {
    throw new DeckError("conflict", "the text around the slide would be read differently after this edit; make it in the file");
  }
}

/**
 * One browser action: checks and applies `fn`, and records it for undo. Missing ids are stamped in the same write but
 * belong to neither side of the change, so undo never removes an id a message may already point at.
 */
async function edit(ref: DeckRef, label: string, fn: (deck: B.Deck) => B.Deck, promptOf?: string): Promise<void> {
  await withDeckLock(ref, async () => {
    const read = readDeck(ref);
    const before = stampIds(read);
    refuseRepeats(idsOf(before));
    const next = fn(before); // throws before anything is written
    if (B.serializeDeck(next) === B.serializeDeck(before)) return;
    checkReadsBack(next);
    const changeId = `e-${Date.now().toString(36)}${randomBytes(4).toString("hex")}`;
    await writeDeck(ref, read, next, { record: { log: [{ type: "edit", changeId, label, id: promptOf }], change: { id: changeId, before } } });
  });
}

function slideAt(deck: B.Deck, id: string): number {
  const i = B.slideIndex(deck, id);
  if (i < 0) throw new DeckError("not-found", `slide ${id} is not in the deck`);
  return i;
}

function patchSlide(deck: B.Deck, id: string, fn: (s: B.SlideSeg) => B.SlideSeg): B.Deck {
  const i = slideAt(deck, id);
  return B.replaceSlideAt(deck, i, fn(deck.segments[i] as B.SlideSeg));
}

// --- Structure -------------------------------------------------------------

interface Chapter { chapterId: string; ids: string[] }

/** The chapters as lists of slide ids; Front is always present, possibly empty. */
function model(deck: B.Deck): Chapter[] {
  const out: Chapter[] = B.chaptersOf(deck).map((c) => ({
    chapterId: c.chapterId,
    ids: c.segIndexes.map((i) => B.getField(deck.segments[i] as B.SlideSeg, "id")!),
  }));
  if (out[0]?.chapterId !== B.FRONT.chapterId) out.unshift({ chapterId: B.FRONT.chapterId, ids: [] });
  refuseRepeats(out.map((c) => c.chapterId));
  return out;
}

function chapter(chapters: Chapter[], chapterId: string): Chapter {
  const c = chapters.find((x) => x.chapterId === chapterId);
  if (!c) throw new DeckError("not-found", `no chapter ${chapterId}`);
  return c;
}

/** The position directly behind the chapter's last slide; for an empty Front, between the header and the first slide. */
const endOf = (deck: B.Deck, c: Chapter): number => (c.ids.length ? slideAt(deck, c.ids.at(-1)!) : 0) + 1;

/** The deck with the slide put in at `at`. Other segments keep their bytes, except that the one before gets a missing line end. */
function place(deck: B.Deck, at: number, slide: B.SlideSeg): B.Deck {
  const { eol } = deck;
  const before = deck.segments.slice(0, at);
  const after = deck.segments.slice(at);
  const prev = before.at(-1);
  if (prev && prev.kind !== "slide" && !after.length) {
    // Blank lines and comments at the end of the file stay there: above the slide they would become part of it.
    const tail = B.trailingLead(prev.text);
    before[at - 1] = { ...prev, text: prev.text.slice(0, prev.text.length - tail.length) };
    if (tail) after.push({ kind: "other", text: tail });
  }
  const closed = (text: string) => (text === "" || text.endsWith("\n") ? text : text + eol);
  let body = closed(slide.body);
  const last = before.at(-1);
  if (last && !after.length) {
    const end = last.kind === "slide" ? last.body : last.text;
    if (closed(end) !== end) { // the file ends without a line end, and keeps doing so
      before[before.length - 1] = last.kind === "slide" ? { ...last, body: closed(end) } : { ...last, text: closed(end) };
      body = body.replace(/\r?\n$/, "");
    }
  }
  return { ...deck, segments: [...before, { ...slide, leading: slide.leading || eol, body }, ...after] };
}

/** Hands the chapter fields on where a chapter of `was` has another first slide in `now`; every other slide keeps its bytes. */
function reopen(deck: B.Deck, was: Chapter[], now: Chapter[]): B.Deck {
  const changed = now.flatMap((c) => {
    const from = was.find((x) => x.chapterId === c.chapterId)?.ids[0];
    return from && from !== c.ids[0] ? [{ opener: deck.segments[slideAt(deck, from)] as B.SlideSeg, from, to: c.ids[0] }] : [];
  });
  let out = deck;
  for (const { from } of changed) {
    out = patchSlide(out, from, (s) => B.setField(B.setField(s, "chapter", undefined, deck.eol), "chapterId", undefined, deck.eol));
  }
  for (const { opener, to } of changed) if (to) out = patchSlide(out, to, (s) => B.copyOpener(s, opener, deck.eol));
  const shape = (chapters: Chapter[]) => JSON.stringify(chapters.filter((c) => c.ids.length));
  if (shape(model(out)) !== shape(now)) throw new DeckError("conflict", "the chapter fields cannot be rewritten safely; make this edit in the file");
  return out;
}

const blank = (deck: B.Deck, id: string): B.SlideSeg =>
  ({ kind: "slide", syntax: "yaml", leading: deck.eol, body: ["---", `id: ${id}`, "title: New slide", "---", ""].join(deck.eol) });

/** `afterId` omitted: the end of the chapter. */
export async function insertSlide(ref: DeckRef, to: { chapterId: string; afterId?: string }): Promise<string> {
  let id = "";
  await edit(ref, "add slide", (deck) => {
    const c = chapter(model(deck), to.chapterId);
    if (to.afterId !== undefined && !c.ids.includes(to.afterId)) {
      throw new DeckError("not-found", `slide ${to.afterId} is not in chapter ${to.chapterId}`);
    }
    id = B.newSlideId(deck);
    return place(deck, to.afterId === undefined ? endOf(deck, c) : slideAt(deck, to.afterId) + 1, blank(deck, id));
  });
  return id;
}

export async function deleteSlide(ref: DeckRef, id: string): Promise<void> {
  await edit(ref, "delete slide", (deck) => B.deleteSlideAt(deck, slideAt(deck, id)));
}

/** `beforeId` omitted: the end of the chapter. */
export async function moveSlide(ref: DeckRef, to: { id: string; chapterId: string; beforeId?: string }): Promise<void> {
  await edit(ref, "move slide", (deck) => {
    const from = slideAt(deck, to.id);
    const was = model(deck);
    const target = chapter(was, to.chapterId);
    if (to.beforeId !== undefined && !target.ids.includes(to.beforeId)) {
      throw new DeckError("not-found", `slide ${to.beforeId} is not in chapter ${to.chapterId}`);
    }
    if (to.id === (to.beforeId ?? target.ids.at(-1))) return deck; // it is there already
    const now = was.map((c) => ({ ...c, ids: c.ids.filter((id) => id !== to.id) }));
    const c = chapter(now, to.chapterId);
    const rest = B.takeOut(deck, from);
    const at = to.beforeId === undefined ? endOf(rest, c) : slideAt(rest, to.beforeId);
    c.ids.splice(to.beforeId === undefined ? c.ids.length : c.ids.indexOf(to.beforeId), 0, to.id);
    // The same position in another chapter: only the chapter fields change.
    return reopen(at === from ? deck : place(rest, at, deck.segments[from] as B.SlideSeg), was, now);
  });
}

/** The new chapter comes last, with one blank slide. */
export async function newChapter(ref: DeckRef, title: string): Promise<{ chapterId: string; id: string }> {
  const t = cleanTitle(title);
  const out = { chapterId: "", id: "" };
  await edit(ref, "new chapter", (deck) => {
    out.chapterId = B.newChapterId(deck);
    out.id = B.newSlideId(deck);
    const slide = B.setField(blank(deck, out.id), "chapter", t, deck.eol);
    return place(deck, deck.segments.length, B.setField(slide, "chapterId", out.chapterId, deck.eol));
  });
  return out;
}

/** Deletes the chapter and every slide in it. The deck keeps at least one slide; Undo brings the chapter back. */
export async function deleteChapter(ref: DeckRef, chapterId: string): Promise<void> {
  if (chapterId === B.FRONT.chapterId) throw new DeckError("bad-input", "the front slides are not a chapter");
  await edit(ref, "delete chapter", (deck) => {
    const chapters = model(deck);
    const c = chapter(chapters, chapterId);
    if (chapters.every((x) => x === c || !x.ids.length)) throw new DeckError("bad-input", "a deck needs at least one slide; this chapter has all of them");
    // Last first, so the opener goes last and hands its chapter fields to no slide of its own.
    return [...c.ids].reverse().reduce((d, id) => B.deleteSlideAt(d, slideAt(d, id)), deck);
  });
}

export async function renameChapter(ref: DeckRef, chapterId: string, title: string): Promise<void> {
  if (chapterId === B.FRONT.chapterId) throw new DeckError("bad-input", "the front slides have no chapter to rename");
  const t = cleanTitle(title);
  await edit(ref, "rename chapter", (deck) => patchSlide(deck, chapter(model(deck), chapterId).ids[0], (s) => B.setField(s, "chapter", t, deck.eol)));
}

// --- Text ------------------------------------------------------------------

export async function savePrompt(ref: DeckRef, id: string, text: string | undefined): Promise<void> {
  if (text !== undefined) checkText(text);
  await edit(ref, "edit prompt", (deck) => patchSlide(deck, id, (s) => B.setField(s, "prompt", text?.trim() ? text : undefined, deck.eol)), id);
}

export async function saveNotesEdit(ref: DeckRef, id: string, text: string | undefined): Promise<void> {
  if (text !== undefined) checkVisible(text);
  await edit(ref, "edit notes", (deck) => patchSlide(deck, id, (s) => B.setNotes(s, text || undefined, deck.eol)));
}

// --- Undo, revert, style ----------------------------------------------------

export const undoneIds = (entries: LogEntry[]) => new Set(entries.flatMap((e) => (e.type === "undone" ? [e.changeId] : [])));

/** What Undo takes back next. A prompt that was sent since is out of the deck, so the edits that made it are passed over. */
export function lastEdit(entries: LogEntry[]): { changeId: string; label: string } | undefined {
  const gone = undoneIds(entries);
  const sent = new Set<string>(); // slides sent behind the entry looked at
  for (const e of [...entries].reverse()) {
    if (e.type === "chapter-send") e.msgs.forEach((m) => sent.add(m.id));
    if (e.type === "edit" && !gone.has(e.changeId) && !(e.id && sent.has(e.id))) return { changeId: e.changeId, label: e.label };
  }
  return undefined;
}

/** The changes a message made that can still be reverted, newest first. */
export function revertable(entries: LogEntry[], msgId: string): string[] {
  const gone = undoneIds(entries);
  const ids = entries.flatMap((e) => (e.type === "spliced" && e.msgId === msgId && e.changeId && !gone.has(e.changeId) ? [e.changeId] : []));
  return [...new Set(ids)].reverse();
}

/**
 * Refuses to take away a slide that a message points at (`except` is the message being reverted, and cancelled ones do
 * not count), or a chapter with an open chapter message.
 */
function checkThreads(entries: LogEntry[], read: B.Deck, deck: B.Deck, except?: string): void {
  const { messages, threads } = project(entries);
  const left = new Set(idsOf(deck));
  for (const id of idsOf(read)) {
    if (left.has(id) || !threads.get(id)?.some((m) => m !== except && messages.get(m)!.status !== "cancelled")) continue;
    throw new DeckError("conflict", `this would remove slide ${id}, which a message is about; cancel the message if it is still queued, or delete the slide`);
  }
  const open = new Set([...messages.values()].flatMap((m) => (m.kind === "chapter" && isOpen(m.status) ? [m.chapterId] : [])));
  const stay = new Set(B.chaptersOf(deck).map((c) => c.chapterId));
  const gone = B.chaptersOf(read).find((c) => open.has(c.chapterId) && !stay.has(c.chapterId));
  if (gone) throw new DeckError("conflict", `this would remove chapter ${gone.chapterId}, which has an open message; cancel it or wait until it is finished`);
}

/** Caller holds withDeckLock. All of the changes, or none. */
async function takeBack(ref: DeckRef, entries: LogEntry[], changeIds: string[], msgId?: string): Promise<void> {
  const read = readDeck(ref);
  let deck = read;
  for (const id of changeIds) {
    const { before, after } = loadChange(ref, id);
    deck = undoChange(before, after, deck);
  }
  checkThreads(entries, read, deck, msgId);
  await writeDeck(ref, read, deck, { record: { log: changeIds.map((changeId) => ({ type: "undone", changeId })) } });
}

/** Takes back the last browser edit that is still in place; returns its label. `expected`: the change the caller means. */
export async function undoLast(ref: DeckRef, expected?: string): Promise<string> {
  return withDeckLock(ref, async () => {
    const entries = entriesOf(ref);
    const last = lastEdit(entries);
    if (!last) throw new DeckError("not-found", "nothing to undo");
    if (expected !== undefined && last.changeId !== expected) throw new DeckError("conflict", "another edit is the last one now; look at the Undo button again");
    await takeBack(ref, entries, [last.changeId]);
    return last.label;
  });
}

export async function revertMessage(ref: DeckRef, msgId: string): Promise<void> {
  await withDeckLock(ref, async () => {
    const entries = entriesOf(ref);
    const m = project(entries).messages.get(msgId);
    if (!m) throw new DeckError("not-found", `unknown message ${msgId}`);
    if (isOpen(m.status)) throw new DeckError("conflict", `message ${msgId} is still ${m.status}`);
    const ids = revertable(entries, msgId);
    if (!ids.length) throw new DeckError("not-found", `message ${msgId} has no change to revert`);
    await takeBack(ref, entries, ids, msgId);
  });
}

/** Ends the style pilot: the deck's own style folder becomes its `Style:`. Not undoable. */
export async function approveStyle(ref: DeckRef): Promise<void> {
  await withDeckLock(ref, async () => {
    const deck = readDeck(ref);
    if (B.styleOf(deck) !== "new") throw new DeckError("conflict", "this deck's Style: is not 'new'");
    await writeDeck(ref, deck, B.setStyle(deck, ref.key.split("/").at(-1)!.replace(/^_/, "")), { record: { log: [{ type: "style-approved" }] } });
  });
}
