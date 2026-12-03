import type { DeckState } from "../deck/actions";
import { setUp } from "./dialog";
import { add, el, fill, guard, messageRow, sendBox, type Ctx } from "./dom";
import * as V from "./view";

interface Head { root: HTMLElement; title: HTMLInputElement; count: HTMLElement; send: HTMLButtonElement; talk: HTMLElement; log: HTMLElement }

/**
 * Chapter rows, tile controls and add tiles in the overview grid. The DOM order of the slides never changes (decks use
 * nth-of-type and markers between slides, and the layout's script holds the slides in that order): CSS `order` places them.
 */
export class Overview {
  mounted = false;
  private slides: Map<string, HTMLElement>;
  private tiles = new Map<string, HTMLElement>();
  private ghosts = new Map<string, HTMLElement>();
  private heads = new Map<string, Head>();
  private adds = new Map<string, HTMLElement>();
  private bar = guard(el("div", { class: "deck-editor-ui de-bar" }), "shortcuts");
  private built: "setup" | "waiting" | "ready" | undefined;
  /** This page was rendered without ids: its slides cannot be matched to the state before the reload. */
  private unmatched = false;
  private undoing = false;
  /** Inserts, new chapters and deletes under way: a second click before the answer would do it twice. */
  private running = new Set<string>();
  private undo = el("button", { type: "button", onclick: () => void this.undoLast() });
  private approve = el("button", { type: "button", text: "Approve style", onclick: () => void this.ctx.api.post("approve-style", {}) });
  private quiet = el("span", { class: "de-hint", text: "No Claude is listening: messages wait until a session watches this deck." });
  private deckLog = el("ul", { class: "de-thread" });

  constructor(private ctx: Ctx, private deck: HTMLElement, private errorLine: HTMLElement) {
    this.slides = new Map(Array.from(deck.querySelectorAll<HTMLElement>("[data-slide]")).filter((s) => s.dataset.slideId).map((s) => [s.dataset.slideId!, s]));
  }

  show(): void {
    if (this.mounted) return;
    this.mounted = true;
    add(this.deck, this.bar);
    if (this.ctx.api.state) this.update(this.ctx.api.state);
  }
  hide(): void {
    if (!this.mounted) return;
    this.mounted = false;
    this.built = undefined;
    for (const s of this.deck.querySelectorAll<HTMLElement>("[data-slide]")) { s.style.removeProperty("order"); s.classList.remove("de-gone"); }
    for (const e of this.deck.querySelectorAll(".deck-editor-ui")) e.remove();
    for (const m of [this.tiles, this.ghosts, this.heads, this.adds]) m.clear();
  }
  /** Takes back the edit the button names. Pressed again before the answer, it does nothing. */
  async undoLast(): Promise<void> {
    const changeId = this.ctx.api.state?.undoId;
    if (!changeId || this.undoing) return;
    this.undoing = true;
    try { if (await this.ctx.api.post("undo", { changeId })) this.ctx.error(""); } finally { this.undoing = false; }
  }

  update(s: DeckState): void {
    const bare = V.needsIds(s);
    if (bare) this.unmatched = true; // also while the overview is closed: the dialog can write the ids too
    if (!this.mounted) return;
    if (bare) {
      if (this.built !== "setup") this.bar.replaceChildren(this.errorLine, setUp(this.ctx));
      this.built = "setup";
      return;
    }
    if (this.unmatched) {
      if (this.built !== "waiting") this.bar.replaceChildren(this.errorLine, el("p", { text: "The ids are written. The page reloads in a moment." }),
        el("button", { type: "button", text: "Reload now", onclick: () => location.reload() }));
      this.built = "waiting";
      return;
    }
    if (this.built !== "ready") this.buildBar();
    this.built = "ready";
    this.undo.textContent = s.undo ? `Undo: ${s.undo}` : "Undo";
    this.undo.disabled = !s.undo;
    this.approve.hidden = s.style !== "new" || s.styleApproved || !s.chapters.some((c) => c.live);
    this.quiet.hidden = s.listening;
    const about = V.deckMessages(s);
    fill(this.deckLog, about, () => about.map((m) => messageRow(this.ctx, m)));

    const items = V.layout(s);
    const ids = new Set(items.flatMap((i) => (i.kind === "slide" ? [i.id] : [])));
    const chapters = new Set(s.chapters.map((c) => c.chapterId).concat(V.FRONT));
    for (const [id, e] of this.slides) e.classList.toggle("de-gone", !ids.has(id));
    this.prune(this.ghosts, ids, (e) => e.remove());
    this.prune(this.adds, chapters, (e) => e.remove());
    this.prune(this.heads, chapters, (h) => h.root.remove());
    items.forEach((item, k) => {
      const e = item.kind === "slide" ? this.slide(s, item.id) : item.kind === "head" ? this.head(s, item.chapterId) : this.add(item.chapterId);
      e.style.order = String(k + 1);
    });
  }

  private prune<T>(map: Map<string, T>, keep: Set<string>, remove: (v: T) => void): void {
    for (const [k, v] of map) if (!keep.has(k)) { remove(v); map.delete(k); }
  }

  private buildBar(): void {
    const { ctx } = this;
    this.bar.replaceChildren(this.undo,
      el("button", { type: "button", text: "New chapter", onclick: (e) => void this.once("new-chapter", e, () => ctx.api.post("slides", { op: "new-chapter", title: "New chapter" })) }),
      this.approve, this.quiet, this.errorLine,
      sendBox(ctx, "deck:all", "Message about the whole deck, for example its style", () => V.deckMessages(ctx.api.state!), (text) => ctx.api.post("message", { kind: "deck", text })), this.deckLog);
  }

  private head(s: DeckState, id: string): HTMLElement {
    const { ctx } = this;
    const c = V.chaptersOf(s).find((x) => x.chapterId === id)!;
    const own = V.chapterMessages(s, id);
    let h = this.heads.get(id);
    if (!h) {
      const title = el("input", { "aria-label": "Chapter title", "data-de-field": `title:${id}`, readonly: id === V.FRONT,
        oninput: () => ctx.store.setDraft(`title:${id}`, title.value, this.titleOf(id)), onblur: () => void this.rename(id) });
      title.addEventListener("keydown", (e) => { if (e.key === "Enter") title.blur(); });
      const count = el("span", { class: "de-count" });
      const send = el("button", { type: "button", onclick: () => void ctx.api.post("send-chapter", { chapterId: id }) });
      const talk = sendBox(ctx, `chapter:${id}`, "Message about this chapter", () => V.chapterThread(ctx.api.state!, id), (text) => ctx.api.post("message", { kind: "chapter", chapterId: id, text }));
      const log = el("ul", { class: "de-thread" });
      const root = guard(el("div", { class: "deck-editor-ui de-head", "data-chapter": id }, title, count, send, talk, log), "shortcuts");
      this.droppable(root, () => V.dropOnHead(ctx.api.state!, id));
      add(this.deck, root);
      h = { root, title, count, send, talk, log };
      this.heads.set(id, h);
    }
    const typed = ctx.store.field(`title:${id}`, c.title);
    if (h.title.value !== typed.text) h.title.value = typed.text;
    h.title.classList.toggle("de-stale", typed.dirty);
    const drafts = c.slides.filter((x) => x.draft).length;
    const by = (status: string) => own.filter((m) => m.status === status).length;
    h.count.textContent = [
      `${c.slides.length} slide${c.slides.length === 1 ? "" : "s"}`,
      ...(drafts ? [`${drafts} draft${drafts === 1 ? "" : "s"}`] : []),
      ...["queued", "working", "done", "failed"].flatMap((st) => (by(st) ? [`${by(st)} ${st}`] : [])),
    ].join(" · ");
    h.send.textContent = c.live ? `Send ${drafts} more` : "Send chapter";
    h.send.hidden = c.live && !drafts;
    h.send.disabled = !drafts || V.pilotBlocked(s, id);
    h.send.title = V.pilotBlocked(s, id) ? "Approve the style of the first chapter before sending another one" : "";
    h.talk.hidden = !c.live;
    const about = V.chapterThread(s, id);
    const replies = (s.chapterReplies[id] ?? []).slice(-1);
    fill(h.log, [about, replies], () => [...about.map((m) => messageRow(ctx, m)), ...replies.map((r) => el("li", { class: "de-reply", text: r }))]);
    return h.root;
  }
  /** On leaving the field, and not on `change`: after a reload the typed text is put back by script, which fires no `change`. */
  private async rename(id: string): Promise<void> {
    const { store, api } = this.ctx;
    const field = `title:${id}`;
    const d = store.draft(field);
    if (!d || d.sent) return;
    const title = d.text;
    if (title === this.titleOf(id) && !store.isSaving(field)) store.drop(field);
    else {
      store.markSent(field);
      if (await store.saving(field, api.post("slides", { op: "rename-chapter", chapterId: id, title }))) store.accepted(field, title);
    }
    if (api.state) this.update(api.state); // a refused title stays, marked, until it is typed again
    this.ctx.showUnsaved();
  }
  private titleOf(id: string): string { return this.ctx.api.state?.chapters.find((c) => c.chapterId === id)?.title ?? ""; }

  private add(chapterId: string): HTMLElement {
    let e = this.adds.get(chapterId);
    if (!e) {
      e = guard(el("button", { type: "button", class: "deck-editor-ui de-add", "data-chapter": chapterId, "aria-label": "Add slide", text: "+", onclick: (x) => void this.once("insert", x, () => this.insert(chapterId)) }), "shortcuts");
      this.droppable(e, () => ({ chapterId, beforeId: undefined }));
      add(this.deck, e);
      this.adds.set(chapterId, e);
    }
    return e;
  }
  private async insert(chapterId: string): Promise<void> {
    const { api, store } = this.ctx;
    const before = api.state!;
    const insert = { chapterId, known: V.idsOf(before, chapterId) };
    store.save({ insert });
    const r = await api.post("slides", { op: "insert", chapterId });
    // Without an answer the slide may be there all the same. When the state could not be read either, the record stays for a reload.
    const id = r ? (r.id as string) : V.inserted(api.state!, insert);
    if (r || api.state !== before) store.save({ insert: undefined });
    if (id) this.ctx.openDialog(id);
  }

  private slide(s: DeckState, id: string): HTMLElement {
    let host = this.slides.get(id) ?? this.ghosts.get(id);
    if (!host) { // in the deck file, not in this page yet
      host = el("div", { class: "deck-editor-ui de-ghost", "data-id": id }, el("span", { text: "Rendering…" }));
      add(this.deck, host);
      this.ghosts.set(id, host);
    }
    const at = host;
    let tile = this.tiles.get(id);
    if (!tile || tile.parentElement !== at) {
      tile = this.tile(id);
      add(at, tile);
      this.tiles.set(id, tile);
      if (!at.dataset.deDrop) { // the slide element outlives hide(), and its listeners with it
        at.dataset.deDrop = "1";
        this.droppable(at, (e) => { const b = at.getBoundingClientRect(); return V.dropOnSlide(this.ctx.api.state!, id, e.clientX > b.x + b.width / 2); });
      }
    }
    const last = V.thread(s, id).at(-1);
    const chip = tile.querySelector<HTMLElement>(".de-chip")!;
    chip.hidden = !last;
    if (last) { chip.textContent = V.statusText(last); chip.dataset.status = last.reverted ? "reverted" : last.status; }
    tile.querySelector<HTMLElement>(".de-dot")!.hidden = !V.find(s, id)!.slide.draft;
    return at;
  }
  private tile(id: string): HTMLElement {
    const grip = el("span", { class: "de-grip", draggable: "true", title: "Drag to move", text: "⠿",
      ondragstart: (e) => { const t = (e as DragEvent).dataTransfer!; t.setData("text/deck-slide", id); t.effectAllowed = "move"; } });
    return guard(el("div", { class: "deck-editor-ui de-tile" },
      el("span", { class: "de-dot", title: "Has a draft prompt", text: "●" }), el("span", { class: "de-chip" }), grip,
      el("button", { type: "button", "aria-label": "Edit slide", title: "Edit slide", text: "✎", onclick: () => this.ctx.openDialog(id) }),
      el("button", { type: "button", "aria-label": "Delete slide", title: "Delete slide (Undo brings it back)", text: "🗑", onclick: (e) => void this.once(`delete:${id}`, e, () => this.ctx.api.post("slides", { op: "delete", id })) })), "shortcuts");
  }

  /** Runs `work` unless the same work is under way; its button is disabled meanwhile. One insert at a time, in any chapter. */
  private async once(key: string, e: Event, work: () => Promise<unknown>): Promise<void> {
    if (this.running.has(key)) return;
    const button = e.currentTarget as HTMLButtonElement;
    this.running.add(key);
    button.disabled = true;
    try { await work(); } finally { this.running.delete(key); button.disabled = false; }
  }

  private droppable(e: HTMLElement, target: (e: DragEvent) => V.Target): void {
    const ours = (x: DragEvent) => this.mounted && !!x.dataTransfer?.types.includes("text/deck-slide");
    e.addEventListener("dragover", (x) => { if (ours(x)) { x.preventDefault(); e.classList.add("de-drop"); } });
    e.addEventListener("dragleave", () => e.classList.remove("de-drop"));
    e.addEventListener("drop", (x) => {
      e.classList.remove("de-drop");
      if (!ours(x)) return;
      x.preventDefault();
      const id = x.dataTransfer!.getData("text/deck-slide");
      const t = target(x);
      if (t.beforeId !== id) void this.ctx.api.post("slides", { op: "move", id, ...t });
    });
  }
}
