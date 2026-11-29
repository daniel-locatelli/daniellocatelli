import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDeck, type DeckRef } from "../../src/lib/deck/paths";

const made: string[] = [];
process.on("exit", () => {
  for (const d of made) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ }
  }
});

/** A fresh site root in the temp dir holding one deck, key teaching/en/t. Removed when the process exits. */
export function tempDeck(text = "---\nName: T\n---\n\n---\nid: s-0001\ntitle: A\n---\n"): DeckRef {
  const root = mkdtempSync(join(tmpdir(), "deck-"));
  made.push(root);
  const dir = join(root, "src", "content", "teaching", "en", "t");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "deck.mdx"), text);
  return resolveDeck(root, "teaching/en/t");
}
