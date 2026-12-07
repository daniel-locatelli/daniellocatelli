# From flat to folded: the glued CLT joint at an angle

- Occasion: SNF CEDD meeting, Friday 2026-12-18, 13:00–15:00, ETH HIB. Daniel's
  talk is 20 minutes; the rest of the two hours is discussion. English.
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

## Arc

Target 18 minutes, leaving 2 minutes of margin for brief answers, video
transitions and the handoff.

0. Opening (1.5 min): cover with the claim, and Antonia's question as the
   thread of the talk. One slide on TS3 as the starting point: the flat TS3
   butt joint drawn beside one proposed folded joint, same scale. The
   difference between the two is what the research is about. No question
   here: Steffen knows the TS3 basics, so the slide only sets the scene.
1. HIL case study and agentic workflow findings (2.5 min): the zone-G roof;
   agent-made plate designs whose plates do not close. Show **one failed seam**
   up close and name what caused the mismatch (non-planar faces, neighbouring
   plates missing a shared edge, or both). Story with images, no benchmark
   pass rates. Question *(hold)*: which of these failures would a fabricator
   catch first?
2. Hexaplan as the solution (2.5 min): planar hexagonal meshing (an independent
   PH-CPF implementation), a Python-native solver that LLMs can drive, plus a
   Hexaplan skill for agents (to be built before the meeting). Show the
   **same seam** from chapter 1 in the Hexaplan geometry: faces planar **and**
   neighbouring plates meeting on a shared edge — both failures, resolved by
   construction. Question *(hold)*: what does a planar-hex shell still need
   before it is buildable with glued joints?
3. Typology and angle study, in progress (4.5 min, the core):
   - **Convention first.** One labelled joint cross-section: the bevel cut on
     each panel's edge versus the angle between the two panels, with the flat
     reference (flat = 180° dihedral, or 0° kink; pick one and say it). Use the
     same symbol as `beta` in chapter 4. State what the current 3–14° figure
     is (a per-panel bevel) and convert it to the panel-to-panel angle.
   - **One typology in section**, with span, rise (fold height), panel layout
     and the resulting joint angles. This is the step from the span to
     fold-height rule of thumb (about 1:10, as for beams, using the fold depth
     as the height) to angles: the same span and rise give different joint
     angles depending on how many joints share the change in slope.
   - A fold-height animation (Hexaplan): vary fold height against span, watch
     the angles change.
   - The typology catalogue as the way to widen the set beyond the current
     geometry test set.
   Question to Antonia and Steffen: does this section show a case the test
   set misses?
4. The formula (2.5 min): how Antonia's study enters our workflow.
   `joint_capacity(alpha, beta, thickness, clt_layup) -> f_t, f_m, f_r` and
   `joint_ok(N, V, M, capacity, safety_margin) -> bool`, with a **legend**:
   `alpha` grain angle at the joint, `beta` angle between the panels (the
   symbol from chapter 3), `f_t` / `f_m` / `f_r` tension, bending and rolling
   shear capacities; `N`, `V`, `M` normal force, shear and bending at the
   joint. One worked example load case with placeholder numbers (not
   Antonia's data). A hypothesis built in now, replaced by the calibrated
   version later. Question to Antonia: which of these can your tests
   calibrate, and does the check need an N–V–M interaction rather than one
   check per mode?
5. Morphogenetic design (2 min): the idea only, through animations. The coral
   differential-growth video as the reference (local rules, global form),
   then **new** animations of plates growing on a surface with Hexaplan. No
   ongoing morphogenetic research results. Question *(hold)*: which local
   rule would you want the growth to respect first — a fold height, a
   minimum angle, a maximum plate size?
6. The organisation flip, still being digested (2.5 min): what Daniel learned
   — what agents do, where knowledge lives, how to set up agentic workflows —
   turned around: how will agentic workflows change the structure of existing
   timber companies? Which gates still need people, and for how long? With
   formal proofs (Lean, concept only), agents gain certainty **relative to the
   model**: the proof shows the design meets the inequalities written down,
   under the loads, strengths and joint model assumed. The engineer's role
   moves from signing off the design to signing off the model — and signing
   off the model explicitly includes checking that its loads, joint details
   and assumptions **apply to this project**. That is closer to today's
   practice, but systematic; "no report at the end, because the system holds
   the record" is Daniel's deliberate provocation. Questions *(hold, open the
   discussion)*: to Zöllig, as the founder of a group of timber companies —
   where in his companies would agentic workflows land first, and which gates
   would he keep human? To the room: who signs off that the model applies to
   a given project?
   (Who holds the log is a discussion point, not a slide: tamper-evident
   history does not need a blockchain — hash-chained, signed, timestamped
   logs held by a trusted party, authority or certifier, do it.)
7. Close (30 s): back to the thread. Question to Antonia: which angles would
   you include in a first test series, and what evidence would make you
   extend that range?

## Materials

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
- Rehearse to 18 minutes; 20 is the hard limit.
- To build before the meeting: the Hexaplan skill for agents, the new plate
  animations.
