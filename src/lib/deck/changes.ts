import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseDeck, type Deck } from "./blocks";
import { DeckError } from "./errors";
import type { DeckRef } from "./paths";

const KEEP = 100;
const pathOf = (ref: DeckRef, changeId: string, side: "before" | "after") => join(ref.work, "changes", `${changeId}.${side}.mdx`);

export const hasChange = (ref: DeckRef, changeId: string): boolean =>
  existsSync(pathOf(ref, changeId, "before")) && existsSync(pathOf(ref, changeId, "after"));

/** `before` goes last: pruning lists those files, so a change whose `after` is locked on Windows is tried again. */
export function dropChange(ref: DeckRef, changeId: string): void {
  try {
    rmSync(pathOf(ref, changeId, "after"), { force: true });
    rmSync(pathOf(ref, changeId, "before"), { force: true });
  } catch { /* locked: retried at the next change */ }
}

/** The deck text on both sides of one write, so that write can be taken back later. Caller holds the lock. */
export function saveChange(ref: DeckRef, changeId: string, before: string, after: string): void {
  const dir = join(ref.work, "changes");
  mkdirSync(dir, { recursive: true });
  writeFileSync(pathOf(ref, changeId, "before"), before);
  writeFileSync(pathOf(ref, changeId, "after"), after);
  const all = readdirSync(dir)
    .filter((f) => f.endsWith(".before.mdx"))
    .map((f) => ({ id: f.slice(0, -".before.mdx".length), t: statSync(join(dir, f)).mtimeMs }))
    .sort((x, y) => x.t - y.t || (x.id < y.id ? -1 : 1));
  for (const { id } of all.slice(0, Math.max(0, all.length - KEEP))) dropChange(ref, id);
}

export function loadChange(ref: DeckRef, changeId: string): { before: Deck; after: Deck } {
  if (!hasChange(ref, changeId)) throw new DeckError("not-found", `change ${changeId} is no longer stored`);
  const read = (side: "before" | "after") => parseDeck(readFileSync(pathOf(ref, changeId, side), "utf8"));
  return { before: read("before"), after: read("after") };
}
