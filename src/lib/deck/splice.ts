import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compile } from "@mdx-js/mdx";
import { presentationSlides } from "../vite-presentation-slides";
import * as B from "./blocks";
import { hasChange, saveChange } from "./changes";
import { appendLog, readLog } from "./log";
import { withLock, sleep } from "./lock";
import type { DeckRef } from "./paths";

import { DeckError as SpliceError, EXIT } from "./errors";
export { SpliceError, EXIT };

const HISTORY_KEEP = 100;
const RENAME_RETRIES = 10;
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

/** Caller holds the lock. Compile check, history copy, atomic replace. */
export interface WriteOpts {
  check?: boolean;
  /** Record the deck before and after this write under this id. */
  changeId?: string;
  /** Test seams for the OS calls. */
  unlink?: (path: string) => void;
  rename?: (from: string, to: string) => void;
}

/** The temp file is staged in ref.work (not in src/content, where the dev server watches); EXDEV falls back to a temp file next to the deck. */
export async function writeDeck(ref: DeckRef, deck: B.Deck, opts: WriteOpts = {}): Promise<void> {
  const rename = opts.rename ?? renameSync;
  const code = B.serializeDeck(deck);
  if (opts.check !== false) await compileCheck(code, ref.file);
  snapshot(ref, opts.unlink ?? unlinkSync);
  if (opts.changeId) saveChange(ref, opts.changeId, readFileSync(ref.file, "utf8"), code);
  let tmp = join(ref.work, `deck.mdx.tmp-${process.pid}`);
  let crossDevice = false;
  writeFileSync(tmp, code);
  for (let attempt = 0; ; attempt++) {
    try { rename(tmp, ref.file); return; }
    catch (e) {
      const c = (e as NodeJS.ErrnoException).code;
      if (c === "EXDEV" && !crossDevice) {
        crossDevice = true;
        try { unlinkSync(tmp); } catch { /* already gone */ }
        tmp = `${ref.file}.tmp-${process.pid}`;
        writeFileSync(tmp, code);
        attempt--;
        continue;
      }
      if (attempt >= RENAME_RETRIES || (c !== "EPERM" && c !== "EBUSY" && c !== "EACCES")) {
        try { unlinkSync(tmp); } catch { /* already gone */ }
        throw e;
      }
      await sleep(Math.min(50 * (attempt + 1), 400)); // 50, 100, ... 400 ms: about 2 s in total
    }
  }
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

/**
 * Caller holds the lock. Slides without an id get one in a write of their own, so the deck before a recorded change
 * already has an id on every slide (undoChange refuses otherwise). Segment positions do not move.
 */
async function stampIds(ref: DeckRef, deck: B.Deck): Promise<B.Deck> {
  let r: { deck: B.Deck; changed: boolean };
  try { r = B.ensureIds(deck); }
  catch (e) { throw new SpliceError("bad-input", (e as Error).message); }
  if (r.changed) await writeDeck(ref, r.deck);
  return r.deck;
}

function findOrThrow(deck: B.Deck, id: string): number {
  let i: number;
  try { i = B.slideIndex(deck, id); }
  catch (e) { throw new SpliceError("bad-input", (e as Error).message); }
  if (i < 0) throw new SpliceError("not-found", `slide ${id} is not in the deck (deleted?)`);
  return i;
}

export async function getSlide(ref: DeckRef, id: string, msgId: string): Promise<{ body: string; hash: string }> {
  const deck = readDeck(ref);
  const seg = deck.segments[findOrThrow(deck, id)] as B.SlideSeg;
  // The put landed but the message never reached done: the block on disk is the result, not a base to change again.
  if (readLog(ref).entries.some(({ entry }) => entry.type === "spliced" && entry.msgId === msgId && entry.id === id)) {
    throw new SpliceError("already-spliced", `${msgId} already spliced ${id}; check the block with 'deck chapter', then log --status done (or failed) and skip it`);
  }
  mkdirSync(join(ref.work, "out"), { recursive: true });
  writeFileSync(basePath(ref, msgId), seg.body);
  return { body: seg.body, hash: B.hashBody(seg.body) };
}

export async function putSlide(
  ref: DeckRef, id: string, msgId: string, opts: { imports?: string[] } = {},
): Promise<{ merged: "none" | "metadata" }> {
  if (!existsSync(basePath(ref, msgId))) throw new SpliceError("bad-input", `no base for ${msgId}: run 'deck get' first`);
  return withLock(ref.work, async () => {
    // One id per logged write of this slide in this message: a retry after a lost log line counts the same n.
    const changeId = `${msgId}-${id}-${splicedBy(ref, msgId).filter((e) => e.id === id).length}`;
    let deck = readDeck(ref);
    const eol = deck.eol;
    const next = readStaged(ref, msgId, eol);
    const idx = findOrThrow(deck, id);
    const cur = deck.segments[idx] as B.SlideSeg;
    const baseBody = readFileSync(basePath(ref, msgId), "utf8");
    const base: B.SlideSeg = { ...cur, body: baseBody };

    let seg: B.SlideSeg = { kind: "slide", leading: cur.leading, body: next.body, syntax: next.syntax };
    seg = B.setField(seg, "prompt", B.getField(cur, "prompt"), eol);
    seg = B.setField(seg, "id", id, eol);
    seg = B.setField(seg, "chapter", B.getField(cur, "chapter"), eol);
    seg = B.setField(seg, "chapterId", B.getField(cur, "chapterId"), eol);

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

    deck = B.replaceSlideAt(await stampIds(ref, deck), idx, seg);
    if (opts.imports?.length) {
      try { deck = B.mergeImports(deck, opts.imports); }
      catch (e) { throw new SpliceError("bad-input", (e as Error).message); }
    }
    await writeDeck(ref, deck, { changeId });
    appendLog(ref, { type: "spliced", msgId, id, previous: cur.body, changeId });
    return { merged };
  });
}

export async function insertAfter(ref: DeckRef, afterId: string, msgId: string, opts: { imports?: string[] } = {}): Promise<string> {
  return withLock(ref.work, async () => {
    let deck = readDeck(ref);
    const eol = deck.eol;
    const next = readStaged(ref, msgId, eol);
    const idx = findOrThrow(deck, afterId);
    const staged = B.hashBody(next.body);
    // The call may be a retry after a lost result: same message, same staged slide, still in the deck.
    const done = splicedBy(ref, msgId).find((e) => e.staged === staged && B.slideIndex(deck, e.id) >= 0);
    if (done) return done.id;
    deck = await stampIds(ref, deck);
    const newId = B.newSlideId(deck);
    const changeId = `${msgId}-${newId}`;
    let seg: B.SlideSeg = { ...next, leading: eol };
    for (const f of ["prompt", "chapter", "chapterId"] as const) seg = B.setField(seg, f, undefined, eol);
    seg = B.setField(seg, "id", newId, eol);
    deck = B.insertSlideAfter(deck, idx, seg);
    if (opts.imports?.length) {
      try { deck = B.mergeImports(deck, opts.imports); }
      catch (e) { throw new SpliceError("bad-input", (e as Error).message); }
    }
    await writeDeck(ref, deck, { changeId });
    appendLog(ref, { type: "spliced", msgId, id: newId, previous: "", changeId, staged });
    return newId;
  });
}

export async function removeSlide(ref: DeckRef, id: string, msgId: string): Promise<void> {
  await withLock(ref.work, async () => {
    if (splicedBy(ref, msgId).some((e) => e.id === id && e.removed)) return;
    const changeId = `${msgId}-${id}-rm`;
    const deck = readDeck(ref);
    const idx = findOrThrow(deck, id);
    const cur = deck.segments[idx] as B.SlideSeg;
    await writeDeck(ref, B.deleteSlideAt(await stampIds(ref, deck), idx), { changeId });
    appendLog(ref, { type: "spliced", msgId, id, previous: cur.body, removed: true, changeId });
  });
}
