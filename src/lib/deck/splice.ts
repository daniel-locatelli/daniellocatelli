import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compile } from "@mdx-js/mdx";
import { presentationSlides } from "../vite-presentation-slides";
import * as B from "./blocks";
import { hasChange, saveChange } from "./changes";
import { appendLog, readLog, type NewEntry } from "./log";
import { retryLocked } from "./lock";
import type { DeckRef } from "./paths";
import { beginRecord, discardRecord, finishRecord, tmpPaths, withDeckLock } from "./record";

import { DeckError as SpliceError, DeckParseError, EXIT } from "./errors";
export { SpliceError, EXIT };

const HISTORY_KEEP = 100;
// U+2014 itself, plus the ways it can be written out: the named, decimal and hex entities and the text backslash-u2014 (also braced, with leading zeros).
const EM_DASH_RE = /\u2014|&mdash;|&#0*8212;|&#x0*2014;|\\u2014|\\u\{0*2014\}/i;
export const hasEmDash = (s: string) => EM_DASH_RE.test(s);

export const outPath = (ref: DeckRef, msgId: string) => join(ref.work, "out", `${msgId}.mdx`);
const basePath = (ref: DeckRef, msgId: string) => join(ref.work, "out", `${msgId}.base.mdx`);

export function readDeck(ref: DeckRef): B.Deck {
  return B.parseDeck(readFileSync(ref.file, "utf8"));
}

/** Runs the YAML-slide transform, then the MDX compiler, on the whole deck. */
export async function compileCheck(code: string, file: string): Promise<void> {
  const transform = presentationSlides().transform as unknown as (c: string, id: string) => { code: string } | null;
  let transformed: string;
  try {
    transformed = transform(code, file.replace(/\\/g, "/"))?.code ?? code;
  } catch (e) {
    throw new SpliceError("compile-error", (e as Error).message);
  }
  const fm = transformed.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)?.[0] ?? "";
  const body = fm.replace(/[^\n]/g, "") + transformed.slice(fm.length);
  try {
    await compile(body, { jsx: true });
  } catch (e) {
    throw new SpliceError("compile-error", String((e as Error).message ?? e));
  }
}

/** Throws when the deck file is no longer the one `read` came from: somebody saved it in a text editor, say. */
export function checkUnedited(ref: DeckRef, read: B.Deck): void {
  let now: string | undefined;
  try { now = readFileSync(ref.file, "utf8"); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  if (now !== B.serializeDeck(read)) throw new SpliceError("conflict", "the deck file was edited during this write and was left as it is; read it again before trying again");
}

function snapshot(ref: DeckRef, unlink: (p: string) => void): void {
  const dir = join(ref.work, "history");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 6)}.mdx`), readFileSync(ref.file));
  const files = readdirSync(dir).sort();
  // Pruning is housekeeping: a locked old copy (EPERM/EBUSY on Windows) must not abort the deck write.
  for (const f of files.slice(0, Math.max(0, files.length - HISTORY_KEEP))) {
    try { unlink(join(dir, f)); } catch { /* retried at the next snapshot */ }
  }
}

export interface WriteOpts {
  check?: boolean;
  /**
   * Log these entries with the write, and keep the deck on both sides of it as `change.id`, so that a crash leaves all
   * of it or nothing. `change.before` is the deck the change was made on, with its ids stamped.
   */
  record?: { log: NewEntry[]; change?: { id: string; before: B.Deck } };
  /** Test seams for the OS calls. */
  unlink?: (path: string) => void;
  rename?: (from: string, to: string) => void;
}

/**
 * Caller holds withDeckLock. Compile check, history copy, atomic replace.
 * `read` is the deck as `readDeck` gave it, which `deck` was made from: a hand edit since then is a `conflict` and stays.
 * The temp file is staged in ref.work (not in src/content, where the dev server watches); EXDEV falls back to a temp file next to the deck.
 */
export async function writeDeck(ref: DeckRef, read: B.Deck, deck: B.Deck, opts: WriteOpts = {}): Promise<void> {
  const rename = opts.rename ?? renameSync;
  // The retries can take seconds, so the file is compared again at each of them.
  const replace = (from: string) => retryLocked(() => { checkUnedited(ref, read); rename(from, ref.file); });
  const code = B.serializeDeck(deck);
  if (opts.check !== false) await compileCheck(code, ref.file);
  await retryLocked(() => checkUnedited(ref, read));
  snapshot(ref, opts.unlink ?? unlinkSync);
  const [tmp, sibling] = tmpPaths(ref);
  const { log, change } = opts.record ?? {};
  let pending: ReturnType<typeof beginRecord> | undefined;
  let litter = [tmp, sibling];
  try {
    writeFileSync(tmp, code);
    if (log) pending = beginRecord(ref, code, log, change?.id);
    if (change) saveChange(ref, change.id, B.serializeDeck(change.before), code);
    try { await replace(tmp); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
      writeFileSync(sibling, code);
      await replace(sibling);
    }
  } catch (e) {
    // If the record cannot be deleted now, the next recovery does it: the temp file tells that the deck was not replaced.
    if (log) await discardRecord(ref, change?.id).catch(() => { litter = [sibling]; });
    throw e;
  } finally {
    for (const t of litter) { try { unlinkSync(t); } catch { /* renamed, never written, or locked litter */ } }
  }
  if (pending) await finishRecord(ref, pending);
}

function readStaged(ref: DeckRef, msgId: string, eol: string): B.SlideSeg {
  const p = outPath(ref, msgId);
  if (!existsSync(p)) throw new SpliceError("bad-input", `missing ${p}: write the new slide there first`);
  const raw = readFileSync(p, "utf8").replace(/\r?\n/g, eol);
  if (hasEmDash(raw)) {
    throw new SpliceError("em-dash", "the new slide contains an em dash (U+2014); use a comma, colon, semicolon or parentheses");
  }
  try {
    const seg = B.parseSingleSlide(raw);
    return seg.body.endsWith("\n") ? seg : { ...seg, body: seg.body + eol };
  } catch (e) {
    throw new SpliceError("bad-input", (e as Error).message);
  }
}

const splicedBy = (ref: DeckRef, msgId: string) =>
  readLog(ref).entries.flatMap(({ entry }) => (entry.type === "spliced" && entry.msgId === msgId ? [entry] : []));

/** The deck with an id on every slide, which undoChange needs on both sides of a change. Segment positions do not move. */
export function stampIds(deck: B.Deck): B.Deck {
  try { return B.ensureIds(deck).deck; }
  catch (e) {
    if (!(e instanceof DeckParseError)) throw e;
    throw new SpliceError("bad-input", e.message, { cause: e });
  }
}

function indexOf(deck: B.Deck, id: string): number {
  try { return B.slideIndex(deck, id); }
  catch (e) { throw new SpliceError("bad-input", (e as Error).message, { cause: e }); }
}

function findOrThrow(deck: B.Deck, id: string): number {
  const i = indexOf(deck, id);
  if (i < 0) throw new SpliceError("not-found", `slide ${id} is not in the deck (deleted?)`);
  return i;
}

export async function getSlide(ref: DeckRef, id: string, msgId: string): Promise<{ body: string; hash: string }> {
  // Locked so that a put that died before its log line counts as spliced.
  return withDeckLock(ref, () => {
    const deck = readDeck(ref);
    const seg = deck.segments[findOrThrow(deck, id)] as B.SlideSeg;
    // The put landed but the message never reached done: the block on disk is the result, not a base to change again.
    if (splicedBy(ref, msgId).some((e) => e.id === id)) {
      throw new SpliceError("already-spliced", `${msgId} already spliced ${id}; check the block with 'deck chapter', then log --status done (or failed) and skip it`);
    }
    mkdirSync(join(ref.work, "out"), { recursive: true });
    writeFileSync(basePath(ref, msgId), seg.body);
    return { body: seg.body, hash: B.hashBody(seg.body) };
  });
}

export async function putSlide(
  ref: DeckRef, id: string, msgId: string, opts: { imports?: string[] } = {},
): Promise<{ merged: "none" | "metadata" }> {
  if (!existsSync(basePath(ref, msgId))) throw new SpliceError("bad-input", `no base for ${msgId}: run 'deck get' first`);
  return withDeckLock(ref, async () => {
    // One id per logged write of this slide in this message: a retry after a lost log line counts the same n.
    const changeId = `${msgId}-${id}-${splicedBy(ref, msgId).filter((e) => e.id === id).length}`;
    const read = readDeck(ref);
    const eol = read.eol;
    const next = readStaged(ref, msgId, eol);
    const idx = findOrThrow(read, id);
    const cur = read.segments[idx] as B.SlideSeg;
    const baseBody = readFileSync(basePath(ref, msgId), "utf8");
    const base: B.SlideSeg = { ...cur, body: baseBody };

    let seg: B.SlideSeg = { kind: "slide", leading: cur.leading, body: next.body, syntax: next.syntax };
    seg = B.setField(seg, "prompt", B.getField(cur, "prompt"), eol);
    seg = B.setField(seg, "id", id, eol);
    seg = B.copyOpener(seg, cur, eol); // the chapter is Daniel's: as it is in the deck, whatever the worker staged

    if (opts.imports?.some(hasEmDash)) {
      throw new SpliceError("em-dash", "an import line contains an em dash (U+2014 or an escaped form)");
    }

    // Retry after a crash between write and log (or a repeated put): the block is already in place.
    if (cur.body === seg.body) {
      // A stored change not yet in the log is a write whose log line was lost (earlier puts of this message are counted in the id).
      if (hasChange(ref, changeId)) appendLog(ref, { type: "spliced", msgId, id, previous: baseBody, changeId });
      else if (!splicedBy(ref, msgId).some((e) => e.id === id)) appendLog(ref, { type: "spliced", msgId, id, previous: baseBody });
      return { merged: "none" };
    }

    let merged: "none" | "metadata" = "none";
    if (cur.body !== baseBody) {
      const strip = (s: B.SlideSeg) =>
        B.setNotes(
          ["prompt", "chapter", "chapterId"].reduce((t, f) => B.setField(t, f as B.Field, undefined, eol), s),
          undefined, eol,
        ).body;
      if (strip(cur) !== strip(base)) {
        throw new SpliceError("conflict", `slide ${id} changed since 'deck get'; run get again and redo the change on the new version`);
      }
      const curNotes = B.getNotes(cur);
      const baseNotes = B.getNotes(base);
      if (curNotes !== baseNotes) {
        if (B.getNotes(next) !== baseNotes) {
          throw new SpliceError("conflict", `Daniel edited the speaker notes of ${id} while you changed them too; run get again`);
        }
        seg = B.setNotes(seg, curNotes, eol);
      }
      merged = "metadata";
    }

    // Everything above compares with the deck as the worker read it; only the write has the new ids.
    const before = stampIds(read);
    seg = B.setField(seg, "chapterId", B.getField(before.segments[idx] as B.SlideSeg, "chapterId"), eol);
    let deck = B.replaceSlideAt(before, idx, seg);
    if (opts.imports?.length) {
      try { deck = B.mergeImports(deck, opts.imports); }
      catch (e) { throw new SpliceError("bad-input", (e as Error).message); }
    }
    await writeDeck(ref, read, deck, { record: { log: [{ type: "spliced", msgId, id, previous: cur.body, changeId }], change: { id: changeId, before } } });
    return { merged };
  });
}

export async function insertAfter(ref: DeckRef, afterId: string, msgId: string, opts: { imports?: string[] } = {}): Promise<string> {
  return withDeckLock(ref, async () => {
    const read = readDeck(ref);
    const eol = read.eol;
    const next = readStaged(ref, msgId, eol);
    const staged = B.hashBody(next.body);
    // The call may be a retry after a lost result: same message, staged slide and place, still in the deck (afterId may be gone).
    const done = splicedBy(ref, msgId).find((e) => e.staged === staged && e.afterId === afterId && indexOf(read, e.id) >= 0);
    if (done) return done.id;
    const idx = findOrThrow(read, afterId);
    const before = stampIds(read);
    const newId = B.newSlideId(before);
    const changeId = `${msgId}-${newId}`;
    let seg: B.SlideSeg = { ...next, leading: eol };
    for (const f of ["prompt", "chapter", "chapterId"] as const) seg = B.setField(seg, f, undefined, eol);
    seg = B.setField(seg, "id", newId, eol);
    let deck = B.insertSlideAfter(before, idx, seg);
    if (opts.imports?.length) {
      try { deck = B.mergeImports(deck, opts.imports); }
      catch (e) { throw new SpliceError("bad-input", (e as Error).message); }
    }
    await writeDeck(ref, read, deck, {
      record: { log: [{ type: "spliced", msgId, id: newId, previous: "", changeId, staged, afterId }], change: { id: changeId, before } },
    });
    return newId;
  });
}

export async function removeSlide(ref: DeckRef, id: string, msgId: string): Promise<void> {
  await withDeckLock(ref, async () => {
    const read = readDeck(ref);
    if (splicedBy(ref, msgId).some((e) => e.id === id && e.removed)) {
      if (indexOf(read, id) < 0) return;
      throw new SpliceError("conflict", `${msgId} already deleted ${id} and it was put back since; leave it`);
    }
    const changeId = `${msgId}-${id}-rm`;
    const idx = findOrThrow(read, id);
    const cur = read.segments[idx] as B.SlideSeg;
    const before = stampIds(read);
    await writeDeck(ref, read, B.deleteSlideAt(before, idx), {
      record: { log: [{ type: "spliced", msgId, id, previous: cur.body, removed: true, changeId }], change: { id: changeId, before } },
    });
  });
}
