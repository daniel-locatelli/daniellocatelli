import type { DeckState } from "../deck/actions";
import { add, deleteChapter, el, fill, guard, messageRow, once, sendBox, type Ctx } from "./dom";
import { chaptersOf, find, FRONT, lf, needsIds, thread, type Slide } from "./view";

/** `id`: its slide. `again`: the button for a save that failed. */
interface SavedField { area: HTMLTextAreaElement; again: HTMLElement; field: string; id: string; op: "notes" | "prompt"; server: string }

export class Dialog {
  readonly root: HTMLDialogElement;
  /** A slide id, or "?" for the current slide of a deck without ids. */
  openId: string | undefined;
  private built: string | undefined;
  private fields: SavedField[] = [];
  private body = el("div", { class: "de-body" });
  private list = el("ul", { class: "de-thread" });
  private title = el("span", { class: "de-pos" });
  private select = el("select", { "aria-label": "Chapter", onchange: () => void this.move() });
  private back = el("button", { type: "button", text: "‹", "aria-label": "Previous slide", onclick: () => this.step(-1) });
  private next = el("button", { type: "button", text: "›", "aria-label": "Next slide", onclick: () => this.step(1) });
  private dropChapter = el("button", { type: "button", class: "de-del", text: "Delete chapter", title: "Deletes this slide's chapter and all its slides",
    onclick: (e) => void once("dialog-delete-chapter", e, () => this.deleteChapter()) });
  private actions = el("div", { class: "de-actions" },
    el("button", { type: "button", class: "de-del", text: "Delete slide", title: "Undo in the overview brings it back", onclick: (e) => void once("dialog-delete", e, () => this.deleteSlide()) }),
    el("button", { type: "button", text: "New chapter", title: "Adds a chapter with one blank slide at the end of the deck", onclick: (e) => void once("new-chapter", e, () => this.newChapter()) }),
    this.dropChapter);

  constructor(private ctx: Ctx, errorLine: HTMLElement) {
    this.root = guard(el("dialog", { class: "deck-editor-ui de-dialog", "aria-label": "Slide editor" },
      el("header", {},
        this.back, this.title, this.next, this.select,
        el("button", { type: "button", class: "de-close", text: "×", "aria-label": "Close", onclick: () => this.close() })),
      errorLine, this.body, this.actions));
    // Esc closes the dialog natively, without a blur that can be relied on.
    this.root.addEventListener("cancel", () => this.flush());
    this.root.addEventListener("close", () => {
      if (this.root.open) return; // opened again before this event came
      this.flush();
      this.openId = undefined; this.built = undefined;
      ctx.store.save({ dialog: undefined, focus: undefined });
      ctx.showUnsaved();
    });
    add(document.body, this.root);
  }

  open(id: string): void {
    if (this.openId && this.openId !== id) this.flush();
    this.openId = id;
    show(id);
    this.built = undefined;
    this.ctx.store.save({ dialog: id });
    if (!this.root.open) this.root.showModal();
    if (this.ctx.api.state) this.update(this.ctx.api.state);
    else { this.slideControls(false); this.body.replaceChildren(el("p", { text: "Reading the deck…" })); }
  }
  /** The header's controls mean something only while a slide is shown. */
  private slideControls(on: boolean): void { for (const e of [this.back, this.title, this.next, this.select, this.actions]) e.hidden = !on; }
  close(): void { this.flush(); this.root.close(); }

  /** Called with every new state. Fields are built once per slide and mode, so typing is never disturbed. */
  update(s: DeckState): void {
    if (!this.openId) return;
    if (needsIds(s)) {
      this.slideControls(false);
      if (this.built !== "setup") this.body.replaceChildren(setUp(this.ctx));
      this.built = "setup";
      return;
    }
    const at = find(s, this.openId);
    if (!at) {
      if (this.built !== "gone") this.gone(this.openId);
      this.built = "gone";
      return;
    }
    this.slideControls(true);
    this.title.textContent = `Slide ${at.slide.index + 1} of ${at.ids.length}`;
    this.dropChapter.hidden = at.chapter.chapterId === FRONT;
    if (!this.select.matches(":focus")) {
      this.select.replaceChildren(...chaptersOf(s).map((c) => el("option", { value: c.chapterId, text: c.title || "(untitled chapter)" })));
      this.select.value = at.chapter.chapterId;
    }
    const mode = `${this.openId} ${at.chapter.live}`;
    if (this.built !== mode) { this.build(at.chapter.live, at.slide); this.built = mode; }
    for (const f of this.fields) this.sync(f, (f.op === "notes" ? at.slide.notes : at.slide.prompt) ?? "");
    const messages = thread(s, this.openId);
    fill(this.list, messages, () => messages.map((m) => messageRow(this.ctx, m)));
  }

  /** The slide was deleted: what was typed for it can still be copied. */
  private gone(id: string): void {
    const texts = [`input:${id}`, `notes:${id}`].flatMap((f) => this.ctx.store.draft(f)?.text || []);
    this.fields = [];
    this.slideControls(false);
    this.body.replaceChildren(el("p", { text: "This slide is not in the deck any more." }),
      ...texts.map((t) => el("textarea", { readonly: true, rows: "5", "aria-label": "Text that was not saved", text: t })));
  }

  /** Saves what was typed, each text once. The text of a failed save stays in the field and in the store. */
  flush(): void {
    for (const f of this.fields) {
      const d = this.ctx.store.draft(f.field);
      if (d && !d.sent) void this.save(f, d.text);
    }
  }
  private async save(f: SavedField, text: string): Promise<void> {
    const { store, api } = this.ctx;
    // While a save is on its way the deck's text is about to change, so an equal text must go out too.
    if (text === f.server && !store.isSaving(f.field)) return store.accepted(f.field, text);
    store.markSent(f.field);
    f.again.hidden = true;
    const ok = await store.saving(f.field, api.post("slides", { op: f.op, id: f.id, text }));
    if (ok) store.accepted(f.field, text);
    // The dialog may have built the field again since; `f.server` of the old one is out of date.
    const now = this.fields.find((x) => x.field === f.field);
    if (now) this.sync(now, ok && !ok.state ? text : now.server); // no state: saved, but the deck could not be read back
    this.ctx.showUnsaved();
  }

  private build(live: boolean, slide: Slide): void {
    const { ctx } = this;
    const id = this.openId!;
    this.fields = [];
    const saved = (op: SavedField["op"], field: string, placeholder: string) => {
      const area = el("textarea", { "data-de-field": field, placeholder, rows: op === "notes" ? "6" : "5", "aria-label": op === "notes" ? "Speaker notes" : "Draft prompt",
        oninput: () => { ctx.store.setDraft(field, area.value, f.server); again.hidden = true; }, onblur: () => this.flush() });
      const again = el("button", { type: "button", class: "de-link", text: "Save again", hidden: true, onclick: () => void this.save(f, area.value) });
      const f: SavedField = { area, again, field, id, op, server: lf(slide[op] ?? "") }; // right from the start: replacing a focused field saves at once
      this.fields.push(f);
      return el("div", {}, area, again);
    };
    const input = `input:${id}`;
    const box = live
      ? sendBox(ctx, input, "Message to Claude about this slide (Ctrl+Enter sends)", () => thread(ctx.api.state!, id), (text) => ctx.api.post("message", { kind: "slide", id, text }))
      : saved("prompt", input, "Draft prompt: what should be on this slide? Saved when you leave the field.");
    this.body.replaceChildren(this.list,
      ...(live && slide.prompt ? [el("p", { class: "de-hint", text: "This slide still has a draft prompt; it goes out with Send in the overview." })] : []),
      box, el("div", { class: "de-label" }, "Speaker notes", saved("notes", `notes:${id}`, "Saved when you leave the field")));
    for (const area of this.body.querySelectorAll<HTMLTextAreaElement>("textarea[data-de-field]")) keepHeight(area);
  }

  /** Shows the draft, or the deck's text when nobody typed here, also in a field that only has the focus. */
  private sync(f: SavedField, server: string): void {
    f.server = lf(server);
    const now = this.ctx.store.field(f.field, server);
    if (f.area.value !== now.text) f.area.value = now.text;
    f.again.hidden = !now.dirty || this.ctx.store.isSaving(f.field) || !this.ctx.store.draft(f.field)?.sent;
    f.area.title = now.stale ? "The deck's text changed since you began typing; leaving this field replaces it." : "";
    f.area.classList.toggle("de-stale", now.stale);
  }

  private step(by: number): void {
    const at = this.openId && this.ctx.api.state ? find(this.ctx.api.state, this.openId) : undefined;
    const id = at?.ids[at.slide.index + by];
    if (id) this.open(id);
  }
  /** The dialog goes on with the slide behind it, or the one before when it was the last. */
  private async deleteSlide(): Promise<void> {
    const at = this.openId && this.ctx.api.state ? find(this.ctx.api.state, this.openId) : undefined;
    if (!at) return;
    const id = this.openId!;
    const neighbour = at.ids[at.slide.index + 1] ?? at.ids[at.slide.index - 1];
    if (await this.ctx.api.post("slides", { op: "delete", id })) { if (neighbour) this.open(neighbour); else this.close(); }
  }
  private async deleteChapter(): Promise<void> {
    const at = this.openId && this.ctx.api.state ? find(this.ctx.api.state, this.openId) : undefined;
    if (!at) return;
    const own = new Set(at.chapter.slides.map((x) => x.id));
    const first = at.ids.findIndex((x) => own.has(x));
    const neighbour = at.ids[first + own.size] ?? at.ids[first - 1];
    this.flush();
    if (await deleteChapter(this.ctx, at.chapter.chapterId)) { if (neighbour) this.open(neighbour); else this.close(); }
  }
  private async newChapter(): Promise<void> {
    this.flush();
    const r = await this.ctx.api.post("slides", { op: "new-chapter", title: "New chapter" });
    if (r?.id) this.open(r.id as string);
  }
  private async move(): Promise<void> {
    const id = this.openId!;
    this.flush();
    const chapterId = this.select.value;
    this.select.blur();
    await this.ctx.api.post("slides", { op: "move", id, chapterId });
  }
}

/** Shows the slide behind the dialog; the deck follows its hash. A slide not rendered yet stays where it is. */
function show(id: string): void {
  const k = Array.from(document.querySelectorAll<HTMLElement>("#deck [data-slide]")).findIndex((x) => x.dataset.slideId === id);
  const hash = `#${k + 1}`;
  if (k < 0 || location.hash === hash) return;
  history.replaceState(null, "", hash); // like the deck's own steps: no history entry per slide
  dispatchEvent(new HashChangeEvent("hashchange"));
}

/**
 * The fields are built again for every slide, so a height Daniel dragged would be lost on the next one.
 * One height per kind of field (`notes`, `input`), kept across slides, decks and reloads.
 */
const HEIGHTS = "deck-editor:heights";
const heights = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(HEIGHTS) ?? "{}"); } catch { return {}; } };
const sizer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver((entries) => {
  const all = heights();
  let changed = false;
  for (const { target } of entries) {
    const area = target as HTMLTextAreaElement;
    const kind = area.dataset.deField?.split(":")[0];
    // Only a drag sets an inline height; the first layout of a field does not.
    if (!kind || !area.isConnected || !area.style.height || all[kind] === area.style.height) continue;
    all[kind] = area.style.height;
    changed = true;
  }
  if (changed) try { localStorage.setItem(HEIGHTS, JSON.stringify(all)); } catch { /* the height is only a comfort */ }
});
function keepHeight(area: HTMLTextAreaElement): void {
  const h = heights()[area.dataset.deField?.split(":")[0] ?? ""];
  if (h) area.style.height = h;
  sizer?.observe(area);
}

/** No id, no editing: the ids are written into deck.mdx only when Daniel asks for it. */
export const setUp = (ctx: Ctx): HTMLElement => el("div", { class: "de-setup" },
  el("p", { text: "This deck has no slide ids yet. Setting it up writes an id onto every slide and chapter in deck.mdx; the slides look the same." }),
  el("button", { type: "button", text: "Set up for editing", onclick: (e) => void once("stamp", e, () => ctx.api.post("slides", { op: "stamp" })) }));
