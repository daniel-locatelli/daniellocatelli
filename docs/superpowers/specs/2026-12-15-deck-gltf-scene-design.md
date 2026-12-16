# Deck 3D scene from glTF: design

Date: 2026-12-15. Extends `2026-12-09-deck-3d-scene-design.md`. First use is
the draft deck `_snf-timbatec-2026-12` (presented 2026-12-18): chapters 1, 2
and 7. Decided with Daniel on 2026-12-14 and 2026-12-15.

## Goal

A deck can drive its 3D scene from one `.glb` file. Each slide names a marker
on a clip, and moving to the slide plays the clip from where it stands to that
marker. The website learns this once. A new deck adds a `.glb`, its markers
and a three-line `scene.ts` that points at the file; it needs no
deck-specific player code. The geometry is made in Python, outside the site.

Out of scope:
- steps inside a slide (one state per slide stays the rule);
- reverse playback;
- labels in 3D;
- interaction such as orbit controls.

## Units

1. **Exporter (Python, phd repo):**
   `C:\repos\gitlab\daniellocatelli\phd\studies\2026-12-deck-plate-scene\`.
   It imports Hexaplan for the tessellations and writes one `.glb` with
   `pygltflib` (or `trimesh` plus `pygltflib` for the animation), holding:
   - named nodes (plates, slits, layer lines, domes);
   - a camera node;
   - one animation clip, `main`, that animates node transforms, the camera,
     morph weights, and node visibility (as scale 0/1 on a parent node);
   - the markers in the glTF `extras` of the animation:
     `{"markers": {"flat": 0.0, "folded": 3.0, …}}` (seconds). Marker order
     is the order of the times. Every time lies within the clip, and two
     markers at the same time are an error. A segment runs from one marker
     to the next, so a scene that resumes after a gap starts with its own
     marker (`grow-start` before `grow`);
   - opacity and intensity, which glTF cannot animate in a standard way, as
     sampled curves in the same `extras`:
     `{"fades": {"<node>": {"t": [...], "opacity": [...], "intensity": [...]}}}`.
     Each curve is linear between samples and held at its ends. A node
     without a curve stays at opacity 1 and intensity 1.
   
   A small `materials` hint in `extras` per node (`plate`, `slit`, `layer`,
   `dome`) tells the player which shared material to use. The output is
   copied to `public/presentations/snf-timbatec-2026-12/scene.glb`.
2. **Player (TypeScript, site, generic):** a second scene kind in
   `src/lib/deck-scene/` (for example `gltf-runtime.ts`), mounted by the same
   client when the deck's `scene.ts` exports
   `{ kind: "gltf", src: "/presentations/<deck>/scene.glb" }`. It loads the
   file with GLTFLoader and drives the clip with THREE.AnimationMixer. On a
   slide change it moves from the current marker to the slide's marker:
   - the target is the marker right after the current one: play the segment;
   - any other forward move (a skip, or the jump from chapter 6 to `s-mor2`):
     set the time to the marker just before the target, then play that last
     segment;
   - backward: set the time to the target instantly.

   The current marker is the target of the last request. A request that
   arrives while a segment plays first sets that segment to its end, then
   applies the rules above. While the file loads, requests only update the
   target; once loaded, the scene is set to that marker instantly.

   Each part gets its own clone of the shared material keyed by the
   `extras` hint, so the player can apply its opacity and intensity curves
   every frame. Intensity scales the colour fed to bloom, so one slit can
   glow brighter than five others. Materials otherwise come from the shared
   edge-line material and bloom of the device scene. It uses the glTF
   camera and keeps its aspect on resize. It knows nothing about plates.
   Reduced motion sets every marker instantly. Rendering stops when no
   segment is playing, after one frame is drawn for every instant set, the
   first placement and every resize.
3. **Slide YAML:** `scene: { clip: main, to: <marker> }`. The plugin
   (`src/lib/vite-presentation-slides.ts`) accepts either the device shape
   (`view`, `lit`, `links`) or the glTF shape (`clip`, `to`), never a mix.
   `refs.ts` checks that the shape matches the deck's scene kind (device
   shape on a device deck, glTF shape on a glTF deck), and that clip and
   marker exist. Both are logged in dev and covered by the existing unit
   test over decks with scene slides (the test reads the markers from the
   `.glb`).
4. **Deck scene file:**
   `src/components/decks/snf-timbatec-2026-12/scene.ts`, three lines that
   point at the `.glb`.

The device scene (GKR) is unchanged.

### File contract (both tracks build against this)

- glTF 2.0 binary, Y up, metres. One scene; one animation named `main`.
- One camera node named `camera` (perspective, `yfov` in radians, aspect
  16:9 as authored; the player overrides the aspect), animated in `main`.
- `animations[0].extras`:
  `{"markers": {"<name>": <seconds>, …}, "fades": {"<node name>": {"t": [...],
  "opacity": [...], "intensity": [...]}}}`. `opacity` and `intensity` are
  each optional per node; `t` is strictly increasing. A fade applies to the
  node and everything under it, multiplied down the tree.
- Node `extras.material` is one of `plate`, `slit`, `layer`, `layer-fill`, `dome`; it
  applies to the node's own mesh and is inherited by children without one.
  - `plate`: triangles; dark fill plus amber outline.
  - `dome`: triangles; faint fill plus amber outline.
  - `slit`: triangles; warm-white emissive, bloom, intensity-scaled.
  - `layer`: `LINES` primitive; muted lines.
  - `layer-fill`: triangles; a dim warm band for a CLT cross layer (2 and 4), no outline.
- Node `extras.outline: "all"` on a `plate` keeps the outline edges it shares with a
  slit (by default those are dropped, and the slit's glow stands in for them).
  Used on dome plates, whose slits are too thin at dome scale to show the edge.
- Outlines are not in the file. The player draws, per primitive, every edge
  used by one triangle only, plus every edge whose two faces differ by more
  than 20° (vertices welded by position, as `THREE.EdgesGeometry` does). So
  each plate is its own primitive, and a solid plate is a closed box. For a
  morphing primitive the edge set is the union over the base shape and each
  target at weight 1; the outline follows the morph (recomputed on the CPU
  while weights change).
- Node names are unique and stable; markers use the names in the timeline
  below, plus `grow-start`.

## Look

- Palette of `phd-progress-2026-11`: amber `#e0a458`, warm white `#f2efe9`,
  muted `#a49e92`. Blue `#85b7cb` is kept for the co-design diagram's
  "tests" colour and is not used in the scene.
- Plates are solid near-black fills (they occlude) with amber edge lines.
- CLT layers are five muted lines along each plate edge, faded out in the
  dome views.
- The glue slit is warm white with bloom, the one bright accent. In the node
  views every glued edge at the node lights; the edge followed from chapter 1
  stays the brightest.
- Domes have amber edges and faint fills.
- The background is the deck's dark one. There is no text in 3D.

## The timeline (clip `main`)

| Slide | Marker | What plays |
|---|---|---|
| `s-ts3a` | `flat` | The start. The camera looks along the joint, in section: two flat plates, five layers, 100 mm, meeting edge to edge, the slit lit. The TS3 side-by-side joint. |
| `s-fld1` | `folded` | Still in section, the plates rotate about the shared edge to 150° between them. The slit follows. |
| `s-val2` | `tri-node` | The camera orbits up until the glued edge is seen along its length: two triangular plates side by side, one long slit. Rising further, four more triangles fade in, and the edge turns out to run from a node of six plates. The followed edge stays brightest; the other five glow fainter. |
| `s-va2b` | `tri-dome` | The camera pulls out while the triangle dome grows ring by ring from that node. |
| `s-val3`, `s-va3b` | `quad-node`, `quad-dome` | The previous dome fades. Same move for planar quads: 4 plates at the node. |
| `s-val4`, `s-va4b` | `hex-node`, `hex-dome` | Same for planar hexagons: 3 plates at the node. |
| `s-val5`, `s-va5b` | `mix-node`, `mix-dome` | Same for a hexagon-and-quad mix (Bagger 2010), at a transition node. |
| `s-val1` | `nodes` | The chapter's summary: the four nodes side by side, 6 / 4 / 3 / mixed. |
| `s-mor2` | `grow` | Chapter 7, after a gap, from `grow-start`: a creased dome rises as fold height grows against a fixed span; the creases deepen and the joint angles change. |

Geometry rules for the exporter:
- The six-triangle node's height is set so that two adjacent triangles meet
  at exactly 150°. The section plane of `flat` and `folded` cuts their
  shared edge square, so the angle seen in section is the true angle between
  the plates.
- All four domes share one span and rise.
- Where topology changes (plates to node, node to dome, dome to the next
  node), plates fade, scale and assemble. The fold and the `grow` sequence
  are true morphs.
- Each segment runs 2 to 4 s.

## Fallbacks

These are as for the device scene: WebGL missing or the `.glb` failing to
load leaves the slides static on black, `three` loads only for scene decks,
and everything is bundled with no CDN. A slide whose marker is unknown logs
in dev and leaves the scene where it is.

## Testing

- Plugin tests: the glTF shape emits the prop; a mixed or partial shape
  errors.
- Reference tests: an unknown clip or marker in a fixture `.glb`; a device
  shape on a glTF deck and a glTF shape on a device deck.
- Player unit tests (marker logic, no WebGL): next marker plays; a skip sets
  the marker before the target and plays; backward sets instantly; a request
  mid-segment ends that segment first; markers out of the clip or at equal
  times are rejected; a fade curve is held at its ends.
- Exporter: a test that every marker named in the deck exists in the `.glb`,
  that the 150° dihedral holds within 0.1°, and that every fade curve names
  an existing node.
- In the browser, on the dev server, with expected results:
  - forward through chapters 1 and 2 plays every segment;
  - `tri-node` shows four triangles fading in and one slit brighter than
    the other five (the acceptance case for fades);
  - back sets the previous marker at once;
  - a direct load of `s-va3b` shows `quad-dome` with no motion;
  - a rapid forward-forward-back ends on the right marker with no leftover
    motion;
  - the jump from chapter 6 to `s-mor2` plays only `grow-start` → `grow`;
  - the presenter window stays in sync;
  - resize while idle redraws;
  - reduced motion shows each marker's final frame.
- `pnpm check:decks` and `pnpm build` pass, and the GKR deck behaves as
  before.

## Docs

- `docs/slides/AUTHORING.md`: the glTF shape of `scene:`.
- `creating-presentations` worker reference: use `clip` and `to` with
  markers from the deck's `.glb`.
