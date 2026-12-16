# Slide authoring guide

Decks live at `src/content/<collection>/<locale>/<slug>/deck.mdx`. Each slide is either a **YAML fence** (preferred for ~80% of slides) or a **JSX block** using the components in `src/components/slides/` (escape hatch for complex composition). Both surfaces coexist in the same file and produce the same runtime output.

Use YAML by default. Drop to JSX only when the slide needs multiple positioned children, custom layouts, or anything YAML cannot express.

Every YAML fence is a slide; there is no longer a separate `title`, `text`, or `image-row` type. The discriminator `type:` field was removed once the variants collapsed into one. For historical context, see `docs/superpowers/plans/2026-05-14-unified-slide-type-with-markdown.md`.

## How the plugin works

`src/lib/vite-presentation-slides.ts` is a Vite `transform` plugin (enforced `pre`) that pre-processes `*/deck.mdx` files before MDX parses them. It walks every `---\n...\n---` fence in the file body, parses the YAML, and rewrites it to a `<Slide>` JSX element:

- The **first** fence at the top of the file is the deck-level Astro frontmatter (`Name`, `Description`, `DateStart`, `Event`, `Language`). The plugin leaves it alone.
- Every **subsequent** fence is a slide. The plugin always emits `<Slide>` (with appropriate props and children).
- If a fence fails to parse as YAML or yields a non-object, the plugin leaves it untouched. Invalid YAML degrades gracefully.

The plugin only transforms files matching `*/deck.mdx`. Other MDX files in the project are unaffected.

## File structure

Every `deck.mdx` follows this skeleton:

```mdx
---
Name: "Display name shown on the teaching page"
Description: "Short description for cards and search"
DateStart: "YYYY-MM-DD"
Event: Event name
Language: Português | English | Deutsch
---

import Slide from "@/components/slides/Slide.astro";
import SlideMarkdown from "@/components/slides/SlideMarkdown.astro";
import SlideNotes from "@/components/slides/SlideNotes.astro";
import SlideImage from "@/components/slides/SlideImage.astro";
import SlideVideo from "@/components/slides/SlideVideo.astro";
// Imports rule: the YAML plugin emits `<Slide>` for every fence, plus
// `<SlideMarkdown>` (`text:`), `<SlideNotes>` (`notes:`), `<SlideImage>`
// (`slideImage:`) and `<SlideVideo>` (`slideVideo:`), and injects any of these
// imports the deck lacks. JSX you write by hand is not covered: a component it
// uses without an import makes MDX silently render an empty <main>, so keep
// the imports above for hand-written slides.

import cover from "@/assets/content/teaching/<slug>/<image>.jpg";
// ...more asset imports

---
title: Deck title
subtitle: Optional subtitle
image: cover
imageAlt: Description for screen readers
---

---
text: |
  # Big Headline

  A paragraph of body text beneath it.
---

<Slide>
  {/* JSX escape hatch for composed slides */}
</Slide>
```

A leading underscore on the slug folder (e.g. `src/content/teaching/en/_demo/`) excludes the deck from routing. Use this for fixtures or in-progress drafts.

## Authoring a slide

The full field set:

| Field | Type | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `title` | string | no | | Top-left chrome pill |
| `subtitle` | string | no | | Top-left chrome pill, below title |
| `image` | binding or URL | no | | Background image; bare identifier resolves to a JS import binding |
| `imageAlt` | string | required if `image` set | | Screen-reader text |
| `imagePosition` | string | no | `"center"` | CSS `object-position` value |
| `darkText` | boolean | no | `false` | Use zinc-950 chrome text on light backgrounds |
| `copyright` | credit line or credit line[] | no | | Bottom-left credit. See [credit lines](#credit-lines). |
| `fit` | `"cover"` or `"contain"` | no | `"cover"` | Background `object-fit` |
| `overlay` | `"<color>/<alpha>"` | no | | Full-bleed dimming layer at z-5. Color is `black` or `white`; alpha is 0-100. Example: `black/50`. |
| `images` | array | no | | 2-4 image items; renders as a grid. See [image grids](#image-grid-backgrounds). |
| `gap` | `"none"` \| `"sm"` \| `"md"` \| `"lg"` | no | `"sm"` | Spacing between images in a grid |
| `text` | markdown string | no | | Centered primary text via `SlideMarkdown`. See [the text field](#the-text-field-markdown-subset). |
| `slideImage` | object | no | | Foreground positioned image. See [foreground composition](#foreground-composition). |
| `slideVideo` | object | no | | Foreground positioned video. |
| `notes` | string | no | | Emitted as `<SlideNotes>` child. Shown in notes mode. |
| `id` | string | no | | Stable handle `s-xxxx` used by the deck editor and Claude. Never change it by hand. |
| `chapter` | string | no | | Set on the slide that opens a chapter; the chapter's display title. |
| `chapterId` | string | with `chapter` | | Stable chapter handle `c-xxxx`; never changes when the chapter is renamed. |
| `prompt` | string | no | | Draft request for Claude ("what goes here"). Removed when its chapter is sent. Never rendered. |
| `scene` | object | no | | 3D scene state: `view`, `lit`, `links` (device scene) or `clip`, `to` (glTF scene). Needs the deck's `scene.ts`. See [scene slides](#scene-slides-3d). |

`notes:` renders as a `position: fixed` overlay and does not compete with the slide's centered content.

When `image:` and `images:` are both present, `images:` wins and `image:` is ignored.

## The `text:` field: markdown subset

The `text:` field accepts a markdown string (use a YAML block scalar `|` for multi-line content). It renders centered in the slide via `SlideMarkdown` at z-10, above any `overlay:`.

**Supported elements:**

| Syntax | Renders as |
| --- | --- |
| `# Heading` | h1: large uppercase Montserrat hero |
| `## Heading` | h2: medium Montserrat |
| `### Heading` | h3: smaller Montserrat |
| `A paragraph` | body text, Poppins light |
| `> A quotation` | blockquote, left-border, italic |
| `**bold**` | strong |
| `*italic*` | emphasis |
| `- item` | unordered list, left-aligned |
| `1. item` | ordered list, left-aligned |

**Not supported** (stripped by the renderer): raw HTML, links, images, code blocks, tables, horizontal rules. Note that `---` conflicts with YAML fence syntax anyway, so horizontal rules cannot be used inside `text:` blocks.

### Blank lines and visual slots

Two authoring idioms produce visible vertical space:

**Whitespace-only lines as slots.** A line containing only whitespace (typed as `   ` in the source) is an explicit visual slot. Each slot inherits the heading prefix of the preceding content block, so an empty slot after a `## Heading` renders as an empty h2 of the same height as the heading itself. This is the idiom for progressive-reveal sequences where every line must occupy the same vertical position across slides:

```yaml
---
text: |
  ## Modelagem Associativa
  
   
  
   
---
```

```yaml
---
text: |
  ## Modelagem Associativa
  
  ## Design Paramétrico
  
   
---
```

Both slides above are exactly the same total height (three h2-tall rows). Lines align perfectly between them, so flipping between slides reveals each new line "in place" without the column shifting.

**Multiple blank lines for breathing room.** A run of two or more truly-empty lines (no whitespace in them) is treated as one block separator plus one spacer per additional blank. Use this when you just want a paragraph or two of extra space, without caring about exact alignment.

```yaml
---
text: |
  ## Heading


  Body paragraph with extra breathing room above it.
---
```

**Trailing blanks usually survive default `|`.** If your last "line" is a whitespace-only slot (i.e., you typed `   ` on the last line), `|` preserves it because the parser sees content on that line. Only pure trailing empty lines need `|+` (keep chomping) — and even then, the same effect is usually clearer to author as explicit slot lines.

### Examples

Text-only chapter divider:

```yaml
---
text: |
  # Design Computacional
---
```

Headline over a dark-overlaid background:

```yaml
---
image: bucky
imageAlt: Buckminster Fuller
overlay: black/60
text: |
  # Don't fight forces, use them!
---
```

Multi-element text slide:

```yaml
---
text: |
  ## Reproduzir Formas

  Reproduzir Processos

  Reproduzir Ecossistemas
---
```

Quote with context:

```yaml
---
image: bucky
imageAlt: Buckminster Fuller
overlay: black/60
copyright: AP Photo
text: |
  > "Don't fight forces, use them!"

  Buckminster Fuller
---
```

## Image grid backgrounds

Use `images:` instead of `image:` when you want a whole-slide grid of 2-4 images. The `image:` field is for single full-bleed backgrounds; `images:` splits the slide into equal-width cells.

```yaml
---
title: Models ByNature
subtitle: Workshop, registros
images:
  - src: img24
    alt: Models ByNature workshop, registro 1
  - src: img25
    alt: Models ByNature workshop, registro 2
  - src: img26
    alt: Models ByNature workshop, registro 3
---
```

Each item in `images:` accepts:

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `src` | binding or URL | yes | Bare identifier resolves to a JS import binding |
| `alt` | string | yes | Required for accessibility |
| `copyright` | credit line or credit line[] | no | Per-image credit, frosted pill at the cell's bottom-left corner |

Grid controls (set at the fence level, not per-image):

- `fit:` defaults to `"cover"` (fills each cell). Use `"contain"` to letterbox.
- `gap:` defaults to `"sm"`. Options: `"none"`, `"sm"`, `"md"`, `"lg"`.

For 5 or more images, multiple rows, or per-image `object-position`, drop to JSX.

## Foreground composition

A slide fence can carry `slideImage:` and `slideVideo:` as nested blocks. These render above the background and above any `overlay:`. Combined with `image:` (or `images:`), `text:`, and `notes:`, one fence can describe a full composition.

The plugin emits nested blocks as children of `<Slide>` in this order: `<SlideImage>`, `<SlideVideo>`, `<SlideMarkdown>`, `<SlideNotes>`.

### `slideImage:`

A foreground image (or animated GIF) positioned inside the slide canvas. Maps 1:1 to `<SlideImage>` props.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `src` | binding or URL | yes | Use `gif.src` (the `.src` accessor) to preserve GIF animation |
| `alt` | string | yes | Required for accessibility |
| `width` | string | no | CSS length, e.g. `"50%"` or `"320px"` |
| `height` | string | no | CSS length |
| `align` | enum | no | `"center"` (default), `"top"`, `"bottom"`, `"left"`, `"right"`, `"top-left"`, `"top-right"`, `"bottom-left"`, `"bottom-right"`. Ignored if `x` or `y` set. |
| `x` | string | no | CSS length, center-anchor horizontal override |
| `y` | string | no | CSS length, center-anchor vertical override |
| `class` | string | no | Extra Tailwind classes |

Example (GIF animation, vertically offset):

```yaml
---
title: Pavilhão O3
subtitle: Form finding dos domos
slideImage:
  src: o3FormFinding.src
  alt: Animação do form finding com Kangaroo, forçando as células a serem planas
  width: "40%"
  y: "52%"
notes: Usamos o Grasshopper para o form finding dos domos.
---
```

`o3FormFinding.src` (the `.src` accessor) passes the GIF as a raw URL string and preserves animation. A bare `src: o3FormFinding` would go through Astro's `<Image>` optimizer and lose the animation.

### `slideVideo:`

A foreground video positioned inside the slide canvas. Maps 1:1 to `<SlideVideo>` props. When no positioning props are supplied, fills the parent slide (full-bleed).

| Field | Type | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `src` | URL string | yes | | Path to the video; not binding-aware (videos live under `/public`, not as JS imports) |
| `type` | string | no | `"video/mp4"` | MIME type |
| `poster` | string | no | | Poster image URL |
| `loop` | boolean | no | `true` | |
| `autoplay` | boolean | no | `true` | |
| `muted` | boolean | no | `true` | |
| `controls` | boolean | no | `false` | |
| `playsinline` | boolean | no | `true` | |
| `preload` | `"none"` \| `"metadata"` \| `"auto"` | no | `"auto"` | |
| `fit` | `"cover"` \| `"contain"` | no | `"contain"` | |
| `blur` | boolean | no | `true` if `fit: contain` else `false` | Scaled-up blurred clone to fill letterbox space |
| `width` | string | no | | CSS length; omit for full-bleed |
| `height` | string | no | | CSS length |
| `align` | enum | no | `"center"` | Same 9 values as `slideImage.align`; ignored if `x` or `y` set |
| `x` | string | no | | CSS length, center-anchor override |
| `y` | string | no | | CSS length, center-anchor override |
| `class` | string | no | | Extra Tailwind classes |

Example (full-bleed):

```yaml
---
title: Models ByNature Workshop
subtitle: São Paulo, 2019
slideVideo:
  src: /presentations/digital-futures-2026/models-bynature-workshop-1.5x.mp4
---
```

Example (positioned):

```yaml
---
title: TFG FAUUSP
subtitle: Artigo IASS 2017
slideVideo:
  src: /presentations/computational-architecture-in-germany-uft/media9.mp4
  y: "55.43%"
  width: "100%"
  height: "50.03%"
  blur: false
---
```

### Centered titles, multi-line stacks, and quotes

All three patterns are authored via the markdown `text:` field (rendered by `SlideMarkdown`). There is no separate `slideText:` component.

Centered title:

```yaml
---
image: nasaBillIngalls
imageAlt: NASA / Bill Ingalls
overlay: black/50
text: "# Computação Material"
---
```

Multi-line stack with line-by-line buildup:

```yaml
---
text: |
  # Reproduzir Formas

  # ↓

  # Reproduzir Processos

  # ↓

  # Reproduzir Ecossistemas
---
```

Each `# Line` is its own h1 block; the blank lines between them are normal block boundaries. For progressive-reveal sequences where each slide adds one more line, use whitespace-only slot lines (`   `) for the empty positions so every slide is the same total height.

Quote with attribution:

```yaml
---
image: bucky
imageAlt: Buckminster Fuller
overlay: black/60
text: |
  > "Don't fight forces, use them!"

  ## Buckminster Fuller
---
```

The markdown blockquote (`>`) renders as a centered italic Poppins pull quote inside `.slide-md`; a following `## Author Name` line gives the attribution.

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
only on decks that have scene slides. The runtime is in `src/lib/deck-scene/`;
`_scene-demo` is the fixture deck.

### A baked glTF scene

A deck can instead play one `.glb` made outside the site (for example in
Python). Its `scene.ts` points at the file:

```ts
import type { GltfSceneDef } from "@/lib/deck-scene/types";
export default { kind: "gltf", src: "/presentations/<deck>/scene.glb" } satisfies GltfSceneDef;
```

A slide names a marker on a clip:

```yaml
---
title: Folded
scene: { clip: main, to: folded }
---
```

Moving to the marker right after the current one plays the clip between them;
any other forward move sets the marker before the target and plays the last
segment; moving back sets the marker at once. A deck uses one kind of scene:
`view` on a glTF deck, or `clip` on a device deck, fails `pnpm test:unit`, as do
unknown clips and markers (read from the `.glb`). The file format (markers and
fade curves in the clip's `extras`, material hints `plate`, `dome`, `slit`,
`layer`, `layer-fill` on nodes, `outline: "all"` on a plate that keeps the edges it shares
with a slit, outlines drawn by the player) is in
`docs/superpowers/specs/2026-12-15-deck-gltf-scene-design.md`. `_gltf-demo` is
the fixture deck; `scripts/make-gltf-scene-fixture.ts` writes its file.

## Credit lines

The `copyright` field (on the slide, and on each item inside `images:`) accepts:

- A **plain string**: `copyright: Gui Morelli` renders as `© Gui Morelli`. Write credits without "©" (`pnpm check:credits` enforces it). Public-domain creators listed in `src/lib/credit.ts` get no "©", and a name registered in `src/config/entities.ts` links to its sources page.
- A **link object** `{ name, href }`: renders the name as an external link, with the same `©` rule.
- An **array** mixing both forms: each item becomes its own line in the frosted-pill stack.

Link form in YAML:

```yaml
image: crownShyness
imageAlt: Timidez das copas em árvores Wana-Kwali
copyright:
  name: SAM EN CIMES
  href: "https://elaguyane.wordpress.com/2013/12/04/description-architecturale-wana-kwali/"
```

Quote the URL so YAML does not try to parse `://` as nested mapping syntax.

Multiple lines, mixed forms:

```yaml
copyright:
  - name: SAM EN CIMES
    href: "https://elaguyane.wordpress.com/2013/12/04/description-architecturale-wana-kwali/"
  - Photo retouched by Daniel Locatelli
```

## Field value rules

### Bare identifier vs string

- The **`image:`** field is binding-aware. A bare identifier like `cover` or a dotted member access like `coverImage.src` is emitted as a JavaScript expression referencing the matching `import`. URL-shaped strings (starting with `/`, `./`, `../`, `https://`, `http://`, `data:`, `blob:`) are emitted as string literals.
- The **`src:`** inside `slideImage:` is also binding-aware (same rules).
- **All other string fields** are emitted as JSON-stringified literals. Bare identifiers there emit as `"identifier"`, not as a binding reference.
- Booleans and numbers emit as JSX expression values (`{true}`, `{42}`).

### Quoting CSS lengths

YAML parses `50%` as a string but parses `50` as a number. Always quote percentages and unit-bearing values:

```yaml
# good
width: "50%"
height: "320px"

# bad: parses as the number 50; JSX emits width={50}
width: 50
```

### No JS expressions in YAML

YAML values are plain data. You cannot write `${VIDEO_BASE}/media1.mp4` in YAML; template literals are JSX-only. Workaround: inline the full URL string.

## Deck editor fields

`id`, `chapter`, `chapterId` and `prompt` exist for the dev-only deck editor and the `creating-presentations` skill. They work the same as JSX props: `<Slide id="s-k7f3" chapter="02 Method" chapterId="c-m3th" prompt={"..."}>`. Production renders none of them. Slides before the first `chapter` belong to the implicit chapter `Front` (`c-front`).

The deck-level frontmatter may set `Style:` to the slug of the deck whose look Claude should imitate (e.g. `phd-progress-2026-11`), or `new`.

Runtime state (chat threads, statuses, staged slides) lives in `.deck-work/<collection>/<locale>/<slug>/`, gitignored. `node --import tsx src/scripts/deck.ts <command> <deck key> ...` is the CLI over it (agents and scripts must call it this way; `pnpm deck <command>` is for humans, because pnpm adds its own lines to stdout, which breaks the one JSON object per line of `watch`); `src/lib/deck/` is the only code that edits a deck file.

## JSX escape hatch

Reach for JSX when:

- The slide has **multiple positioned children** (two images side by side, image plus custom text).
- The slide has **custom typography or layout** that does not map to any supported field.
- The slide needs a **template-literal `src`** in a video (YAML can't express template literals).

When you drop to JSX, use `<Slide>` as the outer container plus child components. The plugin leaves JSX blocks untouched, so JSX and YAML fences interleave freely in the same file.

### `<Slide>`

```tsx
interface Props {
  title?: string;
  subtitle?: string;
  image?: ImageMetadata | string;
  images?: { src: ImageMetadata | string; alt?: string; copyright?: CreditLine | CreditLine[] }[];
  imageAlt?: string;
  imagePosition?: string;       // default "center"
  darkText?: boolean;           // default false
  copyright?: CreditLine | CreditLine[];
  fit?: "cover" | "contain";    // default "cover"
  gap?: "none" | "sm" | "md" | "lg"; // default "sm"
  overlay?: string;             // "<color>/<alpha>", e.g. "black/50"
}
```

Accepts arbitrary children via `<slot />`. Children render above the background image but below the title/copyright chrome.

### `<SlideImage>`

Foreground image positioned inside a `<Slide>`. Accepts `ImageMetadata` or a string URL. Prefer the YAML `slideImage:` nested block for single positioned images; use the JSX form when the slide composes multiple positioned children or needs hand-crafted layout.

```tsx
type Align =
  | "center" | "top" | "bottom" | "left" | "right"
  | "top-left" | "top-right" | "bottom-left" | "bottom-right";

interface Props {
  src: ImageMetadata | string;
  alt: string;
  height?: string;              // CSS length
  width?: string;               // CSS length
  align?: Align;                // default "center"; ignored if x or y set
  x?: string;                   // center anchor, CSS length
  y?: string;                   // center anchor, CSS length
  class?: string;
}
```

If `src` is a string, renders a raw `<img>` (preserves GIF animation). If `src` is `ImageMetadata`, renders Astro's `<Image>` (optimized, but lossy for GIFs; use `gif.src` to opt into the raw path).

### `<SlideVideo>`

Foreground video positioned inside a `<Slide>`. Same positioning API as `<SlideImage>`. Prefer the YAML `slideVideo:` nested block for single videos; use the JSX form only when the slide composes multiple positioned children or needs a template-literal `src`.

```tsx
interface Props {
  src: string;
  type?: string;                              // default "video/mp4"
  poster?: string;
  loop?: boolean;                             // default true
  autoplay?: boolean;                         // default true
  muted?: boolean;                            // default true
  controls?: boolean;                         // default false
  playsinline?: boolean;                      // default true
  preload?: "none" | "metadata" | "auto";     // default "auto"
  fit?: "contain" | "cover";                  // default "contain"
  blur?: boolean;                             // default true when fit === "contain"
  height?: string;
  width?: string;
  align?: Align;
  x?: string;
  y?: string;
  class?: string;
}
```

When no positioning props are supplied, fills the parent slide (full-bleed). Otherwise positions the video bounding box like `<SlideImage>`.

### `<SlideNotes>`

Presenter notes shown when notes mode is toggled. Usually set `notes:` in the YAML fence rather than writing this component directly. Use the JSX form only when notes appear alongside other children in a JSX-authored slide.

## Disambiguation: background vs foreground image

| Author intent | YAML | JSX equivalent |
| --- | --- | --- |
| Full-bleed background image with title chrome | `image: cover` (top-level) | `<Slide image={cover} imageAlt="...">` |
| Whole-slide image grid | `images:` array (top-level) | `<Slide images={[...]} />` |
| Foreground positioned image | `slideImage: { src: cover, alt: ..., width: "50%" }` | `<Slide><SlideImage src={cover} alt="..." width="50%" /></Slide>` |
| Foreground video | `slideVideo: { src: /v.mp4 }` | `<Slide><SlideVideo src="/v.mp4" /></Slide>` |
| Background + foreground in one slide | top-level `image: bg` + nested `slideImage:` or `slideVideo:` | `<Slide image={bg} imageAlt="..."><SlideImage .../></Slide>` |

## Exemplar slides

### Title / intro slide

```yaml
---
title: Arquitetura Computacional na Alemanha
subtitle: Estado da arte e principais tecnologias
image: cover
imageAlt: Vista aérea
copyright: Daniel Locatelli
---
```

### Text-only chapter divider

```yaml
---
text: |
  # Design Computacional
---
```

### Image with chrome

```yaml
---
title: Pavilhão O3
subtitle: Atelier Marko Brajovic, Expo Revestir 2017
image: o3PavilionCenografia
imageAlt: Vista frontal do Pavilhão O3
copyright: Gui Morelli
fit: contain
---
```

### Dark overlay with centered headline

```yaml
---
image: bucky
imageAlt: Buckminster Fuller
overlay: black/60
copyright: AP Photo
fit: contain
text: |
  > "Don't fight forces, use them!"

  Buckminster Fuller
---
```

### Positioned GIF foreground

```yaml
---
title: Pavilhão O3
subtitle: Form finding dos domos
slideImage:
  src: o3FormFinding.src
  alt: Animação do form finding com Kangaroo
  width: "40%"
  y: "52%"
notes: Usamos o Grasshopper para o form finding dos domos.
---
```

### Image grid

```yaml
---
title: Models ByNature
subtitle: Workshop, registros
images:
  - src: img24
    alt: Models ByNature workshop, registro 1
  - src: img25
    alt: Models ByNature workshop, registro 2
  - src: img26
    alt: Models ByNature workshop, registro 3
---
```

### JSX escape hatch (two positioned children)

```mdx
<Slide image={bg} imageAlt="Background" overlay="black/50">
  <SlideImage src={diagramLeft} alt="Left diagram" width="45%" align="left" />
  <SlideImage src={diagramRight} alt="Right diagram" width="45%" align="right" />
</Slide>
```

## Asset organization

- **Images and GIFs**: under `src/assets/content/...`. Import at the top of `deck.mdx`. Astro processes these (except when accessed via `.src`).
- **Videos**: under `public/presentations/<deck-slug>/` (or similar) and referenced by URL path. Videos are not bundled by Astro; they are served as static assets from the Cloudflare Worker.

Asset paths under `src/assets/content/teaching/<slug>/` are conventional but not enforced; cross-deck reuse (importing a project asset into a teaching deck) is fine. Third-party images used elsewhere on the site (e.g. Haeckel plates) are imported from `@/assets/content/entities/<entity-slug>/`, never copied; see [`docs/entities.md`](../entities.md).

## Common pitfalls

- **Unquoted percentages parse as numbers.** Write `width: "50%"`, not `width: 50%` and definitely not `width: 50`.
- **Colons in prose values trigger nested-mapping errors.** YAML reads `notes: A: B` as `notes` having a sub-key `A`. Quote any string that contains `: ` (colon followed by space): `notes: "A: B"`. The validator catches this at `npm run check:decks`.
- **Missing component imports in hand-written JSX = silent empty deck.** A JSX `<SlideVideo>` without `import SlideVideo` makes MDX render an empty `<main>` with no error. YAML fences are safe: the plugin injects the slide-component imports their emitted JSX needs.
- **GIFs through `<Image>` lose animation.** Use `gif.src` (string URL) instead of passing the import binding directly.
- **Template literals do not work in YAML.** Inline the full path string, or stay in JSX.
- **Forgetting `imageAlt:` when `image:` is set** breaks accessibility. Always include alt text.
- **Em dashes (`—`) in slide text content** are forbidden by project convention (see `CLAUDE.md`). Use commas, colons, or parentheses instead.
- **`text:` and `images:` can coexist.** `text:` renders centered markdown above any background; `images:` is the background. You can have a grid background with a centered text label on top.

## Validation

```bash
npm run check:decks
```

Runs the YAML schema validator over every `deck.mdx` in the content tree. Errors are slide-scoped (file:line) with "did you mean..." hints for unknown fields. Runs in under a second on the full tree.

## Deck editor (dev only)

Under `pnpm dev` every deck page shows a round ✎ button. It opens the slide editor for the slide on screen: a draft prompt (what Claude should build; once the slide's chapter has been sent, a message box to Claude about that slide instead, sent with Ctrl+Enter) and the speaker notes. The prompt and the notes are saved when you leave the field. Its arrows step through the slides and the deck behind follows; a height dragged on a field is kept for the next slide. Below the fields, **Delete slide** (the editor goes on with the next slide), **New chapter** (opens its blank slide) and **Delete chapter** (not on the front slides). When some text could not be saved (the deck changed underneath, or the server refused it), the ✎ button shows a mark and its tooltip says so; open the editor and the unsaved text is shown there, so it can be copied or saved again.

In the overview, each chapter has a header (rename it, send it, delete it, a message box) and each slide has controls: ✎ to edit, 🗑 to delete, a grip to drag it to another place or chapter, and a **+** between slides to add one. The bar on top has **New chapter**, **Undo** (also Ctrl+Z in the overview when no text field has focus and the slide editor is closed), **Approve style** for a deck that asks Claude for its own style, and a message box for the whole deck. Each click does one action. Deleting a chapter deletes every slide in it, so it first asks, naming how many slides go; Undo brings them back. **E** turns the editor on and off; with it off the deck looks as it does in production.

A deck without slide ids shows **Set up for editing** instead of the controls: it writes the ids (the same as `node --import tsx src/scripts/deck.ts stamp <deck key>`). Edits land in `deck.mdx` at once; see "Known issue" below if the editor goes missing after two quick writes.

A folder whose name starts with `_` is a draft deck: `src/content/teaching/en/_<slug>/deck.mdx` is served at `/teaching/_<slug>/deck/` under `pnpm dev` only, and it is not in the production build. To present one without going online: `pnpm deck:present _<slug>` (the folder name with its underscore) builds into `dist-present/` (git-ignored) and serves it on this machine. It refuses to run when a build with drafts would end up outside `dist-present/`.

**Starting a deck with Claude.** The `creating-presentations` skill first asks about the talk and writes a brief to `docs/talks/<slug>/brief.md`, then sketches a draft deck at `src/content/teaching/<locale>/_<slug>/deck.mdx`: chapters, and on every slide an `id` and a draft `prompt` (never notes: speaker notes are yours to write). `node --import tsx src/scripts/deck.ts sketch-check <key>` lists what a sketch still lacks. An existing deck is brought into the editor with `deck adopt <key>`, which stamps ids and proposes chapters from its section comments and `<SectionCover>` slides; `deck adopt <key> --apply plan.json` opens the confirmed chapters and sets `Style:`, and refuses any change besides `id`, `chapter`, `chapterId` and `Style:`, so the deck renders exactly as before.

`pnpm test:deck-editor` runs the browser tests of the editor on their own deck, on port 4377. `pnpm build` ends with `pnpm check:deck-editor-leak`, which fails when the build holds anything of the editor (`deck-editor-ui`, `/__deck`, `.deck-work`, the slide and chapter id attributes) or the text of a draft deck. Its canary is the draft prompt in `_demo/deck.mdx`; the check also fails when the canary is gone, because it would then prove nothing. `pnpm check:decks` fails on a draft prompt left in a routed deck, on an em dash in a slide's text or notes, and when the editor's parser and the slide plugin disagree on the number of YAML slides.

**Warning:** a draft deck has no page online, but the GitHub repository is public, so a draft that is pushed can be read there, prompts included.

## Deck editor API (dev only)

`astro dev` serves a small JSON API under `/__deck/` (source: `src/integrations/deck-editor.ts`, the rules in `src/lib/deck/handler.ts`). It exists only in the dev server: a build does not contain it. It answers requests from this machine only, from a page of the dev server itself: a request from another computer on the network, from another site or from another port is refused with 403. The dev server also answers 403 to any URL that names `.deck-work`, so the runtime files are not served.

`<key>` is `<collection>/<locale>/<slug>`, for example `teaching/en/_demo`. The paths above assume the site is served at base `/`. Send `Content-Type: application/json` with every POST. A POST from curl or a script must also send `Origin: http://<Host>`, with the same host and port as the URL it posts to (for example `Origin: http://localhost:4321`). The dev server runs with CORS off, so a page from another origin cannot call this API. Success is 200 with the fresh deck state under `state`, plus the extras listed below.

| Request | Body | Extra |
|---|---|---|
| `GET /<key>` | none | |
| `POST /<key>/slides` | `{op:"insert",chapterId,afterId?}` | `id` |
| | `{op:"delete",id}` | |
| | `{op:"move",id,chapterId,beforeId?}` | |
| | `{op:"new-chapter",title}` | `id`, `chapterId` |
| | `{op:"rename-chapter",chapterId,title}` | |
| | `{op:"delete-chapter",chapterId}` (the chapter and all its slides; not Front, not the deck's last slides) | |
| | `{op:"stamp"}` (writes the missing slide and chapter ids; not undoable) | |
| | `{op:"notes",id,text}`, `{op:"prompt",id,text}` (empty text clears) | |
| `POST /<key>/send-chapter` | `{chapterId}` | |
| `POST /<key>/message` | `{kind:"slide",id,text}`, `{kind:"chapter",chapterId,text}`, `{kind:"deck",text}` | `msgId` |
| `POST /<key>/cancel`, `/revert` | `{msgId}` | |
| `POST /<key>/undo` | `{changeId?}` (409 when it is not the last edit; the state's `undoId`) | `undone` (label) |
| `POST /<key>/approve-style` | `{}` | |

Failure is `{ error: { code, message } }` with one of these statuses:

| Status | Meaning |
|---|---|
| 400 | bad input (a field is missing or wrong, an unknown op) |
| 403 | the caller is refused (not this machine, wrong Host, wrong Origin, cross-site request) |
| 404 | no such deck, path, message or slide, nothing to undo, or the change to take back is no longer stored (the last 100 are kept) |
| 405 | only GET and POST |
| 409 | conflict: the deck changed since, the file was edited by hand during the write (that edit is kept), or the action does not fit the message's state |
| 413 | the request is larger than 512 KB; above 4 MB the connection closes without an answer |
| 415 | the body is not `application/json` |
| 422 | the deck file does not parse (`bad-deck`), the slide does not compile, or the text has an em dash |
| 500 | `internal`: something unexpected broke in the server |
| 503 | the deck is locked by another writer, try again |

After any error, read the state again (`GET /<key>`) and do not resend: an edit may have landed even though the answer is an error. One answer needs care: a 200 with `state: null` and an `error` means the action is done, but the fresh state could not be built (for example the deck does not parse right now). The error says why; fix the deck, then `GET` the state.

Undo takes back the last browser edit that is still in place, one per call, and says which one in `undone`. It skips the edits of a prompt that was sent since, because that prompt is out of the deck; other edits of the slide are not skipped. It refuses with 409 when the lines the edit touched were changed afterwards (by you or by an agent), or when it would remove a slide that a message points at (cancelled messages do not count) or a chapter with an open chapter message, and with 404 when there is nothing to take back or the change is no longer stored. The first edit, or an accepted send, also writes ids onto slides that had none; undo leaves those ids. Without the editor, `node --import tsx src/scripts/deck.ts stamp <deck key>` (`deck stamp`) writes the missing slide and chapter ids and prints `{"changed":true}`, or `{"changed":false}` when none were missing. Run it first on a deck without ids. Revert takes back all the changes an agent made for one finished message, newest first: all of them or none. It refuses in the same cases as undo; the message being reverted does not count as pointing at a slide. Approve-style cannot be undone.

The CLI (`node --import tsx src/scripts/deck.ts`) ends with one of these exit codes:

| Code | Meaning |
|---|---|
| 0 | done |
| 1 | uncoded error (message on stderr) |
| 2 | bad-input: bad or missing arguments, or an unknown message |
| 3 | conflict |
| 4 | not-found |
| 5 | compile-error |
| 6 | em-dash |
| 7 | cancelled: the message was cancelled, skip it |
| 8 | already finished: the message is done or failed, skip it |
| 9 | already-spliced: `get` on a message that already put this slide, do not apply it again |
| 10 | locked, try again (also `message`) |

### Known issue: the editor can be missing after two quick writes

After two writes of a deck within about a second (two quick edits in the browser, or an agent writing just after one), `astro dev` may serve the deck page without the editor: the page works, but the ✎ button and the rest of the editor are not there, and reloading the page does not bring them back. They return after another change of a file under `src/`. Nothing is lost: the deck file and the edit log are written as usual. The likely cause is not confirmed: Astro's `core/app/dev/pipeline.js` finds a page's injected scripts by route object identity, and `astro:routes-updated` replaces the route objects.

## Related references

- **Plugin source**: `src/lib/vite-presentation-slides.ts`
- **Component sources**: `src/components/slides/*.astro`
- **Demo deck**: `src/content/teaching/en/_demo/deck.mdx` (side-by-side YAML and JSX examples)
- **Migration plan**: `docs/superpowers/plans/2026-05-14-unified-slide-type-with-markdown.md`
- **Original spec**: `docs/superpowers/specs/2026-05-11-yaml-first-slide-authoring.md`
