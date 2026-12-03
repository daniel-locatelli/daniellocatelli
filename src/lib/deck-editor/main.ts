import "./editor.css";
import { Api } from "./api";
import { Dialog } from "./dialog";
import { add, el, guard, typing, type Ctx } from "./dom";
import { Store } from "./store";
import { deckKey, inserted, needsIds } from "./view";

const key = deckKey(location.pathname);
const deckEl = document.getElementById("deck");
if (key && deckEl && !new URLSearchParams(location.search).has("presenter")) start(key, deckEl);

function start(key: string, deck: HTMLElement): void {
  const store = new Store(key, sessionStorage);
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const slides = Array.from(deck.querySelectorAll<HTMLElement>("[data-slide]"));
  const current = () => Math.min(slides.length, Math.max(1, Number(location.hash.slice(1)) || 1)) - 1;
  const active = () => store.data.enabled && !document.fullscreenElement;

  // --- Back to where the page was before the reload ---
  let restoring = nav?.type === "reload";
  if (restoring) {
    const i = slides.findIndex((s) => s.dataset.slideId && s.dataset.slideId === store.data.slideId);
    if (i >= 0) location.hash = `#${i + 1}`;
    if (store.data.overview) document.body.classList.add("deck-overview");
  } else store.save({ overview: false, dialog: undefined, focus: undefined, insert: undefined, scroll: 0 });

  // Keys typed into a field just before the reload must not become shortcuts.
  const swallow = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const typed = () => document.removeEventListener("keydown", swallow, true);
  if (restoring && active() && store.data.focus) document.addEventListener("keydown", swallow, true);
  setTimeout(typed, 3000);

  // --- UI ---
  const errorLine = el("p", { class: "de-error", role: "alert", hidden: true });
  const error = (m: string) => { errorLine.textContent = m; errorLine.hidden = !m; };
  const api = new Api(key, {
    onError: error,
    onState: (s) => {
      if (dialog.openId === "?" && !needsIds(s)) {
        const id = s.chapters.flatMap((c) => c.slides)[current()]?.id;
        if (id) dialog.open(id);
      }
      dialog.update(s);
      restore();
    },
  });
  const ctx: Ctx = { api, store, active, error, openDialog: (id) => { error(""); dialog.open(id); if (!api.state) void api.refresh(); } };
  const dialog = new Dialog(ctx, errorLine);

  const openHere = () => {
    ctx.openDialog(slides[current()]?.dataset.slideId ?? "?");
    void api.poll();
  };
  const hud = guard(el("button", { id: "de-open", type: "button", class: "deck-editor-ui de-hud", title: "Edit slide", "aria-label": "Edit slide", text: "✎", onclick: openHere }), "shortcuts");
  document.getElementById("deck-presenter-btn")?.insertAdjacentElement("beforebegin", hud);
  const help = document.querySelector("#deck-help-dialog dl");
  if (help) add(help, el("dt", { class: "font-mono text-zinc-400", text: "E" }), el("dd", { text: "Deck editor on / off (dev)" }));

  function apply(): void {
    document.body.classList.toggle("de-on", active());
    if (!active() && dialog.root.open) dialog.close();
  }
  document.addEventListener("fullscreenchange", apply);
  document.addEventListener("keydown", (e) => {
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.toLowerCase() === "e") { store.save({ enabled: !store.data.enabled }); apply(); }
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

  apply();
  if (active() && restoring && store.data.dialog) dialog.open(store.data.dialog);
  if (active() && (dialog.openId || store.data.overview)) void api.refresh();
  else restoring = false;
  const busy = () => !!dialog.openId || document.body.classList.contains("deck-overview");
  setInterval(() => { if (active() && !document.hidden && busy()) void api.poll(); }, 3000);
}
