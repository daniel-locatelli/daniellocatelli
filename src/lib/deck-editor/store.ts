import { lf } from "./view";

/**
 * `sent`: this very text went out, so nothing sends it again by itself; typing clears it.
 * `known`: for a message, the ids that were in the thread before it went out.
 */
export interface Draft { text: string; base: string; sent?: boolean; known?: string[] }
export interface Saved {
  enabled: boolean;
  slideId?: string;
  overview: boolean;
  scroll: number;
  dialog?: string;
  /** The field that had the focus: its `data-de-field`, and the selection. */
  focus?: { field: string; start: number; end: number };
  /** An insert whose answer is not here yet, with the slide ids the chapter had; a reload can come first. */
  insert?: { chapterId: string; known: string[] };
  drafts: Record<string, Draft>;
}

/** What the editor must find again after Vite reloads the page. One record per deck and tab. */
export class Store {
  data: Saved;
  private name: string;
  /** In memory only: fields with a save under way. */
  private saves = new Map<string, number>();
  constructor(key: string, private storage: Pick<Storage, "getItem" | "setItem">) {
    this.name = `deck-editor:${key}`;
    const fresh: Saved = { enabled: true, overview: false, scroll: 0, drafts: {} };
    try { this.data = { ...fresh, ...JSON.parse(storage.getItem(this.name) ?? "{}") }; } catch { this.data = fresh; }
  }
  save(change: Partial<Saved> = {}): void {
    Object.assign(this.data, change);
    // A full storage must not stop a send half way: the record stays in memory.
    try { this.storage.setItem(this.name, JSON.stringify(this.data)); } catch { /* only a reload loses it */ }
  }
  setDraft(field: string, text: string, base: string): void {
    const old = this.data.drafts[field];
    this.data.drafts[field] = { text, base: old?.base ?? base };
    this.save();
  }
  /** Set just before a text goes out: the answer is lost when the page reloads first. */
  markSent(field: string, known?: string[]): void {
    const d = this.data.drafts[field];
    if (d) { d.sent = true; if (known) d.known = known; this.save(); }
  }
  /** The server has `text`. What was typed since stays, based on it. */
  accepted(field: string, text: string): void {
    const d = this.data.drafts[field];
    if (!d) return;
    // Another save of the field still on its way would replace `text`, so an equal draft is still needed.
    if (d.text === text && !this.isSaving(field)) this.drop(field); else { d.base = text; this.save(); }
  }
  /** A message whose answer was lost: gone from its box when the thread has a new message with its text. */
  dropArrived(field: string, messages: { msgId: string; text: string }[]): void {
    const d = this.data.drafts[field];
    if (d?.sent && messages.some((m) => m.text === d.text && !d.known?.includes(m.msgId))) this.drop(field);
  }
  /** Counts `field` as being saved until `work` settles; passes the result or the rejection on. */
  async saving<T>(field: string, work: Promise<T>): Promise<T> {
    this.saves.set(field, (this.saves.get(field) ?? 0) + 1);
    try { return await work; } finally {
      const n = (this.saves.get(field) ?? 1) - 1;
      if (n > 0) this.saves.set(field, n); else this.saves.delete(field);
    }
  }
  isSaving(field: string): boolean { return this.saves.has(field); }
  draft(field: string): Draft | undefined { return this.data.drafts[field]; }
  drop(field: string): void { delete this.data.drafts[field]; this.save(); }
  /** What a saved field shows. `stale`: the server's text changed since the typing began. */
  field(field: string, serverText: string): { text: string; dirty: boolean; stale: boolean } {
    const server = lf(serverText);
    const d = this.data.drafts[field];
    if (d && d.text === server && !this.isSaving(field)) this.drop(field);
    else if (d) return { text: d.text, dirty: true, stale: d.base !== server && d.text !== server };
    return { text: server, dirty: false, stale: false };
  }
}
