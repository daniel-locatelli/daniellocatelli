export type DeckCode = "bad-input" | "conflict" | "not-found" | "compile-error" | "em-dash" | "already-spliced" | "locked";

/** Every expected failure of the deck core. The CLI maps `code` to an exit code, the middleware to a status. */
export class DeckError extends Error {
  constructor(public code: DeckCode, message: string, options?: { cause?: unknown }) { super(message, options); }
}

/** The deck file itself cannot be read: a slide's YAML or tag does not parse, or an id is not a string. Not the caller's input. */
export class DeckParseError extends Error {}

export const EXIT: Record<DeckCode, number> = {
  "bad-input": 2, conflict: 3, "not-found": 4, "compile-error": 5, "em-dash": 6, "already-spliced": 9, locked: 10,
};

export const HTTP: Record<DeckCode, number> = {
  "bad-input": 400, conflict: 409, "not-found": 404, "compile-error": 422, "em-dash": 422, "already-spliced": 409, locked: 503,
};
