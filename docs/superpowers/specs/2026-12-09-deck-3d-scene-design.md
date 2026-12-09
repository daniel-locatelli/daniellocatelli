# Deck 3D scene slides: design

Date: 2026-12-09. First use: `gkr-prototyping-lab-2026-12` (presented 2026-12-10).

## Goal

A deck can show one persistent 3D scene behind its slides. Each slide names a
scene state (camera view, lit devices, lit links); moving to the slide tweens the
scene to that state. Slides stay YAML, so the dev editor, the `deck` CLI and
chapter workers handle them unchanged.

Out of scope: 2D SVG animation, steps inside a slide, GLB models, a separate
animation skill.

## Decisions

- One state per slide (no steps inside a slide). Back and forward, hash jumps and
  the presenter window all work because state follows the active slide.
- Devices are stylised primitives built in code, drawn as line art (edges of
  boxes). A GLB with the same node names can replace them later.
- Slides declare state with a YAML field `scene:`.

## Authoring

```yaml
---
id: s-k7f3
title: Research
scene:
  view: desk        # a named camera preset from the deck's scene file
  lit: [macmini]    # device ids to highlight; the rest are dimmed
  links: [zotero-sync]  # link ids to draw lit; the rest are faint
---
```

`view` is required; `lit` and `links` default to empty. `lit: all` and
`links: all` light everything. Unknown keys inside `scene:` are a plugin error.

## Units

1. **Plugin** (`src/lib/vite-presentation-slides.ts`): `scene` is a known field;
   validated as above; emitted as `scene={{...}}` on `<Slide>`.
2. **`Slide.astro`**: optional `scene` prop rendered as
   `data-scene='<json>'` on the slide root. Once the scene has mounted
   (`body.has-scene`), a slide with `scene` gets a transparent background unless
   it also sets `image`; before that, or if mounting fails, it stays black.
3. **Scene runtime** (`src/lib/deck-scene/runtime.ts`): `mountScene(canvas, def)`
   returns `{ setState(state, { instant }) }`. One WebGL renderer, one camera.
   Builds devices and links from `def`, labels as DOM elements projected from 3D.
   Canvas and labels share one container (`#deck-scene`), which fades as a unit.
   `setState` tweens camera position and target and per-object colour and
   opacity over 0.9 s (a small in-house tween on the render loop; no tween library). A new `setState` cancels the running
   tween and starts from the displayed values. `instant` (reduced motion, first
   paint) skips the tween. The render loop runs during tweens and while any lit
   link is shown with motion allowed (a pulse dot moving along it); otherwise rendering stops.
   A viewport resize updates canvas size, camera aspect and label positions
   and renders once.
4. **Scene definition** per deck: `src/components/decks/<deck>/scene.ts` exports
   a `SceneDef`:
   `{ devices: {id, label, kind, position, rotationY?}[], links: {id, from, to,
   group?, label?}[] (from/to device ids), views: Record<name, {position,
   target}> }`. A slide's `links` entry matches a link id or a group, so
   `links: [tailscale]` lights every link in that group. `kind`
   picks a primitive builder (`laptop`, `laptop-on-stand`, `mini`, `hub`,
   `drive`, `phone`, `cloud`).
5. **Layout hook** (`src/layouts/Slides.astro` and `deck.astro`): if any slide
   has `data-scene`, mount a full-bleed `<canvas>` behind `#deck`, dynamically
   import the runtime and the deck's `scene.ts` (resolved through a glob over
   `src/components/decks/*/scene.ts` by deck slug, without the leading
   underscore), and call `setState` from `render()` after the active slide
   changes. When the import finishes, the runtime applies the slide active at
   that moment, instantly. Slides without `data-scene` fade the container out.
6. **Reference check**: `checkSceneRefs(def, states)` returns the unknown
   views, devices and links, duplicate ids in the def, and links whose endpoints
   are missing. The runtime logs its result in dev (deck, slide id, offending
   name); a unit test runs it over every deck that has scene slides, and fails a
   scene slide whose deck has no `scene.ts`.

## Look

Dark background, line art in the site green `#4ade80`. Lit: full green, label
visible. Dimmed: zinc at low opacity, no label. Links: straight or slightly
arched lines between device anchors; lit links green with a pulse dot moving along them.
Labels are generic names only (no hostnames, IPs or network names).

## Fallbacks

- `prefers-reduced-motion`: states apply instantly; the pulse dot sits still at the middle of each lit link.
- WebGL unavailable or the import fails: canvas removed, slides render as now.
- Offline: `three` and `motion` come from npm and are bundled; no CDN.
- Only decks with a scene load `three` (dynamic import).

## Docs

- `docs/slides/AUTHORING.md`: a `scene:` section and a row in the field table.
- `creating-presentations` worker reference: use `scene:` with ids from the
  deck's `scene.ts`.
- `src/content/projects/{en,pt,de}/portfolio-website.md`: one line on 3D scene
  slides.

## Testing

- Plugin unit tests: valid `scene` emits the prop; missing `view`, wrong types and
  unknown keys produce errors.
- Reference check tests: unknown view, device and link; duplicate ids; bad link
  endpoints; a scene slide in a deck without `scene.ts`.
- Fixture deck `src/content/teaching/en/_scene-demo/` with four scene slides and
  one plain slide; checked in the browser on a dev server not on port 4321:
  forward, back, direct load of `#N`, rapid forward-back including onto the
  plain slide, presenter window in sync, resize while on a scene slide, reduced
  motion (no tween, still pulse), and an import failure (slides stay black, no
  labels).
- GKR: `src/components/decks/gkr-prototyping-lab-2026-12/scene.ts` with the
  devices, links and views from the brief (green line art, generic labels).
  Its acceptance check: every view renders with each device and link reachable
  and labels readable behind slide text, shown through the fixture deck. Which
  GKR slide uses which state is decided by the session building that deck.
- `pnpm build` passes and a deck without `scene:` does not load `three`.
