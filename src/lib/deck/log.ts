import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DeckRef } from "./paths";

export type Status = "queued" | "working" | "done" | "failed" | "cancelled";

export type BrowserEntry =
  | { type: "chapter-send"; chapterId: string; chapter: string; msgs: { id: string; msgId: string; prompt: string }[] }
  | { type: "slide-message"; chapterId: string; id: string; msgId: string; text: string }
  | { type: "chapter-message"; chapterId: string; msgId: string; text: string }
  | { type: "deck-message"; msgId: string; text: string }
  | { type: "style-approved" }
  | { type: "cancel"; msgId: string };

export type CliEntry =
  | { type: "status"; msgId: string; status: "working" | "done" | "failed"; reason?: string }
  | { type: "reply"; msgId?: string; chapterId?: string; text: string }
  | { type: "spliced"; msgId: string; id: string; previous: string; removed?: boolean; changeId?: string; staged?: string; afterId?: string }
  /** `id`: the slide, for an edit of its prompt. */
  | { type: "edit"; changeId: string; label: string; id?: string }
  | { type: "undone"; changeId: string };

export type NewEntry = BrowserEntry | CliEntry;
export type LogEntry = NewEntry & { deck: string; ts: string };

export const BROWSER_TYPES: ReadonlySet<string> = new Set([
  "chapter-send", "slide-message", "chapter-message", "deck-message", "style-approved", "cancel",
]);

function endsWithNewline(path: string): boolean {
  const size = statSync(path).size;
  if (size === 0) return true;
  const fd = openSync(path, "r");
  try {
    const b = Buffer.alloc(1);
    readSync(fd, b, 0, 1, size - 1);
    return b[0] === 10;
  } finally { closeSync(fd); }
}

const logPath = (ref: DeckRef) => join(ref.work, "log.jsonl");

/**
 * One write per entry, opened for append. A crash can leave a torn last line with no newline;
 * the next append starts on a fresh line so the fragment stays its own unparseable line
 * (skipped by readers) instead of swallowing the new entry.
 */
export function appendLog(ref: DeckRef, entry: NewEntry): LogEntry {
  mkdirSync(ref.work, { recursive: true });
  const full = { ...entry, deck: ref.key, ts: new Date().toISOString() } as LogEntry;
  const path = logPath(ref);
  const torn = existsSync(path) && !endsWithNewline(path);
  appendFileSync(path, (torn ? "\n" : "") + JSON.stringify(full) + "\n");
  return full;
}

/** Complete lines after byte offset `from`; `end` is the offset after the last complete line. */
export function readLog(ref: DeckRef, from = 0): { entries: { entry: LogEntry; end: number }[]; end: number } {
  const path = logPath(ref);
  if (!existsSync(path)) return { entries: [], end: 0 };
  const buf = readFileSync(path);
  let pos = from > buf.length ? 0 : from;
  const entries: { entry: LogEntry; end: number }[] = [];
  for (let nl = buf.indexOf(10, pos); nl >= 0; nl = buf.indexOf(10, pos)) {
    const line = buf.subarray(pos, nl).toString("utf8");
    pos = nl + 1;
    try { entries.push({ entry: JSON.parse(line) as LogEntry, end: pos }); } catch { /* skip a bad line */ }
  }
  return { entries, end: pos };
}

export interface Message {
  msgId: string;
  kind: "slide" | "chapter" | "deck";
  id?: string;
  chapterId?: string;
  text: string;
  status: Status;
  reason?: string;
  replies: string[];
  ts: string;
}

export interface Projection {
  messages: Map<string, Message>;
  threads: Map<string, string[]>;
  chapterReplies: Map<string, string[]>;
  liveChapters: Set<string>;
  styleApproved: boolean;
}

export const isOpen = (s: Status) => s === "queued" || s === "working";
const terminal = (s: Status) => s === "done" || s === "failed" || s === "cancelled";

export function project(entries: LogEntry[]): Projection {
  const p: Projection = { messages: new Map(), threads: new Map(), chapterReplies: new Map(), liveChapters: new Set(), styleApproved: false };
  const add = (m: Message) => {
    if (p.messages.has(m.msgId)) return;
    p.messages.set(m.msgId, m);
    if (m.id) p.threads.set(m.id, [...(p.threads.get(m.id) ?? []), m.msgId]);
  };
  for (const e of entries) {
    switch (e.type) {
      case "chapter-send":
        p.liveChapters.add(e.chapterId);
        for (const m of e.msgs) add({ msgId: m.msgId, kind: "slide", id: m.id, chapterId: e.chapterId, text: m.prompt, status: "queued", replies: [], ts: e.ts });
        break;
      case "slide-message":
        add({ msgId: e.msgId, kind: "slide", id: e.id, chapterId: e.chapterId, text: e.text, status: "queued", replies: [], ts: e.ts });
        break;
      case "chapter-message":
        add({ msgId: e.msgId, kind: "chapter", chapterId: e.chapterId, text: e.text, status: "queued", replies: [], ts: e.ts });
        break;
      case "deck-message":
        add({ msgId: e.msgId, kind: "deck", text: e.text, status: "queued", replies: [], ts: e.ts });
        break;
      case "style-approved":
        p.styleApproved = true;
        break;
      case "cancel": {
        const m = p.messages.get(e.msgId);
        if (m?.status === "queued") m.status = "cancelled";
        break;
      }
      case "status": {
        const m = p.messages.get(e.msgId);
        if (m && !terminal(m.status)) { m.status = e.status; m.reason = e.reason; }
        break;
      }
      case "reply":
        if (e.msgId) p.messages.get(e.msgId)?.replies.push(e.text);
        else if (e.chapterId) p.chapterReplies.set(e.chapterId, [...(p.chapterReplies.get(e.chapterId) ?? []), e.text]);
        break;
      case "spliced":
      case "edit":
      case "undone":
        break;
    }
  }
  return p;
}
