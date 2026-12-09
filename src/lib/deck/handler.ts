import { cancelMessage, deckState, needsRepair, postMessage, repair, sendChapter, stampDeck } from "./actions";
import * as E from "./edits";
import { DeckError, DeckParseError, HTTP } from "./errors";
import { CHAPTER_ID, DECK_KEY, MSG_ID, resolveDeck, SLIDE_ID, type DeckRef } from "./paths";

export interface DeckRequest {
  method: string;
  /** Path behind `/__deck`, query string allowed. */
  path: string;
  headers: Record<string, string | string[] | undefined>;
  remote: string | undefined;
  body: string;
}
export interface DeckResponse { status: number; json: unknown }

class Refused extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }

const LOOPBACK = /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** Any site open in the browser can send requests to localhost, so "local" alone is not trusted. */
function checkCaller(r: DeckRequest): void {
  const h = (name: string) => {
    const v = r.headers[name];
    if (Array.isArray(v)) throw new Refused(403, "forbidden", `${name} given more than once`);
    return v;
  };
  if (!r.remote || !LOOPBACK.test(r.remote)) throw new Refused(403, "forbidden", "the deck editor answers this machine only");
  const host = h("host") ?? "";
  if (!LOCAL_HOST.test(host)) throw new Refused(403, "forbidden", "unexpected Host");
  if (r.method === "GET") {
    const site = h("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") throw new Refused(403, "forbidden", "cross-site request");
    return;
  }
  if (r.method !== "POST") throw new Refused(405, "method", "GET or POST only");
  if (h("origin") !== `http://${host}`) throw new Refused(403, "forbidden", "Origin does not match Host");
  if (!/^application\/json\s*(;|$)/i.test(h("content-type") ?? "")) throw new Refused(415, "content-type", "send application/json");
}

function parseBody(body: string): Record<string, unknown> {
  let v: unknown;
  try { v = JSON.parse(body); } catch { throw new DeckError("bad-input", "the body is not JSON"); }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new DeckError("bad-input", "the body must be a JSON object");
  return v as Record<string, unknown>;
}

type Fields = Record<string, unknown>;
const str = (b: Fields, k: string): string => {
  const v = b[k];
  if (typeof v !== "string") throw new DeckError("bad-input", `'${k}' must be a string`);
  return v;
};
const idOf = (b: Fields, k: string, re: RegExp): string => {
  const v = str(b, k);
  if (!re.test(v)) throw new DeckError("bad-input", `'${k}' is not a valid id`);
  return v;
};
const optId = (b: Fields, k: string, re: RegExp) => (b[k] === undefined || b[k] === null ? undefined : idOf(b, k, re));

async function slides(ref: DeckRef, b: Fields): Promise<object> {
  switch (b.op) {
    case "insert": return { id: await E.insertSlide(ref, { chapterId: idOf(b, "chapterId", CHAPTER_ID), afterId: optId(b, "afterId", SLIDE_ID) }) };
    case "delete": await E.deleteSlide(ref, idOf(b, "id", SLIDE_ID)); return {};
    case "move":
      await E.moveSlide(ref, { id: idOf(b, "id", SLIDE_ID), chapterId: idOf(b, "chapterId", CHAPTER_ID), beforeId: optId(b, "beforeId", SLIDE_ID) });
      return {};
    case "new-chapter": return E.newChapter(ref, str(b, "title"));
    case "delete-chapter": await E.deleteChapter(ref, idOf(b, "chapterId", CHAPTER_ID)); return {};
    case "rename-chapter": await E.renameChapter(ref, idOf(b, "chapterId", CHAPTER_ID), str(b, "title")); return {};
    case "stamp": await stampDeck(ref); return {};
    case "notes": await E.saveNotesEdit(ref, idOf(b, "id", SLIDE_ID), str(b, "text")); return {};
    case "prompt": await E.savePrompt(ref, idOf(b, "id", SLIDE_ID), str(b, "text")); return {};
    default: throw new DeckError("bad-input", "unknown op");
  }
}

async function message(ref: DeckRef, b: Fields): Promise<object> {
  const text = str(b, "text");
  switch (b.kind) {
    case "slide": return { msgId: await postMessage(ref, { kind: "slide", id: idOf(b, "id", SLIDE_ID), text }) };
    case "chapter": return { msgId: await postMessage(ref, { kind: "chapter", chapterId: idOf(b, "chapterId", CHAPTER_ID), text }) };
    case "deck": return { msgId: await postMessage(ref, { kind: "deck", text }) };
    default: throw new DeckError("bad-input", "unknown kind");
  }
}

async function act(ref: DeckRef, action: string, b: Fields): Promise<object> {
  switch (action) {
    case "slides": return slides(ref, b);
    case "message": return message(ref, b);
    case "send-chapter": await sendChapter(ref, idOf(b, "chapterId", CHAPTER_ID)); return {};
    case "cancel": await cancelMessage(ref, idOf(b, "msgId", MSG_ID)); return {};
    case "revert": await E.revertMessage(ref, idOf(b, "msgId", MSG_ID)); return {};
    case "undo": return { undone: await E.undoLast(ref, b.changeId === undefined ? undefined : str(b, "changeId")) };
    case "approve-style": await E.approveStyle(ref); return {};
    default: throw new DeckError("not-found", "unknown action");
  }
}

function deckAt(root: string, parts: string[]): DeckRef {
  const key = parts.slice(0, 3).join("/");
  if (!DECK_KEY.test(key)) throw new DeckError("not-found", "no such deck");
  try { return resolveDeck(root, key); } catch { throw new DeckError("not-found", "no such deck"); }
}

interface Failure { status: number; code: string; message: string }

/** The deck's fault (422) is a DeckParseError, bare or as the `cause` of the core's bad-input; anything else unexpected is 500. */
function describe(e: unknown): Failure {
  if (e instanceof Refused) return { status: e.status, code: e.code, message: e.message };
  if (e instanceof DeckParseError || (e instanceof DeckError && e.cause instanceof DeckParseError)) {
    return { status: 422, code: "bad-deck", message: (e as Error).message };
  }
  if (e instanceof DeckError) return { status: HTTP[e.code], code: e.code, message: e.message };
  return { status: 500, code: "internal", message: (e as Error)?.message ?? String(e) };
}

/** The answer for a caller refused on its address or headers alone (so the body need not be read), else null. */
export function refuseCaller(r: Omit<DeckRequest, "body">): DeckResponse | null {
  try { checkCaller({ ...r, body: "" }); return null; } catch (e) {
    const { status, code, message } = describe(e);
    return { status, json: { error: { code, message } } };
  }
}

export async function handleDeck(root: string, r: DeckRequest): Promise<DeckResponse> {
  try {
    checkCaller(r);
    const parts = r.path.split("?")[0].split("/").filter(Boolean); // never decoded: ids and keys are plain ASCII
    if (parts.length !== (r.method === "GET" ? 3 : 4)) throw new DeckError("not-found", "no such path");
    const ref = deckAt(root, parts);
    const body = r.method === "POST" ? parseBody(r.body) : undefined;
    const extra = body ? await act(ref, parts[3], body) : {};
    try {
      if (needsRepair(ref)) await repair(ref);
      return { status: 200, json: { ...extra, state: deckState(ref) } };
    } catch (e) {
      if (!body) throw e;
      // The action is done: report that, and why the fresh state is missing (a deck that does not parse still takes messages).
      const { code, message } = describe(e);
      return { status: 200, json: { ...extra, state: null, error: { code, message } } };
    }
  } catch (e) {
    const { status, code, message } = describe(e);
    return { status, json: { error: { code, message } } };
  }
}
