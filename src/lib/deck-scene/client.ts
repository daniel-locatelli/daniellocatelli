import type { DeckSceneDef } from "./types";
import { isGltfDef } from "./types";
import { parseSceneAttr, checkSceneRefs } from "./refs";
import type { SceneHandle } from "./runtime";

const defs = import.meta.glob<{ default: DeckSceneDef }>("/src/components/decks/*/scene.ts");

export function initDeckScene(): void {
  const deckEl = document.getElementById("deck");
  const slides = Array.from(document.querySelectorAll<HTMLElement>("#deck [data-slide]"));
  if (!deckEl || !slides.some((s) => s.dataset.scene)) return;

  const key = deckEl.dataset.deckKey ?? "";
  const loader = defs[`/src/components/decks/${key}/scene.ts`];
  if (!loader) {
    console.warn(`[deck-scene] deck '${key}' has scene slides but no src/components/decks/${key}/scene.ts`);
    return;
  }

  const container = document.createElement("div");
  container.id = "deck-scene";
  container.className = "is-hidden";
  container.setAttribute("aria-hidden", "true");
  const canvas = document.createElement("canvas");
  const labels = document.createElement("div");
  labels.className = "deck-scene-labels";
  // appendChild/insertBefore, not append/prepend: the Workers types that
  // `wrangler types` adds shadow the DOM signatures of those two.
  container.appendChild(canvas);
  container.appendChild(labels);

  let handle: SceneHandle | null = null;
  const show = (slide: Element | null, instant: boolean) => {
    const state = parseSceneAttr((slide as HTMLElement | null)?.dataset.scene);
    container.classList.toggle("is-hidden", !state);
    if (state && handle) handle.setState(state, { instant });
    else if (handle) handle.pause(); // hidden: an invisible scene would still cost every frame
  };
  document.addEventListener("deck:slidechange", (e) => {
    show((e as CustomEvent<{ slide: HTMLElement }>).detail.slide, false);
  });

  loader()
    .then(async (mod) => {
      const def = mod.default;
      const states = slides.flatMap((s, i) => {
        const scene = parseSceneAttr(s.dataset.scene);
        return scene ? [{ slide: s.dataset.slideId ?? `slide ${i + 1}`, scene }] : [];
      });
      // A glTF deck's markers are known once its file loads, so it is checked after mounting.
      if (import.meta.env.DEV && !isGltfDef(def)) {
        for (const issue of checkSceneRefs(def, states)) console.warn(`[deck-scene] ${key}: ${issue}`);
      }
      document.body.insertBefore(container, document.body.firstChild);
      const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
      try {
        if (isGltfDef(def)) {
          const runtime = await import("./gltf-runtime");
          const h = await runtime.mountGltfScene(container, def, { reducedMotion });
          if (import.meta.env.DEV) {
            for (const issue of checkSceneRefs(def, states, h.clips)) console.warn(`[deck-scene] ${key}: ${issue}`);
          }
          handle = h;
        } else {
          const runtime = await import("./runtime");
          handle = await runtime.mountScene(container, def, { reducedMotion });
        }
      } catch (err) {
        container.remove();
        console.warn("[deck-scene] WebGL or the scene file unavailable, slides stay static", err);
        return;
      }
      document.body.classList.add("has-scene");
      show(document.querySelector("#deck .slide.is-active"), true);
    })
    .catch((err) => {
      container.remove();
      console.warn("[deck-scene] could not load the scene", err);
    });
}
