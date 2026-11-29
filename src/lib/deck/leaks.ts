import * as B from "./blocks";

/** A routed deck lives in a folder whose name does not start with `_`; those must ship no draft prompts. */
export const isRoutedDeck = (file: string): boolean => {
  const parts = file.replace(/\\/g, "/").split("/");
  return !(parts[parts.length - 2] ?? "").startsWith("_");
};

/**
 * Slides still carrying a `prompt` (YAML field or JSX attribute, literal or expression): `id`, or `#<n>`
 * (1-based) when the id is missing or the slide's YAML does not parse (the slide plugin reports that).
 */
export function promptSlides(text: string): string[] {
  const idOf = (s: B.SlideSeg, k: number): string => {
    try { return B.getField(s, "id") ?? `#${k + 1}`; } catch { return `#${k + 1}`; }
  };
  return B.slideSegs(B.parseDeck(text))
    .map((s, k) => ({ s, k }))
    .filter(({ s }) => B.hasField(s, "prompt"))
    .map(({ s, k }) => idOf(s, k));
}
