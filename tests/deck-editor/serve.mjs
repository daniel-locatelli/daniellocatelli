// Dev server for the deck editor tests. The deck must exist before Astro starts, and it is a git-ignored draft
// (leading "_"), so a leftover can never be published.
import { mkdirSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";

const dir = "src/content/teaching/en/_e2e-editor";
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}/deck.mdx`, [
  "---", "Name: E2E start", "Description: test", 'DateStart: "2026-12-03"', "Event: test", "Language: English", "---", "",
  'import Slide from "@/components/slides/Slide.astro";', 'import SlideNotes from "@/components/slides/SlideNotes.astro";', "",
  "---", "title: Start", "---", "",
].join("\n"));
const child = spawn(`pnpm exec astro dev --port ${process.argv[2]} --ignore-lock`, { stdio: "inherit", shell: true, env: { ...process.env, ASTRO_DEV_BACKGROUND: "1" } });
child.on("exit", (code) => process.exit(code ?? 1));
