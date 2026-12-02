import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dropChange } from "./changes";
import { retryLocked, withLock } from "./lock";
import { appendLog, readLog, type NewEntry } from "./log";
import type { DeckRef } from "./paths";

// A recorded write changes deck.mdx and the log. `pending.json` exists from before the deck is replaced until the
// log lines are written, so whoever takes the lock next can finish or discard what a killed process left.

interface Pending {
  /** Hashes of the deck file's bytes on both sides of the write. */
  before: string;
  after: string;
  /** The writer, whose temp file is there until the deck is replaced. */
  pid: number;
  /** Size of the log before the write: the entries can only be behind it. */
  logSize: number;
  log: NewEntry[];
  changeId?: string;
}

const pendingPath = (ref: DeckRef) => join(ref.work, "pending.json");
/** A recorded write is under way or was interrupted; lock-free. */
export const hasPending = (ref: DeckRef): boolean => existsSync(pendingPath(ref));
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const sizeOf = (path: string) => (existsSync(path) ? statSync(path).size : 0);

/** Where the new deck text waits for the rename: in the runtime folder, or next to the deck when that is another device. */
export const tmpPaths = (ref: DeckRef, pid = process.pid): [string, string] => [join(ref.work, `deck.mdx.tmp-${pid}`), `${ref.file}.tmp-${pid}`];

/** Returns only once the record is on disk whole, so a torn one means that the deck was not replaced. */
export function beginRecord(ref: DeckRef, code: string, log: NewEntry[], changeId?: string): Pending {
  const p: Pending = {
    before: hash(readFileSync(ref.file)), after: hash(code), pid: process.pid, logSize: sizeOf(join(ref.work, "log.jsonl")), log, changeId,
  };
  writeFileSync(pendingPath(ref), JSON.stringify(p), { flush: true });
  return p;
}

/** The entries of the record that are not in the log. */
function missing(ref: DeckRef, p: Pending): NewEntry[] {
  const logged = new Set(readLog(ref, p.logSize).entries.map(({ entry: { deck: _deck, ts: _ts, ...e } }) => JSON.stringify(e)));
  return p.log.filter((e) => !logged.has(JSON.stringify(e)));
}

const dropPending = (ref: DeckRef) => retryLocked(() => rmSync(pendingPath(ref), { force: true }));

/** The deck was replaced: log it. */
export async function finishRecord(ref: DeckRef, p: Pending): Promise<void> {
  for (const e of missing(ref, p)) appendLog(ref, e);
  await dropPending(ref).catch(() => undefined); // all logged: a leftover record adds nothing, and the next recovery retries
}

/** The deck was not replaced. Throws when the record stays, because a later deck write would make it look done. */
export async function discardRecord(ref: DeckRef, changeId?: string): Promise<void> {
  if (changeId) dropChange(ref, changeId);
  await dropPending(ref);
}

async function recover(ref: DeckRef): Promise<void> {
  if (!existsSync(pendingPath(ref))) return;
  const raw = await retryLocked(() => readFileSync(pendingPath(ref), "utf8"));
  let p: Pending;
  try { p = JSON.parse(raw) as Pending; } catch { return discardRecord(ref); }
  const tmps = tmpPaths(ref, p.pid);
  const now = hash(readFileSync(ref.file));
  // A logged entry proves the write. A deck that is neither text was edited by hand since: then the temp file tells.
  const written = missing(ref, p).length < p.log.length || now === p.after || (now !== p.before && !tmps.some((t) => existsSync(t)));
  if (written) return finishRecord(ref, p);
  await discardRecord(ref, p.changeId);
  for (const t of tmps) { try { rmSync(t, { force: true }); } catch { /* only litter by now */ } }
}

/** The lock for everything that reads or writes the deck and its log together: finishes a killed write first. */
export function withDeckLock<T>(ref: DeckRef, fn: () => Promise<T> | T): Promise<T> {
  return withLock(ref.work, async () => {
    await recover(ref);
    return fn();
  });
}
