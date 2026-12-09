# Deck 3D Scene Slides Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deck slide can declare `scene: {view, lit, links}` and one persistent Three.js line-art scene behind the deck tweens to that state.

**Architecture:** The YAML plugin accepts `scene:` and emits it as a prop; `Slide.astro` writes it to `data-scene`. `Slides.astro` dispatches `deck:slidechange` on every navigation; a small client module detects scene slides, lazy-imports the Three.js runtime plus the deck's pure-data `scene.ts`, and calls `setState`. Reference checks are pure functions shared by a dev console warning and a unit test.

**Tech Stack:** Astro 5, Vite plugin in TypeScript, `three` (npm), `node:test` via `tsx --test`.

Spec: `docs/superpowers/specs/2026-12-09-deck-3d-scene-design.md`.

## Global Constraints

- Worktree: `C:\repos\github\daniel-locatelli\daniellocatelli-deck-scene`, branch `feat/deck-3d-scene`. Never switch branches in the main checkout.
- Offline: no CDN; `three` from npm, bundled by Vite. Only decks with a scene slide import `three` (dynamic `import()`).
- Look: line art in `#4ade80` on black; dimmed `#3f3f46`. Labels are generic names only (no hostnames, IPs or network names).
- Content text: no em dashes; headings start at `##`.
- Use pnpm. Never run `pnpm deck` from an agent. Never touch port 4321; use `--port 4411` for the dev server.
- `git add` explicit paths; never commit `src/assets/links-cache/` or `src/generated/`. Commit only when Daniel asks (steps below mark commit points; hold them until asked).
- Do not edit `src/content/teaching/en/_gkr-prototyping-lab-2026-12/deck.mdx` (another session owns it).

## File map

| File | Responsibility |
|---|---|
| `src/lib/deck-scene/types.ts` | `Vec3`, `DeviceKind`, `SceneDevice`, `SceneLink`, `SceneView`, `SceneDef`, `SceneState` |
| `src/lib/deck-scene/refs.ts` | `parseSceneAttr`, `resolveState`, `checkSceneRefs` (pure) |
| `src/lib/vite-presentation-slides.ts` | `scene` known field + `validateSceneBlock` |
| `src/components/slides/Slide.astro` | `scene` prop → `data-scene`, `data-scene-clear` |
| `src/lib/deck-scene/builders.ts` | Three.js primitive per `DeviceKind`, link curve |
| `src/lib/deck-scene/runtime.ts` | `mountScene(container, def, opts)` → `{ setState, destroy }` |
| `src/lib/deck-scene/client.ts` | `initDeckScene()`: detect, lazy import, wire events, fallbacks |
| `src/layouts/Slides.astro` | `deckKey` prop, `deck:slidechange` event, scene CSS, call `initDeckScene` |
| `src/pages/[...locale]/teaching/[slug]/deck.astro` | pass `deckKey` |
| `src/components/decks/gkr-prototyping-lab-2026-12/scene.ts` | GKR scene data |
| `src/components/decks/scene-demo/scene.ts` | re-export of the GKR scene for the fixture |
| `src/content/teaching/en/_scene-demo/deck.mdx` | fixture deck |
| `tests/unit/deck-scene-refs.test.ts`, `tests/unit/deck-scene-decks.test.ts` | unit tests |
| `docs/slides/AUTHORING.md`, `src/content/projects/{en,pt,de}/portfolio-website.md`, skills-private `creating-presentations/references/worker.md` | docs |

---

### Task 1: Scene types and reference checks

**Files:**
- Create: `src/lib/deck-scene/types.ts`, `src/lib/deck-scene/refs.ts`
- Test: `tests/unit/deck-scene-refs.test.ts`

**Interfaces:**
- Produces: `parseSceneAttr(raw: string | null | undefined): SceneState | null`; `resolveState(def: SceneDef, state: SceneState): { view: SceneView | undefined; lit: Set<string>; links: Set<string> }` (link ids); `checkSceneRefs(def: SceneDef, states: { slide: string; scene: SceneState }[]): string[]`.

- [ ] **Step 1: Write types**

```ts
// src/lib/deck-scene/types.ts
export type Vec3 = [number, number, number];

export type DeviceKind =
  | "laptop"
  | "laptop-on-stand"
  | "mini"
  | "hub"
  | "drive"
  | "phone"
  | "cloud";

export interface SceneDevice {
  id: string;
  /** Generic on-screen name; never a hostname. */
  label: string;
  kind: DeviceKind;
  position: Vec3;
  /** Rotation about the vertical axis, radians. */
  rotationY?: number;
}

export interface SceneLink {
  id: string;
  from: string;
  to: string;
  /** Slides may light a whole group by naming it in `links`. */
  group?: string;
  label?: string;
}

export interface SceneView {
  position: Vec3;
  target: Vec3;
}

export interface SceneDef {
  devices: SceneDevice[];
  links: SceneLink[];
  views: Record<string, SceneView>;
}

export interface SceneState {
  view: string;
  lit?: string[] | "all";
  links?: string[] | "all";
}
```

- [ ] **Step 2: Write the failing test**

```ts
// tests/unit/deck-scene-refs.test.ts
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  parseSceneAttr,
  resolveState,
  checkSceneRefs,
} from "../../src/lib/deck-scene/refs.ts";
import type { SceneDef } from "../../src/lib/deck-scene/types.ts";

const def: SceneDef = {
  devices: [
    { id: "a", label: "A", kind: "mini", position: [0, 0, 0] },
    { id: "b", label: "B", kind: "phone", position: [1, 0, 0] },
  ],
  links: [
    { id: "ab", from: "a", to: "b", group: "net" },
    { id: "ba", from: "b", to: "a", group: "net" },
  ],
  views: { all: { position: [0, 5, 5], target: [0, 0, 0] } },
};

describe("parseSceneAttr", () => {
  test("parses JSON", () => {
    assert.deepEqual(parseSceneAttr('{"view":"all"}'), { view: "all" });
  });
  test("null for missing or bad input", () => {
    assert.equal(parseSceneAttr(undefined), null);
    assert.equal(parseSceneAttr("{nope"), null);
    assert.equal(parseSceneAttr('{"lit":[]}'), null);
  });
});

describe("resolveState", () => {
  test("defaults to nothing lit", () => {
    const r = resolveState(def, { view: "all" });
    assert.equal(r.lit.size, 0);
    assert.equal(r.links.size, 0);
    assert.deepEqual(r.view, def.views.all);
  });
  test("'all' lights everything", () => {
    const r = resolveState(def, { view: "all", lit: "all", links: "all" });
    assert.deepEqual([...r.lit].sort(), ["a", "b"]);
    assert.deepEqual([...r.links].sort(), ["ab", "ba"]);
  });
  test("a group name lights its links", () => {
    const r = resolveState(def, { view: "all", links: ["net"] });
    assert.deepEqual([...r.links].sort(), ["ab", "ba"]);
  });
});

describe("checkSceneRefs", () => {
  test("clean deck has no issues", () => {
    assert.deepEqual(
      checkSceneRefs(def, [{ slide: "s-1", scene: { view: "all", lit: ["a"], links: ["net"] } }]),
      [],
    );
  });
  test("unknown view, device and link", () => {
    const issues = checkSceneRefs(def, [
      { slide: "s-1", scene: { view: "nope", lit: ["zz"], links: ["yy"] } },
    ]);
    assert.equal(issues.length, 3);
    assert.ok(issues[0].includes("s-1") && issues[0].includes("view 'nope'"));
    assert.ok(issues.some((i) => i.includes("device 'zz'")));
    assert.ok(issues.some((i) => i.includes("link 'yy'")));
  });
  test("duplicate ids and bad endpoints in the def", () => {
    const bad: SceneDef = {
      ...def,
      devices: [...def.devices, { id: "a", label: "A2", kind: "hub", position: [0, 0, 0] }],
      links: [...def.links, { id: "ab", from: "a", to: "ghost" }],
    };
    const issues = checkSceneRefs(bad, []);
    assert.ok(issues.some((i) => i.includes("duplicate device id 'a'")));
    assert.ok(issues.some((i) => i.includes("duplicate link id 'ab'")));
    assert.ok(issues.some((i) => i.includes("'ghost'")));
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm exec tsx --test tests/unit/deck-scene-refs.test.ts`
Expected: FAIL, cannot find module `refs.ts`.

- [ ] **Step 4: Implement**

```ts
// src/lib/deck-scene/refs.ts
import type { SceneDef, SceneState, SceneView } from "./types";

export function parseSceneAttr(raw: string | null | undefined): SceneState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || typeof (v as SceneState).view !== "string") return null;
    return v as SceneState;
  } catch {
    return null;
  }
}

export function resolveState(
  def: SceneDef,
  state: SceneState,
): { view: SceneView | undefined; lit: Set<string>; links: Set<string> } {
  const lit =
    state.lit === "all"
      ? new Set(def.devices.map((d) => d.id))
      : new Set(state.lit ?? []);
  let links: Set<string>;
  if (state.links === "all") {
    links = new Set(def.links.map((l) => l.id));
  } else {
    const names = new Set(state.links ?? []);
    links = new Set(
      def.links
        .filter((l) => names.has(l.id) || (l.group !== undefined && names.has(l.group)))
        .map((l) => l.id),
    );
  }
  return { view: def.views[state.view], lit, links };
}

export function checkSceneRefs(
  def: SceneDef,
  states: { slide: string; scene: SceneState }[],
): string[] {
  const issues: string[] = [];
  const deviceIds = new Set<string>();
  for (const d of def.devices) {
    if (deviceIds.has(d.id)) issues.push(`scene.ts: duplicate device id '${d.id}'`);
    deviceIds.add(d.id);
  }
  const linkNames = new Set<string>();
  const linkIds = new Set<string>();
  for (const l of def.links) {
    if (linkIds.has(l.id)) issues.push(`scene.ts: duplicate link id '${l.id}'`);
    linkIds.add(l.id);
    linkNames.add(l.id);
    if (l.group) linkNames.add(l.group);
    for (const end of [l.from, l.to]) {
      if (!deviceIds.has(end)) issues.push(`scene.ts: link '${l.id}' ends at unknown device '${end}'`);
    }
  }
  for (const { slide, scene } of states) {
    if (!def.views[scene.view]) issues.push(`${slide}: unknown view '${scene.view}'`);
    if (Array.isArray(scene.lit)) {
      for (const id of scene.lit) {
        if (!deviceIds.has(id)) issues.push(`${slide}: unknown device '${id}'`);
      }
    }
    if (Array.isArray(scene.links)) {
      for (const id of scene.links) {
        if (!linkNames.has(id)) issues.push(`${slide}: unknown link '${id}'`);
      }
    }
  }
  return issues;
}
```

- [ ] **Step 5: Run it to verify it passes**

Run: `pnpm exec tsx --test tests/unit/deck-scene-refs.test.ts`
Expected: all PASS.

- [ ] **Step 6: Commit (when asked)**

```bash
git add src/lib/deck-scene/types.ts src/lib/deck-scene/refs.ts tests/unit/deck-scene-refs.test.ts
git commit -m "feat(deck-scene): scene types and reference checks"
```

### Task 2: `scene:` in the YAML plugin and `Slide.astro`

**Files:**
- Modify: `src/lib/vite-presentation-slides.ts` (`KNOWN_FIELDS`, `validateSlide`, new `validateSceneBlock`)
- Modify: `src/components/slides/Slide.astro` (Props, section attributes)
- Test: `tests/unit/vite-presentation-slides.test.ts` (append)

**Interfaces:**
- Produces: `<Slide scene={{"view":"desk","lit":["macmini"]}}>` renders `data-scene='{"view":"desk","lit":["macmini"]}'` and, when no `image`/`images`, `data-scene-clear`.

- [ ] **Step 1: Write the failing tests** (append to `tests/unit/vite-presentation-slides.test.ts`)

```ts
describe("validateSlide — scene", () => {
  test("accepts view, lit, links", () => {
    const errors = validateSlide(
      { scene: { view: "desk", lit: ["macmini"], links: "all" } },
      ctx,
    );
    assert.deepEqual(errors, []);
  });
  test("view is required", () => {
    const errors = validateSlide({ scene: { lit: ["a"] } }, ctx);
    assert.ok(errors.some((e) => e.message.includes("scene: 'view'")));
  });
  test("lit must be a list or 'all'", () => {
    const errors = validateSlide({ scene: { view: "v", lit: "macmini" } }, ctx);
    assert.ok(errors.some((e) => e.message.includes("scene.lit")));
  });
  test("unknown key inside scene", () => {
    const errors = validateSlide({ scene: { view: "v", camera: 1 } }, ctx);
    assert.ok(errors.some((e) => e.message.includes("unknown field 'camera'")));
  });
  test("scene must be an object", () => {
    const errors = validateSlide({ scene: "desk" }, ctx);
    assert.ok(errors.some((e) => e.message.includes("scene: must be an object")));
  });
});
```

Also append one emission test next to the existing `presentationSlides` transform tests, using the same call pattern those tests use (read the nearest existing transform test and mirror its harness), asserting the output contains `scene={{"view":"desk","lit":["macmini"]}}` for input fence:

```yaml
---
scene:
  view: desk
  lit: [macmini]
---
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm exec tsx --test tests/unit/vite-presentation-slides.test.ts`
Expected: the new tests FAIL ("unknown field 'scene'").

- [ ] **Step 3: Implement in the plugin**

Add `"scene",` to `KNOWN_FIELDS` (after `"prompt"`). Add above `validateSlide`:

```ts
const SCENE_KEYS = ["view", "lit", "links"] as const;

function validateSceneBlock(block: unknown, push: (message: string) => void): void {
  if (!block || typeof block !== "object" || Array.isArray(block)) {
    push(`scene: must be an object with a 'view' field, e.g. scene: { view: overview }.`);
    return;
  }
  const obj = block as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!(SCENE_KEYS as readonly string[]).includes(key)) {
      push(`scene: unknown field '${key}'. Allowed: ${SCENE_KEYS.join(", ")}.`);
    }
  }
  if (typeof obj.view !== "string" || obj.view === "") {
    push(`scene: 'view' is required and must be a view name from the deck's scene.ts.`);
  }
  for (const key of ["lit", "links"] as const) {
    const v = obj[key];
    if (v === undefined || v === "all") continue;
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) {
      push(`scene.${key} must be a list of ids or "all".`);
    }
  }
}
```

In `validateSlide`, after the `slideVideo` block:

```ts
  if (config.scene !== undefined) {
    validateSceneBlock(config.scene, push);
  }
```

Emission needs no change: `emitAttr` already emits plain objects as `key={<json>}`.

- [ ] **Step 4: Implement in `Slide.astro`**

Add to `Props`:

```ts
  /** 3D scene state for decks with a scene.ts, see docs/slides/AUTHORING.md. */
  scene?: { view: string; lit?: string[] | "all"; links?: string[] | "all" };
```

Add `scene,` to the destructuring, and on the `<section>`:

```astro
  data-scene={scene ? JSON.stringify(scene) : undefined}
  data-scene-clear={scene && !image && !images ? "" : undefined}
```

- [ ] **Step 5: Run tests**

Run: `pnpm exec tsx --test tests/unit/vite-presentation-slides.test.ts`
Expected: all PASS.

- [ ] **Step 6: Commit (when asked)**

```bash
git add src/lib/vite-presentation-slides.ts src/components/slides/Slide.astro tests/unit/vite-presentation-slides.test.ts
git commit -m "feat(slides): scene: field on YAML slides"
```

### Task 3: GKR scene data, fixture deck and deck-level reference test

**Files:**
- Create: `src/components/decks/gkr-prototyping-lab-2026-12/scene.ts`, `src/components/decks/scene-demo/scene.ts`, `src/content/teaching/en/_scene-demo/deck.mdx`
- Test: `tests/unit/deck-scene-decks.test.ts`

**Interfaces:**
- Consumes: `SceneDef` (Task 1), `extractSlidesFromMdx(code, file)` (existing), `checkSceneRefs` (Task 1).
- Produces: scene ids used by the fixture: views `overview`, `desk`, `home`, `go`, `clouds`; devices `thinkpad`, `macmini`, `hub`, `snake`, `drive1`, `drive2`, `phone`, `github`, `gitlab`, `zotero`, `claude`, `web`; link groups `lan`, `tailscale`, `remote-control`, `git`, `zotero-sync`, `backup`; link ids `deploy`, `agent`.

- [ ] **Step 1: Write the failing deck test**

```ts
// tests/unit/deck-scene-decks.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { extractSlidesFromMdx } from "../../src/lib/vite-presentation-slides.ts";
import { checkSceneRefs } from "../../src/lib/deck-scene/refs.ts";
import type { SceneState } from "../../src/lib/deck-scene/types.ts";

function findDecks(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) findDecks(p, out);
    else if (name === "deck.mdx") out.push(p);
  }
  return out;
}

test("every scene slide resolves against its deck's scene.ts", async () => {
  const decks = findDecks("src/content");
  let checked = 0;
  for (const file of decks) {
    const { slides } = extractSlidesFromMdx(readFileSync(file, "utf8"), file);
    const scenes = slides.filter((s) => s.config.scene !== undefined);
    if (scenes.length === 0) continue;
    const key = basename(dirname(file)).replace(/^_/, "");
    const defPath = join("src/components/decks", key, "scene.ts");
    assert.ok(existsSync(defPath), `${file}: scene slides but no ${defPath}`);
    const def = (await import(pathToFileURL(defPath).href)).default;
    const issues = checkSceneRefs(
      def,
      scenes.map((s) => ({
        slide: `${file}:${s.line}`,
        scene: s.config.scene as SceneState,
      })),
    );
    assert.deepEqual(issues, [], issues.join("\n"));
    checked++;
  }
  assert.ok(checked >= 1, "expected at least the _scene-demo fixture");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm exec tsx --test tests/unit/deck-scene-decks.test.ts`
Expected: FAIL, "expected at least the _scene-demo fixture".

- [ ] **Step 3: Write the GKR scene**

```ts
// src/components/decks/gkr-prototyping-lab-2026-12/scene.ts
import type { SceneDef } from "@/lib/deck-scene/types";

// Daniel's setup for the GKR Prototyping Lab talk. Labels are generic on
// purpose: the brief rules out hostnames and network names on screen.
const scene: SceneDef = {
  devices: [
    // Scene 1, work desk
    { id: "thinkpad", label: "work laptop", kind: "laptop-on-stand", position: [-6.2, 0, 0], rotationY: 0.15 },
    { id: "macmini", label: "Mac mini", kind: "mini", position: [-3.4, 0, 0.2] },
    { id: "hub", label: "ethernet hub", kind: "hub", position: [-4.8, 0, 2] },
    // Scene 2, home table
    { id: "snake", label: "home laptop", kind: "laptop", position: [4.2, 0, 0], rotationY: -0.15 },
    { id: "drive1", label: "backup 1", kind: "drive", position: [6.6, 0, 0.9] },
    { id: "drive2", label: "backup 2", kind: "drive", position: [6.6, 0, -0.7] },
    // Scene 3, on the go
    { id: "phone", label: "phone", kind: "phone", position: [0, 0, 4] },
    // Clouds
    { id: "web", label: "website", kind: "cloud", position: [-7, 5, -2.5] },
    { id: "github", label: "GitHub", kind: "cloud", position: [-4, 5.5, -3.5] },
    { id: "gitlab", label: "GitLab", kind: "cloud", position: [-1.3, 5.5, -4] },
    { id: "zotero", label: "Zotero", kind: "cloud", position: [1.4, 5.5, -4] },
    { id: "claude", label: "Claude", kind: "cloud", position: [4.2, 5.5, -3.5] },
  ],
  links: [
    { id: "lan-laptop", from: "thinkpad", to: "hub", group: "lan" },
    { id: "lan-mini", from: "macmini", to: "hub", group: "lan" },
    { id: "ts-phone", from: "macmini", to: "phone", group: "tailscale", label: "Tailscale" },
    { id: "ts-home", from: "macmini", to: "snake", group: "tailscale" },
    { id: "rc-phone", from: "thinkpad", to: "phone", group: "remote-control", label: "Remote Control" },
    { id: "git-work-github", from: "thinkpad", to: "github", group: "git" },
    { id: "git-work-gitlab", from: "thinkpad", to: "gitlab", group: "git" },
    { id: "git-home-github", from: "snake", to: "github", group: "git" },
    { id: "git-home-gitlab", from: "snake", to: "gitlab", group: "git" },
    { id: "zot-work", from: "thinkpad", to: "zotero", group: "zotero-sync", label: "Zotero sync" },
    { id: "zot-home", from: "snake", to: "zotero", group: "zotero-sync" },
    { id: "backup-1", from: "snake", to: "drive1", group: "backup" },
    { id: "backup-2", from: "snake", to: "drive2", group: "backup" },
    { id: "deploy", from: "github", to: "web", label: "deploy" },
    { id: "agent", from: "thinkpad", to: "claude", label: "Claude Code" },
  ],
  views: {
    overview: { position: [0, 9, 16], target: [0, 1.8, 0] },
    desk: { position: [-4.6, 4, 7], target: [-4.8, 1, 0.5] },
    home: { position: [5.2, 3.6, 6.5], target: [5.2, 0.5, 0] },
    go: { position: [1.8, 2.6, 8.5], target: [0, 1, 3.5] },
    clouds: { position: [-1, 7.5, 9], target: [-1.5, 4, -3] },
  },
};

export default scene;
```

```ts
// src/components/decks/scene-demo/scene.ts
// The _scene-demo fixture deck reuses the GKR setup scene.
export { default } from "../gkr-prototyping-lab-2026-12/scene";
```

- [ ] **Step 4: Write the fixture deck**

```mdx
---
Name: "Scene demo"
Description: "Fixture deck for 3D scene slides"
DateStart: "2026-12-09"
Event: Fixture
Language: English
---

import Slide from "@/components/slides/Slide.astro";
import SlideMarkdown from "@/components/slides/SlideMarkdown.astro";
import SlideNotes from "@/components/slides/SlideNotes.astro";

---
id: s-sd01
title: Scene demo
subtitle: Everything dark
scene:
  view: overview
---

---
id: s-sd02
title: The map
subtitle: Everything lit
scene:
  view: overview
  lit: all
  links: all
---

---
id: s-sd03
title: Research
subtitle: Mac mini and Zotero sync
scene:
  view: desk
  lit: [thinkpad, macmini, zotero]
  links: [zotero-sync]
---

---
id: s-sd04
title: Thoughts
subtitle: Phone through Tailscale and Remote Control
scene:
  view: go
  lit: [macmini, phone, thinkpad]
  links: [tailscale, remote-control]
---

---
id: s-sd05
text: |
  # A plain slide

  No scene here: the canvas fades out.
---

---
id: s-sd06
title: Website
subtitle: GitHub and the deploy
scene:
  view: clouds
  lit: [thinkpad, github, web]
  links: [git, deploy]
---

---
id: s-sd07
title: Home table
subtitle: Backups
scene:
  view: home
  lit: [snake, drive1, drive2]
  links: [backup]
---

---
id: s-sd08
title: Finale
subtitle: Work laptop and Claude
scene:
  view: desk
  lit: [thinkpad, claude]
  links: [agent]
---
```

- [ ] **Step 5: Run to verify it passes**

Run: `pnpm exec tsx --test tests/unit/deck-scene-decks.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit (when asked)**

```bash
git add src/components/decks/gkr-prototyping-lab-2026-12/scene.ts src/components/decks/scene-demo/scene.ts src/content/teaching/en/_scene-demo/deck.mdx tests/unit/deck-scene-decks.test.ts
git commit -m "feat(deck-scene): GKR setup scene, demo deck, deck-level ref test"
```

### Task 4: Three.js runtime

**Files:**
- Modify: `package.json` (via `pnpm add three` and `pnpm add -D @types/three`)
- Create: `src/lib/deck-scene/builders.ts`, `src/lib/deck-scene/runtime.ts`

**Interfaces:**
- Consumes: `SceneDef`, `SceneState`, `resolveState`.
- Produces: `mountScene(container: HTMLElement, def: SceneDef, opts: { reducedMotion: boolean }): SceneHandle` where `SceneHandle = { setState(state: SceneState, opts?: { instant?: boolean }): void; destroy(): void }`. Throws if WebGL is unavailable. `container` must hold a `<canvas>` and a `.deck-scene-labels` div.

- [ ] **Step 1: Install**

Run: `pnpm add three && pnpm add -D @types/three`
Expected: both in `package.json`, lockfile updated.

- [ ] **Step 2: Builders**

```ts
// src/lib/deck-scene/builders.ts
import * as THREE from "three";
import type { DeviceKind } from "./types";

export interface DeviceMaterials {
  edge: THREE.LineBasicMaterial;
  fill: THREE.MeshBasicMaterial;
}

export function makeDeviceMaterials(): DeviceMaterials {
  return {
    edge: new THREE.LineBasicMaterial({ color: 0x3f3f46, transparent: true, opacity: 0.4 }),
    fill: new THREE.MeshBasicMaterial({
      color: 0x000000,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    }),
  };
}

// A box drawn as its edges, with a black fill so hidden edges are occluded.
function edgeBox(w: number, h: number, d: number, m: DeviceMaterials): THREE.Group {
  const geo = new THREE.BoxGeometry(w, h, d);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(geo, m.fill));
  g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), m.edge));
  return g;
}

function laptop(m: DeviceMaterials): THREE.Group {
  const g = new THREE.Group();
  const base = edgeBox(3.2, 0.14, 2.2, m);
  base.position.y = 0.07;
  g.add(base);
  const hinge = new THREE.Group();
  hinge.position.set(0, 0.14, -1.1);
  hinge.rotation.x = -0.3;
  const screen = edgeBox(3.2, 2.1, 0.08, m);
  screen.position.set(0, 1.05, 0);
  hinge.add(screen);
  g.add(hinge);
  return g;
}

/** Builds one device; returns the object and the height its links attach at. */
export function buildDevice(kind: DeviceKind, m: DeviceMaterials): { object: THREE.Object3D; top: number } {
  switch (kind) {
    case "laptop":
      return { object: laptop(m), top: 2.2 };
    case "laptop-on-stand": {
      const g = new THREE.Group();
      // Stand: a tilted plate on a back support, raising the laptop.
      const tilt = 0.35;
      const plate = edgeBox(3, 0.08, 2.3, m);
      plate.position.set(0, 0.55, 0);
      plate.rotation.x = tilt;
      g.add(plate);
      const support = edgeBox(2.6, 0.9, 0.08, m);
      support.position.set(0, 0.45, -1.0);
      g.add(support);
      const top = laptop(m);
      top.position.set(0, 0.6, 0);
      top.rotation.x = tilt;
      g.add(top);
      return { object: g, top: 2.9 };
    }
    case "mini": {
      const b = edgeBox(2, 0.5, 2, m);
      b.position.y = 0.25;
      return { object: b, top: 0.5 };
    }
    case "hub": {
      const b = edgeBox(1.6, 0.3, 0.8, m);
      b.position.y = 0.15;
      return { object: b, top: 0.3 };
    }
    case "drive": {
      const b = edgeBox(0.8, 0.15, 1.1, m);
      b.position.y = 0.075;
      return { object: b, top: 0.15 };
    }
    case "phone": {
      const b = edgeBox(0.78, 1.6, 0.08, m);
      b.position.y = 0.85;
      b.rotation.x = -0.2;
      return { object: b, top: 1.7 };
    }
    case "cloud": {
      const geo = new THREE.IcosahedronGeometry(0.7, 0);
      const g = new THREE.Group();
      g.add(new THREE.Mesh(geo, m.fill));
      g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), m.edge));
      return { object: g, top: 0 };
    }
  }
}

/** An arched curve between two anchor points. */
export function linkCurve(a: THREE.Vector3, b: THREE.Vector3): THREE.QuadraticBezierCurve3 {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  mid.y += 0.8 + a.distanceTo(b) * 0.2;
  return new THREE.QuadraticBezierCurve3(a, mid, b);
}
```

- [ ] **Step 3: Runtime**

```ts
// src/lib/deck-scene/runtime.ts
import * as THREE from "three";
import type { SceneDef, SceneState } from "./types";
import { resolveState } from "./refs";
import { buildDevice, linkCurve, makeDeviceMaterials, type DeviceMaterials } from "./builders";

export interface SceneHandle {
  setState(state: SceneState, opts?: { instant?: boolean }): void;
  destroy(): void;
}

const LIT = new THREE.Color(0x4ade80);
const DIM = new THREE.Color(0x3f3f46);
const DURATION = 900;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

interface Item {
  k: number; // 0 dim .. 1 lit, the displayed value
  label?: HTMLElement;
  anchor: THREE.Vector3;
}
interface DeviceItem extends Item { materials: DeviceMaterials }
interface LinkItem extends Item {
  material: THREE.LineBasicMaterial;
  curve: THREE.QuadraticBezierCurve3;
  pulse: THREE.Mesh;
  phase: number;
}

export function mountScene(
  container: HTMLElement,
  def: SceneDef,
  opts: { reducedMotion: boolean },
): SceneHandle {
  const canvas = container.querySelector("canvas")!;
  const labelsEl = container.querySelector<HTMLElement>(".deck-scene-labels")!;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 200);
  const target = new THREE.Vector3();

  const makeLabel = (text: string, cls: string) => {
    const el = document.createElement("div");
    el.className = `deck-scene-label ${cls}`;
    el.textContent = text;
    labelsEl.append(el);
    return el;
  };

  const devices = new Map<string, DeviceItem>();
  for (const d of def.devices) {
    const materials = makeDeviceMaterials();
    const { object, top } = buildDevice(d.kind, materials);
    object.position.set(...d.position);
    object.rotation.y = d.rotationY ?? 0;
    scene.add(object);
    const anchor = new THREE.Vector3(d.position[0], d.position[1] + top, d.position[2]);
    devices.set(d.id, { k: 0, materials, anchor, label: makeLabel(d.label, "is-device") });
  }

  const links = new Map<string, LinkItem>();
  def.links.forEach((l, i) => {
    const a = devices.get(l.from);
    const b = devices.get(l.to);
    if (!a || !b) return;
    const curve = linkCurve(a.anchor, b.anchor);
    const material = new THREE.LineBasicMaterial({ color: DIM, transparent: true, opacity: 0.12 });
    const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(48));
    scene.add(new THREE.Line(geo, material));
    const pulse = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 8),
      new THREE.MeshBasicMaterial({ color: LIT }),
    );
    pulse.visible = false;
    scene.add(pulse);
    links.set(l.id, {
      k: 0,
      material,
      curve,
      pulse,
      phase: (i * 0.37) % 1,
      anchor: curve.getPoint(0.5),
      label: l.label ? makeLabel(l.label, "is-link") : undefined,
    });
  });

  // --- state and tween --------------------------------------------------
  let from = { pos: camera.position.clone(), tgt: target.clone(), dev: new Map<string, number>(), lnk: new Map<string, number>() };
  let to = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), dev: new Map<string, number>(), lnk: new Map<string, number>() };
  let tweenStart = -1;
  let raf = 0;
  let anyLitLink = false;

  const apply = (t: number) => {
    camera.position.lerpVectors(from.pos, to.pos, t);
    target.lerpVectors(from.tgt, to.tgt, t);
    camera.lookAt(target);
    for (const [id, d] of devices) {
      d.k = THREE.MathUtils.lerp(from.dev.get(id) ?? 0, to.dev.get(id) ?? 0, t);
      d.materials.edge.color.copy(DIM).lerp(LIT, d.k);
      d.materials.edge.opacity = 0.4 + 0.6 * d.k;
      d.label?.classList.toggle("is-lit", d.k > 0.5);
    }
    for (const [id, l] of links) {
      l.k = THREE.MathUtils.lerp(from.lnk.get(id) ?? 0, to.lnk.get(id) ?? 0, t);
      l.material.color.copy(DIM).lerp(LIT, l.k);
      l.material.opacity = 0.12 + 0.88 * l.k;
      l.pulse.visible = l.k > 0.5;
      l.label?.classList.toggle("is-lit", l.k > 0.5);
    }
  };

  const projectLabels = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    const v = new THREE.Vector3();
    const place = (item: Item, lift: number) => {
      if (!item.label) return;
      v.copy(item.anchor);
      v.y += lift;
      v.project(camera);
      item.label.style.transform = `translate(-50%, -100%) translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
    };
    for (const d of devices.values()) place(d, 0.45);
    for (const l of links.values()) place(l, 0.2);
  };

  const renderOnce = (now: number) => {
    if (!opts.reducedMotion) {
      for (const l of links.values()) {
        if (l.pulse.visible) l.pulse.position.copy(l.curve.getPoint((now / 2400 + l.phase) % 1));
      }
    } else {
      for (const l of links.values()) l.pulse.position.copy(l.anchor);
    }
    renderer.render(scene, camera);
    projectLabels();
  };

  const frame = (now: number) => {
    raf = 0;
    let tweening = false;
    if (tweenStart >= 0) {
      const t = Math.min(1, (now - tweenStart) / DURATION);
      apply(ease(t));
      tweening = t < 1;
      if (!tweening) tweenStart = -1;
    }
    renderOnce(now);
    if (tweening || (anyLitLink && !opts.reducedMotion)) raf = requestAnimationFrame(frame);
  };
  const kick = () => {
    if (!raf) raf = requestAnimationFrame(frame);
  };

  const snapshot = () => ({
    pos: camera.position.clone(),
    tgt: target.clone(),
    dev: new Map([...devices].map(([id, d]) => [id, d.k])),
    lnk: new Map([...links].map(([id, l]) => [id, l.k])),
  });

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    renderOnce(performance.now());
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);

  let first = true;
  return {
    setState(state, o) {
      const r = resolveState(def, state);
      if (!r.view) return;
      from = snapshot(); // a running tween is replaced from the displayed values
      to = {
        pos: new THREE.Vector3(...r.view.position),
        tgt: new THREE.Vector3(...r.view.target),
        dev: new Map([...devices.keys()].map((id) => [id, r.lit.has(id) ? 1 : 0])),
        lnk: new Map([...links.keys()].map((id) => [id, r.links.has(id) ? 1 : 0])),
      };
      anyLitLink = r.links.size > 0;
      if (o?.instant || first || opts.reducedMotion) {
        first = false;
        tweenStart = -1;
        apply(1);
        resize();
        kick();
        return;
      }
      tweenStart = performance.now();
      kick();
    },
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.dispose();
    },
  };
}
```

- [ ] **Step 4: Typecheck**

Run: `pnpm exec astro check 2>&1 | tail -5` (or `pnpm exec tsc --noEmit -p .` if that is the repo's check)
Expected: no errors in `src/lib/deck-scene/`.

- [ ] **Step 5: Commit (when asked)**

```bash
git add package.json pnpm-lock.yaml src/lib/deck-scene/builders.ts src/lib/deck-scene/runtime.ts
git commit -m "feat(deck-scene): three.js line-art runtime with tweened states"
```

### Task 5: Wire into the deck layout, browser check

**Files:**
- Create: `src/lib/deck-scene/client.ts`
- Modify: `src/layouts/Slides.astro` (Props, `<main>`, `<style is:global>`, `render()`, `initDeck()`), `src/pages/[...locale]/teaching/[slug]/deck.astro`

**Interfaces:**
- Consumes: `mountScene` (Task 4), `parseSceneAttr`, `checkSceneRefs` (Task 1).
- Produces: `initDeckScene(): void`; event `deck:slidechange` with `detail: { slide: HTMLElement }`.

- [ ] **Step 1: Client**

```ts
// src/lib/deck-scene/client.ts
import type { SceneDef } from "./types";
import { parseSceneAttr, checkSceneRefs } from "./refs";
import type { SceneHandle } from "./runtime";

const defs = import.meta.glob<{ default: SceneDef }>("/src/components/decks/*/scene.ts");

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
  container.append(canvas, labels);

  let handle: SceneHandle | null = null;
  const show = (slide: Element | null, instant: boolean) => {
    const state = parseSceneAttr((slide as HTMLElement | null)?.dataset.scene);
    container.classList.toggle("is-hidden", !state);
    if (state && handle) handle.setState(state, { instant });
  };
  document.addEventListener("deck:slidechange", (e) => {
    show((e as CustomEvent<{ slide: HTMLElement }>).detail.slide, false);
  });

  Promise.all([loader(), import("./runtime")])
    .then(([mod, runtime]) => {
      const def = mod.default;
      if (import.meta.env.DEV) {
        const states = slides.flatMap((s, i) => {
          const scene = parseSceneAttr(s.dataset.scene);
          return scene ? [{ slide: s.dataset.slideId ?? `slide ${i + 1}`, scene }] : [];
        });
        for (const issue of checkSceneRefs(def, states)) console.warn(`[deck-scene] ${key}: ${issue}`);
      }
      document.body.prepend(container);
      try {
        handle = runtime.mountScene(container, def, {
          reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
        });
      } catch (err) {
        container.remove();
        console.warn("[deck-scene] WebGL unavailable, slides stay static", err);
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
```

- [ ] **Step 2: `deck.astro`**

Pass the key to the layout:

```astro
<Slides
  meta={{ ... unchanged ... }}
  exitHref={exitHref}
  deckKey={parentSlug.replace(/^_/, "")}
>
```

- [ ] **Step 3: `Slides.astro`**

Props: add `deckKey?: string;` and destructure `deckKey`. Main:

```astro
<main id="deck" class="relative h-svh w-screen" data-deck-key={deckKey}>
```

In `<style is:global>` append:

```css
  #deck-scene {
    position: fixed;
    inset: 0;
    z-index: 0;
    pointer-events: none;
    transition: opacity 0.5s ease;
  }
  #deck-scene.is-hidden {
    opacity: 0;
  }
  #deck-scene canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  .deck-scene-labels {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  .deck-scene-label {
    position: absolute;
    left: 0;
    top: 0;
    white-space: nowrap;
    font-size: clamp(11px, 0.9vw, 16px);
    font-weight: 500;
    letter-spacing: 0.04em;
    color: #4ade80;
    opacity: 0;
    transition: opacity 0.4s ease;
  }
  .deck-scene-label.is-link {
    color: #bbf7d0;
    font-size: clamp(10px, 0.75vw, 14px);
  }
  .deck-scene-label.is-lit {
    opacity: 1;
  }
  body.has-scene .slide[data-scene-clear] {
    background-color: transparent;
  }
  body.deck-overview #deck-scene {
    display: none;
  }
  @media (prefers-reduced-motion: reduce) {
    #deck-scene,
    .deck-scene-label {
      transition: none;
    }
  }
```

In the `<script>`: add `import { initDeckScene } from "@/lib/deck-scene/client";` beside the tooltips import. In `render()`, right after `index = targetIndex;` and the `slides.forEach(...)` toggle loop, add:

```ts
      document.dispatchEvent(
        new CustomEvent("deck:slidechange", { detail: { slide: slides[index] } }),
      );
```

At the end of `initDeck()`, after `showHud();`, add `initDeckScene();`.

- [ ] **Step 4: Run all unit tests**

Run: `pnpm test:unit 2>&1 | tail -15`
Expected: all PASS (deck-scene tests included).

- [ ] **Step 5: Browser check**

Run (background): `pnpm dev --port 4411`. Open `http://localhost:4411/teaching/_scene-demo/deck/` and verify, with screenshots:
1. Slide 1: all devices dim, overview view. → to slide 2: tween, all lit with labels and moving pulses.
2. Slides 3, 4: camera moves to desk, go; only the named devices and links lit.
3. Slide 5 (plain): canvas and labels fade out together; slide black.
4. Slides 6 to 8: scene returns; clouds, home, desk.
5. Load `#4` directly: state applied without tween.
6. Press → ← → quickly across slides 4 to 6: no stuck state, ends on the right one.
7. Presenter: press P; the presenter window follows the state.
8. Resize the window on slide 3: framing and labels follow.
9. DevTools rendering → emulate `prefers-reduced-motion: reduce`, reload: no tween, pulses still at the middle.
10. Console: no `[deck-scene]` warnings.
11. Open a deck without scenes (e.g. `/teaching/phd-progress-2026-11/deck/` or any existing deck): network panel shows no `three` chunk.
12. Failure path: temporarily throw at the top of `mountScene`, reload: slides stay black, no labels, one console warning. Revert.

- [ ] **Step 6: Build**

Run: `pnpm build 2>&1 | tail -5`
Expected: success.

- [ ] **Step 7: Commit (when asked)**

```bash
git add src/lib/deck-scene/client.ts src/layouts/Slides.astro "src/pages/[...locale]/teaching/[slug]/deck.astro"
git commit -m "feat(slides): persistent 3D scene behind scene slides"
```

### Task 6: Docs

**Files:**
- Modify: `docs/slides/AUTHORING.md` (field table row + new section before `## Credit lines`)
- Modify: `src/content/projects/{en,pt,de}/portfolio-website.md` (one sentence after the "Decks are written in MDX" paragraph)
- Modify: skills-private `skills/personal/creating-presentations/references/worker.md`

- [ ] **Step 1: AUTHORING.md**

Field table row after `prompt`:

```markdown
| `scene` | object | no | | 3D scene state: `view`, `lit`, `links`. Needs the deck's `scene.ts`. See [scene slides](#scene-slides-3d). |
```

New section before `## Credit lines`:

````markdown
## Scene slides (3D)

A deck can show one 3D scene behind its slides. The scene is defined once in
`src/components/decks/<deck>/scene.ts` (the deck folder name without a leading
underscore): devices, links between them (with optional groups) and named camera
views. A slide picks a state:

```yaml
---
title: Research
scene:
  view: desk               # a view name from scene.ts (required)
  lit: [macmini, zotero]   # device ids to light, or "all"
  links: [zotero-sync]     # link ids or groups to light, or "all"
---
```

Moving between scene slides tweens the camera and highlights; a slide without
`scene:` fades the scene out. A scene slide without `image` gets a transparent
background so the scene shows. `pnpm test:unit` fails when a slide names a view,
device or link its `scene.ts` does not have, and the dev console warns about the
same. With reduced motion the states switch without tweening. `three` loads
only on decks that have scene slides.
````

- [ ] **Step 2: portfolio-website.md** (one sentence appended to the paragraph that starts "Decks are written in MDX")

- en: ` A deck can also place a 3D line drawing behind its slides: each slide names a camera view and the parts to light, and the drawing moves to that state when the slide changes.`
- pt: ` Um deck também pode colocar um desenho 3D em linhas atrás dos slides: cada slide indica uma vista de câmera e as partes a destacar, e o desenho se move para esse estado quando o slide muda.`
- de: ` Ein Deck kann außerdem eine 3D-Linienzeichnung hinter seine Folien legen: Jede Folie nennt eine Kameraansicht und die hervorzuhebenden Teile, und die Zeichnung bewegt sich beim Folienwechsel in diesen Zustand.`

(Check each locale's paragraph first; append to its equivalent paragraph.)

- [ ] **Step 3: worker.md** (skills-private, in the rules list after the `AUTHORING.md` bullet)

```markdown
- When the deck has `src/components/decks/<slug>/scene.ts`, a slide may set
  `scene:` (`view`, `lit`, `links`) with ids from that file only (AUTHORING.md,
  "Scene slides (3D)").
```

- [ ] **Step 4: Commit (when asked)**

```bash
git add docs/slides/AUTHORING.md src/content/projects/en/portfolio-website.md src/content/projects/pt/portfolio-website.md src/content/projects/de/portfolio-website.md
git commit -m "docs(slides): scene slides"
```
