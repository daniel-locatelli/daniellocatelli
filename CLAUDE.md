# CLAUDE.md

## Project Overview

Personal portfolio website for Daniel Locatelli (doctoral researcher at ETH Zurich, formerly AEC software engineer). Built with Astro, integrates Claude AI for an interactive chat, and deploys to Cloudflare Workers (Static Assets).

## Security

- Always validate and sanitize user input, both client-side and server-side.
- Add .env and .mcp files to .gitignore to prevent secrets from being committed.
- Use environment variables for all secrets and configuration.
- Regularly review and update dependencies to patch security vulnerabilities.

## Tech Stack

- **Framework:** Astro 6 with TypeScript
- **UI:** React 19 (interactive components), Tailwind CSS 4
- **Deployment:** Cloudflare Workers with Static Assets (`@astrojs/cloudflare`)
- **Content:** Astro Content Collections
- **AI:** Anthropic Claude SDK; the chat sends a generated profile of the whole site with each question (prompt-cached)
- **3D:** Three.js (geodesic dome component)

## Commands

```bash
pnpm dev          # Start dev server
pnpm build        # Type-check then build (astro check && astro build)
pnpm preview      # Preview production build
```

## Project Structure

```
src/
  assets/           # Images and icons
  components/       # Astro (.astro) and React (.tsx) components
  config/           # Site config (site.ts), env (server.ts), AI models (ai.ts)
  content/          # Astro Content Collections (projects, research, etc.)
  i18n/             # Translations by section (home/, cv/, meta/, subpage/) and locale (en, pt, de)
  layouts/          # Page layouts (Base.astro)
  lib/              # Blog helpers, route helpers
  pages/            # File-based routing with [...locale] dynamic segments
    api/            # Server API endpoints (ai.ts)
  scripts/          # Utility/migration scripts
  styles/           # Global CSS
```

## Key Patterns

- **Internationalization:** Three locales (en, pt, de). English is default. Translations are typed objects in `src/i18n/{section}/{locale}.ts`. Routes use `[...locale]` catch-all segments.
- **Content Collections:** Type-safe content for projects, research, publications, teaching, skills, and more in `src/content/`. **Heading levels in content files must start at h2 (`##`)**, since the page title is rendered as h1 by the layout. Never use `# ` (h1) in markdown/MDX content body. **Text content must not contain em dashes (`—`).** Use alternative punctuation instead (e.g., commas, colons, semicolons, or parentheses). **Image captions:** a markdown image's alt text is rendered as its visible caption by default. For diagrams and screenshots, keep the full description in the alt (for screen readers) and give the image a short title, which becomes the visible caption instead (`![long alt](path "Short caption")`); a title of `-` suppresses the visible caption entirely. **Credits** (`<Figure credit>`, slide `copyright:`) are written without "©": `Credit.astro` adds it, and `pnpm check:credits` (in CI; `--fix` removes them) flags any that carry it. **Third-party images** (a page, deck or slide reusing someone else's picture, e.g. Ernst Haeckel's plates): look in `src/assets/content/entities/` first and reference that file in place; a creator whose images a second page uses gets promoted to an entity there. **Read `docs/entities.md` before adding, reusing or crediting one**: it has the reference forms, credit rules and the promotion steps.
- **Multilingual content edits:** When editing a content file in one locale (e.g., `en/`), always check and update the corresponding files in the other locales (`pt/`, `de/`). Translatable fields (Country, Language, City names, etc.) must be localized. Structural fields (Link, DateStart, Place, Active, etc.) must be kept in sync. **Last updated:** every content page shows a "Last updated" date and emits it as `article:modified_time`/`dateModified`; by default it is the file's last git commit date. For a significant content revision, set `Updated: "YYYY-MM-DD"` in the frontmatter (it overrides the git date) and keep it identical across locales; do not bump it for typo fixes, reformatting, or asset changes.
- **SVG covers and social previews:** WhatsApp, Facebook, LinkedIn and X ignore an SVG `og:image` and show no preview card at all. Any content entry whose `Cover:` is an SVG therefore needs a raster twin next to it, named `<cover>-social.png`: generate it with `node scripts/generate-social-image.mjs <path-to-cover.svg>` and commit it. The page routes pick the twin up automatically (`importSocialImage` in `src/lib/blog-helpers.ts`); without one, the page falls back to the site-wide default social image.
- **Slug changes:** When changing a content file's slug (renaming a file under `src/content/` so its URL segment changes), always do all three of: (a) rename the matching asset folder under `src/assets/content/` plus any asset filenames that embed the old slug, and update every `Cover:` and inline image path in the content files to match; (b) add a redirect from each old locale URL to the new one in the `redirects` block of `astro.config.mts` (one entry per locale: `/`, `/pt/`, `/de/`); (c) apply the rename and redirect across all three locales in the same commit. This preserves inbound links, bookmarks, and SEO signals, and keeps the repo free of mismatched slug/asset-folder pairs.
- **Portuguese text:** write pt from the meaning, following `docs/i18n/pt-BR.md`; review it with the `reviewing-translations` skill. **Whenever Daniel corrects pt wording, in chat or in a file, add the before/after pair to that guide's Corrections table in the same change, unprompted**; the examples are meant to accumulate over time without him having to remember.
- **German text:** follow `docs/i18n/de.md` (Sie, ß, its glossary) and record review decisions in its Corrections table.
- **Path aliases:** Use `@/components/*`, `@/assets/*`, `@/config/*`, `@/layouts/*`, `@/utils`, `@/types`, `@/site-config` (defined in tsconfig.json).
- **Components:** Astro components (`.astro`) for static content, React components (`.tsx`) for interactivity (e.g., `HeroChat.tsx`).
- **Slide authoring:** Decks live at `src/content/teaching/<locale>/<slug>/deck.mdx`. See `docs/slides/AUTHORING.md` for the full schema. **Default to YAML fences for simple slides; drop to JSX (`<Slide>`/`<SlideImage>`/`<SlideVideo>`/`<SlideImageRow>`) only for overlays, multiple positioned children, or custom layouts.** Background image (full-bleed) is the top-level `image:` field; foreground positioned content currently requires JSX. The YAML plugin lives at `src/lib/vite-presentation-slides.ts`. To make, sketch or change a deck with Claude, or to act on prompts from the dev deck editor, use the `creating-presentations` skill; it does not edit `deck.mdx` by hand while the editor is in use.

## Agent Skills

Public agent skills live in `public/.well-known/agent-skills/<name>/SKILL.md` and are listed in `index.json` next to them (with sha256 digests). **After adding or editing any SKILL.md, run `pnpm build:skills`** to regenerate the index; the e2e suite (`tests/e2e/agent-readiness.spec.ts`) checks that every listed skill resolves.

## Website Self-Description

The site describes its own technology in `src/content/projects/{en,pt,de}/portfolio-website.md`. **After any meaningful change to the website itself (adding or removing a feature, changing the stack, hosting, AI pipeline, performance work, etc.), update that content in all three locales** so the page stays an accurate account of how the site is built.

## Environment Variables

Required in `.env`:
- `ANTHROPIC_API_KEY`: Claude API key

## AI Chat Knowledge Pipeline

The HeroChat assistant and the MCP server (`/api/mcp`) answer from one generated profile per locale, `src/generated/chat-profile/{en,pt,de}.md`, written by `src/scripts/generate-knowledge.ts` from the content collections and committed. The chat sends the whole profile with every question; the MCP serves it whole (`get_profile`) or through an in-Worker keyword search (`search_content`). **`pnpm build` regenerates the profile first (`pnpm build:profile`)**, so every deploy answers from the current content; commit the regenerated files with the content change that caused them. `/sync-knowledge` is only for checking that the model IDs in `src/config/ai.ts` are still current and running the benchmark.

Daniel's service offerings live in `src/content/services/{en,pt,de}/services.md` (one `##` per service); it is not an Astro collection and has no page, only the profile reads it.

`knowledge/` (git-ignored) holds the generator's intermediate files, rewritten each run; the profile takes the background FAQs (`processFAQ()`) and the CV timeline from there.

**Benchmark:** Run `pnpm exec tsx scripts/benchmark-chat.ts` (with a local server running via `pnpm dev`; note Astro 7's dev server runs detached, manage it with `astro dev stop`/`status`/`logs`) to test ~26 common questions against the chat API. Use `--retry-failures` to skip previously passed tests. Target: 100% pass rate.

## Backlog

Non-critical improvement ideas, structural refactors, and quality-of-life cleanups live in the thoughts store, folder `daniellocatelli.com/`, on the Mac mini (`ssh macmini`, repo `/home/dnl/repos/gitlab/daniellocatelli/thoughts`; web UI on the tailnet at `http://macmini:8770`). When you notice something worth doing but not urgent enough to interrupt current work, capture it there as a `status: todo` thought (`YYYY-MM-DD_slug.md`, front-matter per the store's `CLAUDE.md`, files owned by `dnl`, commit as `dnl` with `capture: <slug>`) rather than implementing it inline or letting the thought disappear. There is no in-repo backlog file.

## Code Style

- TypeScript strict mode
- Prettier with Astro and Tailwind plugins (see `.prettierrc`)
- Functional React components with hooks
- Async/await for all API calls
- Custom fonts: Montserrat, Poppins (configured in Tailwind)
