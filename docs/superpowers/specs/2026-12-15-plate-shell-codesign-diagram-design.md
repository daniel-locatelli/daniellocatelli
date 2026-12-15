# Plate-shell co-design diagram

Slide `s-ffd1` (chapter 06 Form finding) of the draft deck
`src/content/teaching/en/_snf-timbatec-2026-12/deck.mdx`, for the SNF CEDD
meeting on 2026-12-18. Brief: `docs/talks/snf-timbatec-2026-12/brief.md`.
Decided with Daniel on 2026-12-14 and 2026-12-15.

## Purpose

One clean diagram of form finding for glued CLT plate shells. It shows every
variable that form finding negotiates, and who decides each one today: the
checker, Antonia's joint tests, or nobody yet. The "open" cells are the
questions raised at the close of the talk.

## References

- Daniel's ITECH diagram (Building Across Scales):
  `src/assets/content/research/building-across-scales/FinalDiagram_v4_02_Material.png`.
  This is the model for the layout, the two halves, the inputs and outputs,
  and the icon style.
- The ICD/ITKE co-design diagram:
  `src/assets/content/teaching/digital-futures-2026/deck/icd-itke-codesign-diagram-inverted.png`.
  This is the model for cells that interlock around one centre.

## Layout

- A circle split horizontally. The upper half is titled **Plate system** and
  the lower half **Production system**.
- **Design inputs** enter from the left on a dashed arrow. **Fabrication
  output** leaves on the right.
- The centre is **Form finding**, with a small agent mark.
- Each half has two rings. The inner ring, next to the centre, holds the
  cells that form finding moves directly. The outer ring holds the cells that
  follow from them.

| Half | Inner ring | Outer ring |
|---|---|---|
| Plate system | Span and fold height; Tessellation / valence; Joint angle | Structural analysis; CLT layup and thickness; Glued joint |
| Production system | Gap at an angle; Nesting; Segments and assembly | BTLx / CNC; Plate size and transport; Plate price; Adhesive price; Fabrication time; Carbon balance; Sealing and fixing |

That is 16 cells. Each has one line icon and a label of one to four words.

## Who decides: the ring

A thin arc on the outer edge behind each cell, in one of three colours:

| Decided by | Cells |
|---|---|
| Checker (amber) | Tessellation / valence (includes planarity); CLT layup and thickness; Plate size and transport; BTLx / CNC |
| Tests, Antonia (a second hue) | Joint angle; Glued joint |
| Open (grey, dashed) | Span and fold height; Structural analysis; Nesting; Plate price; Adhesive price; Fabrication time; Carbon balance; Gap at an angle; Sealing and fixing; Segments and assembly |

Structural analysis is open because the checker's bearing and connectivity
rules test the topology of the load path, not its capacity. The legend is
three swatches labelled `checker`, `tests` and `open`.

## Arrows

Short and unlabelled, drawn only where one variable drives another:

- Span and fold height → Joint angle
- Tessellation / valence → Joint angle
- Joint angle → Glued joint
- Joint angle → Gap at an angle
- Gap at an angle → BTLx / CNC
- Glued joint → Structural analysis
- Nesting → Plate price, Fabrication time, Carbon balance
- Sealing and fixing → Carbon balance, Segments and assembly

## Cell meanings (for drawing the icons; none of this goes on the slide)

- **Gap at an angle:** the milled recess along a bevelled edge must still
  close to a minimal, continuous slit for the resin. TS3 is a casting joint,
  not a pressed one. Icon: two bevelled plate edges with the slit between
  them.
- **Sealing and fixing:** keeping the resin from running out of an inclined
  slit (today: tape, which adds waste and carbon), and holding the plates
  still while the resin cures. Icon: the slit with a tape strip and a small
  holding bracket.
- **Carbon balance:** carbon stored in the CLT plates against the embodied
  carbon of the adhesive (and the tape). Icon: a plate with a downward arrow
  beside a glue drop with an upward arrow.
- **Segments and assembly:** where the joints are made (large prefabricated
  segments, or plate by plate on site) and how the shell goes up. Icon: a
  shell segment on a crane hook.
- **Tessellation / valence:** a node of three hexagonal plates.
- **Span and fold height:** a folded section with span and height marks.
- **Joint angle:** two plates with the angle between them marked.
- **Glued joint:** a joint section with bending and tension arrows.
- **CLT layup and thickness:** a 5-layer plate in section.
- **Structural analysis:** a small plate mesh with a stress gradient in line
  hatching.
- **Nesting:** irregular plates nested on a rectangular CLT panel.
- **Plate price, Adhesive price, Fabrication time:** a plate, a glue drop and
  a clock, each with a small currency mark.
- **Plate size and transport:** a truck carrying a plate.
- **BTLx / CNC:** a milling bit.

## Style and text

- The deck style (`phd-progress-2026-11`): dark background, amber lines.
- Icons are custom isometric line drawings, drawn as SVG at the line weight
  of the ITECH icons. Do not use an icon library.
- **The only text allowed** is the 16 cell labels, the two half titles, the
  two arrow labels, "Form finding" and the three legend words. There are no
  captions, callouts, explanatory sentences, numbers or footnotes, on the
  slide or around the diagram.
- Built with the `diagram-design` skill as an SVG that the slide imports.

## Done when

- The slide renders in the dev deck with only the text allowed above.
- All 16 cells, both half titles, the inputs and outputs, the centre, the
  ring colours and the arrows match this spec.
- Daniel approves it in the browser.
