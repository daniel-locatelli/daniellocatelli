# Deck 3D scene from glTF: design

Date: 2026-12-15. Extends `2026-12-09-deck-3d-scene-design.md`. First use is
the draft deck `_snf-timbatec-2026-12` (presented 2026-12-18): chapters 1, 2
and 7. Decided with Daniel on 2026-12-14 and 2026-12-15.

## Goal

A deck can drive its 3D scene from one `.glb` file. Each slide names a marker
on a clip, and moving to the slide plays the clip from where it stands to that
marker. The website learns this once. A new deck adds a `.glb` and markers,
not TypeScript. The geometry is made in Python, outside the site.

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
     `{"markers": {"flat": 0.0, "folded": 3.0, …}}` (seconds).
   
   A small `materials` hint in `extras` per node (`plate`, `slit`, `layer`,
   `dome`) tells the player which shared material to use. The output is
   copied to `public/presentations/snf-timbatec-2026-12/scene.glb`.
2. **Player (TypeScript, site, generic):** a second scene kind in
   `src/lib/deck-scene/` (for example `gltf-runtime.ts`), mounted by the same
   client when the deck's `scene.ts` exports
   `{ kind: "gltf", src: "/presentations/<deck>/scene.glb" }`. It loads the
   file with GLTFLoader and drives the clip with THREE.AnimationMixer. On a
   slide change it plays from the current time to the slide's marker:
   - forward to the next marker: play the segment;
   - backward, or a jump of more than one marker: set the time to the marker
     instantly;
   - arriving at a marker after a gap in the clip (chapter 7): set the time
     to the start of the segment that ends at the marker, then play.
   
   It uses the glTF camera and keeps its aspect on resize. Materials come
   from the shared edge-line material and bloom of the device scene, keyed by
   the `extras` hint. It knows nothing about plates. Reduced motion sets every
   marker instantly. Rendering stops when no segment is playing.
3. **Slide YAML:** `scene: { clip: main, to: <marker> }`. The plugin
   (`src/lib/vite-presentation-slides.ts`) accepts either the device shape
   (`view`, `lit`, `links`) or the glTF shape (`clip`, `to`), never a mix.
   `refs.ts` gains a check for an unknown clip or marker, logged in dev and
   covered by the existing unit test over decks with scene slides (the test
   reads the markers from the `.glb`).
4. **Deck scene file:**
   `src/components/decks/snf-timbatec-2026-12/scene.ts`, three lines that
   point at the `.glb`.

The device scene (GKR) is unchanged.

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
| `s-mor2` | `grow` | Chapter 7, after a gap: a creased dome rises as fold height grows against a fixed span; the creases deepen and the joint angles change. |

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
- Reference tests: an unknown clip or marker in a fixture `.glb`.
- Exporter: a test that every marker named in the deck exists in the `.glb`,
  and that the 150° dihedral holds within 0.1°.
- In the browser, on the dev server: forward through chapters 1 and 2, back,
  a direct load of a mid-chapter slide, a rapid forward-back, the jump from
  chapter 6 to `s-mor2`, the presenter window in sync, resize, and reduced
  motion.
- `pnpm check:decks` and `pnpm build` pass, and the GKR deck behaves as
  before.

## Docs

- `docs/slides/AUTHORING.md`: the glTF shape of `scene:`.
- `creating-presentations` worker reference: use `clip` and `to` with
  markers from the deck's `.glb`.
