import "./editor.css";
import { Api } from "./api";
import { Dialog } from "./dialog";
import { add, el, guard, typing, type Ctx } from "./dom";
import { Overview } from "./overview";
import { Store } from "./store";
import { deckKey, inserted, needsIds, sentDrafts } from "./view";

const key = deckKey(location.pathname);
const deckEl = document.getElementById("deck");
if (key && deckEl && !new URLSearchParams(location.search).has("presenter")) start(key, deckEl);

function start(key: string, deck: HTMLElement): void {
  const store = new Store(key, sessionStorage);
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const slides = Array.from(deck.querySelectorAll<HTMLElement>("[data-slide]"));
  /** The hash stays behind when the presenter window changes the slide; it counts only before the deck shows its first one. */
  const current = () => {
    const shown = slides.findIndex((s) => s.classList.contains("is-active"));
    return shown >= 0 ? shown : Math.min(slides.length, Math.max(1, Number(location.hash.slice(1)) || 1)) - 1;
  };
  const active = () => store.data.enabled && !document.fullscreenElement;

  // --- Back to where the page was before the reload ---
  let restoring = nav?.type === "reload";
  if (restoring) {
    const i = slides.findIndex((s) => s.dataset.slideId && s.dataset.slideId === store.data.slideId);
    if (i >= 0) {
      location.hash = `#${i + 1}`;
      // The deck follows the hash a moment later, and `current()` must be right until then.
      slides.forEach((s, k) => s.classList.toggle("is-active", k === i));
    }
    if (store.data.overview) document.body.classList.add("deck-overview");
  } else store.save({ overview: false, dialog: undefined, focus: undefined, insert: undefined, scroll: 0 });

  // Keys typed into a field just before the reload must not become shortcuts.
  const swallow = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const typed = () => document.removeEventListener("keydown", swallow, true);
  if (restoring && active() && store.data.focus) document.addEventListener("keydown", swallow, true);
  setTimeout(typed, 3000);

  // --- UI ---
  // One line in the dialog and one in the overview's bar.
  const errorLines = [0, 1].map(() => el("p", { class: "de-error", role: "alert", hidden: true }));
  /** An error that came while neither was there to show it is still there when the dialog opens. */
  let unseen = false;
  const error = (m: string) => {
    for (const e of errorLines) { e.textContent = m; e.hidden = !m; }
    unseen = !!m && !dialog.root.open && !overview.mounted;
  };
  const isOverview = () => document.body.classList.contains("deck-overview");
  const busy = () => !!dialog.openId || isOverview();
  let checked = false;
  const api = new Api(key, {
    onError: error,
    onState: (s) => {
      // Answers that a reload cut off. Before any field is built, or while none is open: open fields look after their own drafts.
      if (!checked || !busy()) for (const f of sentDrafts(s, store.data.drafts, (x) => store.isSaving(x)).arrived) store.drop(f);
      checked = true;
      if (dialog.openId === "?" && !needsIds(s)) {
        const id = s.chapters.flatMap((c) => c.slides)[current()]?.id;
        if (id) dialog.open(id);
      }
      dialog.update(s);
      overview.update(s);
      showUnsaved();
      restore();
    },
  });
  const ctx: Ctx = { api, store, active, error, showUnsaved, openDialog };
  function openDialog(id: string): void {
    if (!active()) return; // it would be invisible and block every click
    if (!unseen) error("");
    unseen = false;
    dialog.open(id);
    if (!api.state) void api.refresh();
  }
  const dialog = new Dialog(ctx, errorLines[0]);
  const overview = new Overview(ctx, deck, errorLines[1]);

  const openHere = () => {
    ctx.openDialog(slides[current()]?.dataset.slideId ?? "?");
    void api.poll();
  };
  const hud = guard(el("button", { id: "de-open", type: "button", class: "deck-editor-ui de-hud", title: "Edit slide", "aria-label": "Edit slide", text: "✎", onclick: openHere, onmouseenter: () => showUnsaved(), onfocus: () => showUnsaved() }), "shortcuts");
  /** Marks the button while the deck does not have a text that went out. Nothing is known before the first state. */
  function showUnsaved(): void {
    if (!api.state) return;
    const unsaved = sentDrafts(api.state, store.data.drafts, (f) => store.isSaving(f)).unsaved.map((u) => u.slide);
    const others = [...new Set(unsaved)].filter((n) => n !== undefined && n !== current() + 1);
    const places = [...(others.length ? [`on slide ${others.join(", ")}`] : []), ...(unsaved.includes(undefined) ? ["in the overview"] : [])];
    const where = places.length ? ` It is ${places.join(" and ")}.` : "";
    // The first state after a reload can be older than a save that was still under way, so look once more.
    if (unsaved.length && !hud.classList.contains("de-unsaved")) setTimeout(() => { if (active() && !busy()) void api.poll(); }, 4000);
    const title = unsaved.length ? `Some text was not saved. Open the editor to save it again.${where}` : "Edit slide";
    hud.classList.toggle("de-unsaved", unsaved.length > 0);
    hud.title = title;
    hud.setAttribute("aria-label", title);
  }
  document.getElementById("deck-presenter-btn")?.insertAdjacentElement("beforebegin", hud);
  const help = document.querySelector("#deck-help-dialog dl");
  if (help) add(help, el("dt", { class: "font-mono text-zinc-400", text: "E" }), el("dd", { text: "Deck editor on / off (dev)" }));

  function apply(): void {
    document.body.classList.toggle("de-on", active());
    if (!active() && dialog.root.open) dialog.close();
    if (!active() || !isOverview()) overview.hide();
    else if (!overview.mounted) { overview.show(); void api.refresh(); }
    // Texts that went out before a reload: ask the deck whether it has them.
    if (active() && !api.state && Object.values(store.data.drafts).some((d) => d.sent)) void api.poll();
  }
  document.addEventListener("fullscreenchange", apply);
  let was = isOverview();
  new MutationObserver(() => { if (isOverview() !== was) { was = !was; apply(); } }).observe(document.body, { attributeFilter: ["class"] });
  // A rebuilt list or field drops the focus to <body>, outside the dialog's own guard. Esc still closes the dialog.
  document.addEventListener("keydown", (e) => {
    if (dialog.root.open && !dialog.root.contains(e.target as Node) && !(e.target as Element).closest?.(".de-confirm")) e.stopImmediatePropagation();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.repeat || typing(e.target) || e.altKey) return; // text fields keep their own Ctrl+Z
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) { // no undo while the dialog hides the Undo button and its label
      if (k === "z" && !e.shiftKey && active() && isOverview() && !dialog.root.open) { e.preventDefault(); void overview.undoLast(); }
      return;
    }
    if (k === "e") { store.save({ enabled: !store.data.enabled }); apply(); }
  });

  function restore(): void {
    if (!restoring) return;
    restoring = false;
    const { focus, scroll } = store.data;
    deck.scrollTop = scroll;
    if (store.data.insert && api.state) {
      const id = inserted(api.state, store.data.insert);
      store.save({ insert: undefined });
      if (id) { typed(); ctx.openDialog(id); return; }
    }
    const f = focus && document.querySelector<HTMLTextAreaElement>(`[data-de-field="${focus.field}"]`);
    if (f) { f.focus(); f.setSelectionRange(focus.start, focus.end); }
    typed();
  }

  // A reload can come before the last one was restored; then only the slide is written, the rest is still right.
  addEventListener("pagehide", () => {
    store.save({ slideId: slides[current()]?.dataset.slideId });
    if (restoring) return;
    const f = document.activeElement as HTMLTextAreaElement | null;
    const field = f?.dataset?.deField;
    store.save({
      overview: document.body.classList.contains("deck-overview"), scroll: deck.scrollTop,
      focus: field ? { field, start: f!.selectionStart ?? 0, end: f!.selectionEnd ?? 0 } : undefined,
    });
  });

  apply(); // mounts a restored overview and reads the state for it, or for texts that went out
  if (active() && restoring && store.data.dialog) dialog.open(store.data.dialog);
  if (dialog.openId && !overview.mounted) void api.refresh();
  if (!dialog.openId && !overview.mounted) { // nothing to restore; else restore() ends it with the first state
    restoring = false;
    store.save({ insert: undefined }); // else a much later reload would open its slide
  }
  setInterval(() => { if (active() && !document.hidden && busy()) void api.poll(); }, 3000);
}
