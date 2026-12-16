# From flat to folded: the glued CLT joint at an angle

- Occasion: SNF CEDD meeting, Friday 2026-12-18, 13:00–15:00, ETH HIB. Antonia
  goes first with a recap and her case studies (30 min each). Daniel's talk aims
  for 25 minutes, 30 the hard limit (revised 2026-12-14); the rest is
  discussion. English.
- Audience: the SNF team — Antonia Schoch (IBK, runs the joint tests), Steffen
  Franke (IBK, co-applicant), and the GKR side (Oliver Bucklin, possibly Fabio
  Gramazio) — plus Stefan Zöllig, founder of Timbatec and of TS3 AG (2014), the
  butt-glued joint system for flat CLT slabs, developed with ETH Zurich and BFH;
  he remains on TS3's board. He knows glued side-by-side joints in **flat**
  slabs — process, assembly, approval — better than anyone in the room. He has
  no knowledge of joints at an angle: that gap is why this research exists.
  Never ask him for angle limits. He does not know our design tools or agentic
  workflows either. Steffen Franke also took part in the TS3 research (per
  Daniel), so basic TS3 questions — process, gluing, approval — are already
  answerable inside the team: never ask Zöllig those. Ask him what only he
  can answer: the view of a founder who took a glued joint from research to
  market and runs a group of timber companies.
- Claim: TS3 made glued side-by-side joints work for flat CLT slabs; we are
  building the design tools that take the same joint into folded and faceted
  plate structures, and we need to know which angles the joint can carry.
- Thread: Antonia's question — *which angles should the tests cover?* — is
  posed on the opening slide and answered-in-progress in chapter 3; the talk
  ends by handing it back to her.
- Purpose: not a pitch. The meeting is for **feedback on the development**,
  above all for Antonia. Each chapter ends with one concrete question; those
  marked *(hold)* are parked for the discussion, not answered during the talk.
- Style: `phd-progress-2026-11` (section covers, code-styled formula slide,
  dark background with amber line drawings).

## How the TS3 joint works (Daniel, 2026-12-15)

TS3 is a casting joint, not a pressed one: no pressure is applied. The panel
edges are milled with a small recess so that, when the two panels touch, a
minimal continuous slit remains; the resin is poured into it. At an angle the
problems are (1) milling a recess along a bevelled edge that still closes to
a minimal continuous slit, and (2) sealing the slit so the resin does not run
out (today: tape, which adds waste and carbon) and fixing the plates so they
do not move while it cures. Never describe the joint as pressed or clamped.

## Arc

Revised 2026-12-14. Target 25 minutes, 30 the hard limit; Antonia's recap
comes first. One continuous 3D plate scene carries chapters 1 to 3 (and 7 if
it fits): each slide sets a state and the plates animate from the previous
one, as the device scene does in `gkr-prototyping-lab-2026-12`
(`src/lib/deck-scene/`). The scene needs a new plate scene type: plates as
CLT slabs with visible layers, glue interfaces, parametric fold angle,
node families, and full domes; camera moves between close-up and overview.

0. Opening: cover, then Antonia's question as the thread.
1. From flat to folded (3D): two flat square plates with the glued TS3
   interface; on the next slide the plates fold to an angle, parametrically.
2. Valence (3D): the two plates morph into the node families of the 2D
   `Valence.astro` slide (6 triangles, 4 quads, 3 hexagons) and into a mixed
   hex-and-quad tessellation (Bagger 2010). For each family one continuous
   animation: zoom in on the node, explain the complexity of that connection,
   zoom out to a full dome in the same tessellation. Introduce valence and
   multi-layer plate structures.
3. Hexaplan, current status: what it does now, the solver agents can call.
4. Angles: the typology study Antonia asked for, run in a parallel session
   (handoff of 2026-12-14): a large variety of typologies, their joint
   angles, the convention (bevel vs angle between plates).
5. The Agent Design Benchmark and its findings: task, limits, the checker
   as a diagram, passing is not good, v0 to v4, valid v4 designs (as revised
   earlier on 2026-12-14). Live v4 gallery linked from the last slide.
6. Form finding as a diagram (diagram-design skill), modelled on the ICD
   co-design diagram: structure, nesting, plate price, adhesive price,
   fabrication and assembly, gluing at an angle.
7. Morphogenetic design: the coral reference, then a morphing structure.
8. Close: back to Antonia's question, with the open questions: how will it
   be fabricated (large prefab pieces assembled on site?), how will nesting
   and packing be done, how is gluing done when plates meet at an angle.
   Then the live v4 gallery (designs only).

Skipped for now: the formula chapter (Antonia's model, 5-layer 100 mm CLT,
bending and tension, comes from her first) and the organisation chapter.

## Materials

- Anne Bagger (2010), Plate shell structures of glass: Studies leading to
  guidelines for structural design, PhD thesis, DTU, BYG-Rapport R-221,
  https://orbit.dtu.dk/en/publications/plate-shell-structures-of-glass-studies-leading-to-guidelines-for/:
  the mixed tessellation, chapter 2.
- Helmut Pottmann, Yang Liu, Johannes Wallner, Alexander Bobenko and Wenping Wang (2007), Geometry of multi-layer freeform structures for architecture, ACM Transactions on Graphics 26, 65, https://doi.org/10.1145/1276377.1276458:
  valence and multi-layer plate structures, chapter 2.
- `src/components/decks/phd-progress/Valence.astro`: the 2D valence figure
  that chapter 2 turns into 3D.

- `src/assets/content/teaching/phd-progress-2026-09/hil-solution-0{1,2,3}-*`
  (modules, outside, inside, FEA): HIL designs, chapter 1.
- `src/assets/content/teaching/phd-progress-2026-11/hexaplan-five-surfaces.png`:
  Hexaplan on five surfaces, chapter 2.
- `src/content/teaching/en/phd-progress-2026-11/deck.mdx`, slide "A formula as
  a hypothesis, built in now, swapped later": the formula, chapter 4; reuse its
  `pp-code` markup.
- `public/media/research/differential-growth-in-corals/morphogenetic_-design-system_720p.mp4`
  and `differential-growth.mp4`: coral reference, chapter 5.
- New plate animations (to be made, Hexaplan): chapter 5, and fold-height
  stills for chapter 3.
- Hexaplan repo `C:\repos\github\daniel-locatelli\hexaplan`: chapter 2.
- Lean spike `C:\repos\gitlab\daniellocatelli\phd\studies\2026-12-lean-clt-slab\`:
  one certified bending inequality for a CLT strip, chapter 6 (concept only).
- Thought store (read with the `thoughts` skill):
  - `PhD/Workstreams/2026-12-04_glued-clt-joints.md` and
    `PhD/Ideas/2026-12-04_angle-study-for-antonia.md`: chapter 3.
  - `PhD/Ideas/2026-12-07_span-to-fold-height-rule-of-thumb-for-plate-structures.md`:
    chapters 3 and 5.
  - `PhD/Workstreams/2026-12-04_hexaplan.md`,
    `PhD/Ideas/2026-12-07_hexaplan-skill-for-agents.md`: chapter 2.
  - `PhD/Workstreams/2026-12-04_morphogenetic-shell.md`: chapter 5.
  - `PhD/Workstreams/2026-12-04_organisations-benchmark.md`: chapter 6.
- TS3 sources, Zotero exports in `C:\repos\gitlab\daniellocatelli\phd\references\`
  (approval Z-9.1-917, TS3 standard detail, TS3 data sheet, papers on
  butt-joint bonding and adhesively bonded CLT panel connections): chapter 0.
  Every citation on a slide goes through `citing-sources` first.

## Constraints

- Unlisted deck.
- No unpublished agent-benchmark numbers (publication on hold until about
  2027-02 at Bucklin's and Gramazio's request); HIL findings as images and
  story only.
- No Antonia test data without her agreement; the formula slide shows
  signatures only.
- Angle study and organisation chapter are presented as in progress.
- Never "100% confidence": certainty is relative to the model.
- Rehearse to 25 minutes; 30 is the hard limit. Antonia's recap comes first:
  do not repeat what she covers.
- On the day: start the v4 gallery (`npm start` in `viewer/gallery` of
  `agent-design-benchmark`) before the talk; browse designs only.
- To build before the meeting: the Hexaplan skill for agents, the new plate
  animations.
