import * as B from "./blocks";
import { hasEmDash } from "./splice";

/** A routed deck lives in a folder whose name does not start with `_`; those must ship no draft prompts. */
export const isRoutedDeck = (file: string): boolean => {
  const parts = file.replace(/\\/g, "/").split("/");
  return !(parts[parts.length - 2] ?? "").startsWith("_");
};

const idOf = (s: B.SlideSeg, k: number): string => {
  try { return B.getField(s, "id") ?? `#${k + 1}`; } catch { return `#${k + 1}`; }
};

/**
 * Slides still carrying a `prompt` (YAML field or JSX attribute, literal or expression): `id`, or `#<n>`
 * (1-based) when the id is missing or the slide's YAML does not parse (the slide plugin reports that).
 */
export function promptSlides(text: string): string[] {
  return B.slideSegs(B.parseDeck(text))
    .map((s, k) => ({ s, k }))
    .filter(({ s }) => B.hasField(s, "prompt"))
    .map(({ s, k }) => idOf(s, k));
}

/** Slides whose text or notes hold an em dash. A draft prompt is never rendered, so it may. */
export function emDashSlides(text: string): string[] {
  const deck = B.parseDeck(text);
  return B.slideSegs(deck).flatMap((s, k) => {
    let body = s.body;
    try { body = B.setField(s, "prompt", undefined, deck.eol).body; } catch { /* the slide plugin reports broken YAML */ }
    return hasEmDash(body) ? [idOf(s, k)] : [];
  });
}

export const yamlSlideCount = (text: string): number => B.slideSegs(B.parseDeck(text)).filter((s) => s.syntax === "yaml").length;
