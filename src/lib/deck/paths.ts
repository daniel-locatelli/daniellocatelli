import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface DeckRef { root: string; key: string; file: string; work: string }

export const DECK_KEY = /^[a-z0-9-]+\/[a-z]{2}\/_?[a-z0-9-]+$/;
export const SLIDE_ID = /^s-[0-9a-z]{4}$/;
export const CHAPTER_ID = /^c-([0-9a-z]{4}|front)$/;
export const MSG_ID = /^m-[0-9a-z]{4,32}$/;

export function resolveDeck(root: string, key: string): DeckRef {
  if (!DECK_KEY.test(key)) throw new Error(`bad deck key '${key}' (expected <collection>/<locale>/<slug>)`);
  const parts = key.split("/");
  const file = resolve(root, "src", "content", ...parts, "deck.mdx");
  const work = resolve(root, ".deck-work", ...parts);
  if (!existsSync(file)) throw new Error(`no deck at ${file}`);
  return { root, key, file, work };
}

/** The site repo root, or DECK_ROOT (tests and the agent-loop slice use a temp root). */
export function repoRoot(): string {
  return process.env.DECK_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
}
