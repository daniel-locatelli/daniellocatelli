# A system, not a prompt: how I work with Claude Code

- Occasion: Prototyping Lab, 2026-12-10, input session (09:00-10:30) before a day of team prototyping; about 30 minutes (5 per chapter plus cover and close); English.
- Audience: research colleagues in computational design and digital fabrication. They know Grasshopper, Python and COMPAS; some use AI chat or coding agents, few have a set-up workflow. They will build prototypes with AI the same day.
- Claim: Agentic workflows pay off when you give the agent a system to work in, not just a prompt.
- Style: phd-progress-2026-11, with the amber accent replaced by the website green `#4ade80` (green-400, the site link accent). Line art stays on the dark background.

## Arc

1. Cover and claim: a system, not a prompt; the 3D setup appears for the first time, all lines dark.
2. The map (/system): one index of skills, repos, machines, systems and domains, and folder rules in plain `CLAUDE.md` files, so every agent starts from the same map. The full 3D setup lights up: three scenes and the links between them.
3. Research: citations looked up, never recalled; literature search that knows what is already in Zotero; thesis prose reviewed against a style sheet; second opinions from other models.
4. The thoughts store: plain markdown in git that I and the agent both read and write; capture from anywhere, workstreams, links.
5. The website, run by Claude Code: all content is markdown in git, the rules live in `CLAUDE.md` (locales, house style, slug changes, credits) and in checks, so Claude Code is the CMS: it writes, translates, audits and deploys. This deck is a page of the site; the demo can show presentation mode.
6. Live finale: an agent designing, steered by the room (Charrette, with the planar-hexagon skill if ready).
7. Close: what to try today in the lab: a `CLAUDE.md`, one skill, one check the agent cannot argue with.

Chapters 2 to 5 each end with an optional **demo slide**: a plain "Demo" slide where Daniel may switch to the live tool if time allows. It must also work if skipped.

## The 3D setup (recurring visual)

One model of Daniel's setup, drawn as green line art on dark, reused across the deck; each chapter lights up the devices and links it uses.

- Scene 1, work desk: a laptop on a plastic stand that raises and angles it, a Mac mini right next to it, both on an ethernet hub. Both stay always on, with the Claude Code session running.
- Scene 2, home table: a second laptop and two portable external drives (backups).
- Scene 3, on the go: a phone.
- Links: notes and the paper library on the Mac mini, reachable everywhere through a private network (Tailscale); the Claude Code session reachable everywhere through Remote Control; code everywhere through GitHub and GitLab; the reference manager (Zotero) synced everywhere; skills in sync on every machine.
- Per chapter: the map lights everything; research lights the Mac mini (paper library) and Zotero sync; the thoughts store lights the Mac mini, the private network and the phone; the website lights GitHub and the deploy; the finale lights the work laptop and the cloud model.

Animation is not built yet (separate work in progress). Until it is, each lit state is a still image, and the "animation" is flipping between slides with identical framing.

## Skills per chapter (show names, not internals)

- Map: `system`, `backup-system`, `handoff`; global `CLAUDE.md` with standards; public and private skill repos deployed to `~/.claude/skills`.
- Research: `citing-sources`, `searching-literature`, `using-zotero`, `searching-librarian`, `writing-thesis`, `writing-shape`, `phd`, `codex-opinion`, `gemini-opinion`; plugin skills `grilling`, `research`, `deep-research`.
- Thoughts: `thoughts`; thoughts-ui; Remote Control.
- Website: `CLAUDE.md` rules and the checks behind them (`check:decks`, `check:credits`, locale parity), `auditing-website-quality` and the five audits under it, `optimizing-web-performance`, `reviewing-translations`, `sync-knowledge`, `frontend-design`, `diagram-design`, `dataviz`, `claude-api`; the site's public skills `portfolio-mcp`, `portfolio-content`.
- Finale: a planar-hexagon skill (in progress), `agent-based-modeling`, `using-cordyceps`, `creating-grasshopper-plugin`, `working-with-btlx`, `converting-rhino-to-ifc4`, `claude-api` (Agent SDK).
- Across all: superpowers (`brainstorming`, `writing-plans`, `subagent-driven-development`, `test-driven-development`, `verification-before-completion`), `mattpocock-skills` (`grilling`, `prototype`), `preparing-pull-request`, `writing-skills`.

## Materials

- 3D setup renders: to be made (Three.js or Blender); green line art on dark.
- Short screen recordings (MP4, `slideVideo:`) per chapter as the fallback for each demo slide: `/system` refresh and a "where does X live" question; a citation being looked up; a capture from the phone landing in the store; a content change made through Claude Code, or this deck in presentation mode.
- Skill listings: a tidy view of the skill names per chapter (from the list above).

## Constraints

- Show only the workflow. No project content, no funding or grant details, no research-group internals, no personal or private data.
- Nothing from network configuration: no IP addresses, hostnames, tailnet names, SSH config. Never show the raw `/system` index; redraw it.
- Thought store and thoughts-ui only filtered to a neutral folder or as prepared screenshots; never the full overview.
- No private repositories or their results; no mail, chat or drive connectors on screen.
- Five minutes per chapter; demo slides are optional and skippable.
- No chapter on making presentations: the deck workflow is too raw to demo live. Presentation mode may appear as the website demo.
- Deadline: ready to present on the morning of 2026-12-10, offline-capable through `pnpm deck:present`.
