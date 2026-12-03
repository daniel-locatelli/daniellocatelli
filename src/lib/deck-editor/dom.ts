import type { Api } from "./api";
import type { Store } from "./store";
import { statusText, type Msg } from "./view";

export interface Ctx { api: Api; store: Store; active(): boolean; openDialog(id: string): void; error(message: string): void }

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

/** A textarea with a Send button; the text is kept in the store until the server has it. `thread`: the messages it adds to. */
export function sendBox(ctx: Ctx, field: string, placeholder: string, thread: () => Msg[], send: (text: string) => Promise<unknown>): HTMLElement {
  ctx.store.dropArrived(field, thread());
  const area = el("textarea", { "data-de-field": field, placeholder, rows: "1", oninput: () => ctx.store.setDraft(field, area.value, "") });
  area.value = ctx.store.draft(field)?.text ?? "";
  const go = async () => {
    const text = area.value;
    if (!text.trim() || button.disabled) return;
    button.disabled = true;
    try {
      ctx.store.setDraft(field, text, "");
      ctx.store.markSent(field, thread().map((m) => m.msgId));
      if (await send(text)) ctx.store.accepted(field, text);
      else ctx.store.dropArrived(field, thread()); // the answer was lost, the message may be there
      if (area.value === text && !ctx.store.draft(field)) area.value = "";
    } finally { button.disabled = false; }
  };
  const button = el("button", { type: "button", class: "de-send", text: "Send", onclick: () => void go() });
  area.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(); } });
  return el("div", { class: "de-sendbox" }, area, button);
}

export function messageRow(ctx: Ctx, m: Msg): HTMLElement {
  const row = el("li", { class: "de-msg" },
    el("span", { class: "de-chip", "data-status": m.reverted ? "reverted" : m.status, text: statusText(m) }),
    el("span", { class: "de-text", text: m.text }));
  if (m.status === "queued") add(row, el("button", { type: "button", class: "de-link", text: "Cancel", onclick: () => void ctx.api.post("cancel", { msgId: m.msgId }) }));
  if (m.canRevert) add(row, el("button", { type: "button", class: "de-link", text: "Revert", title: "Takes back this message's changes. Cannot be undone.", onclick: () => void ctx.api.post("revert", { msgId: m.msgId }) }));
  if (m.reason) add(row, el("p", { class: "de-reply", text: m.reason }));
  for (const r of m.replies) add(row, el("p", { class: "de-reply", text: r }));
  return row;
}
