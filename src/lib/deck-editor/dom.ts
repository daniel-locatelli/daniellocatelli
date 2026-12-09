import type { Api } from "./api";
import type { Store } from "./store";
import { statusText, type Msg } from "./view";

export interface Ctx { api: Api; store: Store; active(): boolean; openDialog(id: string): void; error(message: string): void; /** Call it after a save or send has ended. */ showUnsaved(): void }

type Props = Record<string, string | boolean | ((e: Event) => void) | undefined>;

/** For `append` and `before`: the generated Worker types (worker-configuration.d.ts) redefine both on Element. */
export function add(parent: Node, ...kids: (Node | string)[]): void {
  for (const k of kids) parent.appendChild(typeof k === "string" ? document.createTextNode(k) : k);
}

/** `onclick` and the like add listeners; `text` is textContent; booleans are attributes that are there or not. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k === "text") e.textContent = String(v);
    else if (v === true) e.setAttribute(k, "");
    else if (typeof v === "string") e.setAttribute(k, v);
  }
  add(e, ...kids);
  return e;
}

/** Is this a place to type in? Shortcuts stay off there. */
export const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || !!t.closest("input, textarea, select"));

/**
 * The deck's own listeners turn clicks, keys and swipes into navigation and cancel mousedown; keep them out of `e`.
 * `keys: "shortcuts"`: a focused button keeps only Space and Enter, so Ctrl+Z, E, O and Escape still work after a click.
 */
export function guard<T extends HTMLElement>(e: T, keys: "none" | "shortcuts" = "none"): T {
  for (const type of ["click", "mousedown", "touchstart", "touchend"]) e.addEventListener(type, (x) => x.stopPropagation());
  e.addEventListener("keydown", (x) => { if (keys === "none" || typing(x.target) || x.key === " " || x.key === "Enter") x.stopPropagation(); });
  return e;
}

/** The actions under way, by key. */
const running = new Set<string>();

/** Runs `work` unless the same key is under way (a double click would send it twice); the button is disabled meanwhile. */
export async function once(key: string, e: Event, work: () => Promise<unknown>): Promise<void> {
  if (running.has(key)) return;
  const button = e.currentTarget as HTMLButtonElement;
  running.add(key);
  button.disabled = true;
  try { await work(); } finally { running.delete(key); button.disabled = false; }
}

/** The boxes with a send under way, by field. Such a box is used again: a new one could send its text a second time. */
const pending = new Map<string, HTMLElement>();

/** A textarea with a Send button; the text is kept in the store until the server has it. `thread`: the messages it adds to. */
export function sendBox(ctx: Ctx, field: string, placeholder: string, thread: () => Msg[], send: (text: string) => Promise<unknown>): HTMLElement {
  const sending = pending.get(field);
  if (sending) return sending;
  ctx.store.dropArrived(field, thread());
  const area = el("textarea", { "data-de-field": field, placeholder, rows: "1", oninput: () => ctx.store.setDraft(field, area.value, "") });
  area.value = ctx.store.draft(field)?.text ?? "";
  const go = async () => {
    const text = area.value;
    if (!text.trim() || button.disabled) return;
    button.disabled = true;
    pending.set(field, box);
    try {
      ctx.store.setDraft(field, text, "");
      ctx.store.markSent(field, thread().map((m) => m.msgId));
      if (await ctx.store.saving(field, send(text))) ctx.store.accepted(field, text);
      else ctx.store.dropArrived(field, thread()); // the answer was lost, the message may be there
      if (area.value === text && !ctx.store.draft(field)) area.value = "";
    } finally { pending.delete(field); button.disabled = false; ctx.showUnsaved(); }
  };
  const button = el("button", { type: "button", class: "de-send", text: "Send", onclick: () => void go() });
  area.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(); } });
  const box = el("div", { class: "de-sendbox" }, area, button);
  return box;
}

/**
 * Asks before a delete that takes more than it shows. An in-page dialog: a native confirm() would block the deck page.
 * Cancel has the focus, so Enter does not delete; Esc cancels too.
 */
export function confirmBox(message: string, ok: string): Promise<boolean> {
  return new Promise((resolve) => {
    const d = guard(el("dialog", { class: "deck-editor-ui de-dialog de-confirm", role: "alertdialog", "aria-label": "Confirm delete" },
      el("p", { text: message }),
      el("div", { class: "de-actions" },
        el("button", { type: "button", text: "Cancel", onclick: () => d.close("") }),
        el("button", { type: "button", class: "de-danger", text: ok, onclick: () => d.close("ok") }))));
    d.addEventListener("close", () => { resolve(d.returnValue === "ok"); d.remove(); });
    add(document.body, d);
    d.showModal();
    d.querySelector("button")!.focus();
  });
}

/** Deletes a chapter with every slide in it, once Daniel has seen how many. True when the deck has done it. */
export async function deleteChapter(ctx: Ctx, chapterId: string): Promise<boolean> {
  const c = ctx.api.state?.chapters.find((x) => x.chapterId === chapterId);
  if (!c) return false;
  const n = `${c.slides.length} slide${c.slides.length === 1 ? "" : "s"}`;
  const title = c.title || "(untitled chapter)";
  if (!(await confirmBox(`Delete the chapter "${title}" and its ${n}? Every slide in it goes with it. Undo in the overview brings them back.`, `Delete chapter and ${n}`))) return false;
  return !!(await ctx.api.post("slides", { op: "delete-chapter", chapterId }));
}

/** What `fill` put into each list. */
const filled = new WeakMap<HTMLElement, string>();
/** Builds the rows again only when `content` is not what `list` shows already; else a focused button would lose the focus. */
export function fill(list: HTMLElement, content: unknown, rows: () => HTMLElement[]): void {
  const now = JSON.stringify(content);
  if (filled.get(list) === now) return;
  filled.set(list, now);
  list.replaceChildren(...rows());
}

export function messageRow(ctx: Ctx, m: Msg): HTMLElement {
  const row = el("li", { class: "de-msg" },
    el("span", { class: "de-chip", "data-status": m.reverted ? "reverted" : m.status, text: statusText(m) }),
    el("span", { class: "de-text", text: m.text }));
  if (m.status === "queued") add(row, el("button", { type: "button", class: "de-link", text: "Cancel", onclick: (e) => void once(`cancel:${m.msgId}`, e, () => ctx.api.post("cancel", { msgId: m.msgId })) }));
  if (m.canRevert) add(row, el("button", { type: "button", class: "de-link", text: "Revert", title: "Takes back this message's changes. Cannot be undone.", onclick: (e) => void once(`revert:${m.msgId}`, e, () => ctx.api.post("revert", { msgId: m.msgId })) }));
  if (m.reason) add(row, el("p", { class: "de-reply", text: m.reason }));
  for (const r of m.replies) add(row, el("p", { class: "de-reply", text: r }));
  return row;
}
