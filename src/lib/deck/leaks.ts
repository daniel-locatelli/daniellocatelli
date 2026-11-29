import * as B from "./blocks";

/** A routed deck lives in a folder whose name does not start with `_`; those must ship no draft prompts. */
export const isRoutedDeck = (file: string): boolean => {
  const parts = file.replace(/\\/g, "/").split("/");
  return !(parts[parts.length - 2] ?? "").startsWith("_");
};

/** Slides still carrying a `prompt` (YAML field or JSX attribute): `id`, or `#<n>` (1-based) for a slide without one. */
export function promptSlides(text: string): string[] {
  return B.slideSegs(B.parseDeck(text))
    .map((s, k) => ({ s, k }))
    .filter(({ s }) => B.getField(s, "prompt") !== undefined)
    .map(({ s, k }) => B.getField(s, "id") ?? `#${k + 1}`);
}
