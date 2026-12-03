/**
 * Post-build: fails if anything of the dev-only deck editor, or the text of a draft deck, is in the build.
 * The canary is the draft prompt in src/content/teaching/en/_demo/deck.mdx. The Worker bundle counts too.
 */
import fs from "node:fs";
import path from "node:path";

const MARKERS = ["deck-editor-canary", "deck-editor-ui", "/__deck", ".deck-work", "data-slide-id", "data-chapter-id"];
const TEXT = /\.(html|xml|txt|md|json|js|mjs|cjs|css|svg|map|webmanifest)$/;

if (!fs.existsSync("dist/client/index.html")) {
  console.error("deck editor leak check FAILED: build output missing (dist/client/index.html); run the build first.");
  process.exit(1);
}
if (!fs.readFileSync("src/content/teaching/en/_demo/deck.mdx", "utf8").includes(MARKERS[0])) {
  console.error("deck editor leak check FAILED: the canary prompt is gone from _demo/deck.mdx, so this check proves nothing.");
  process.exit(1);
}

const hits: string[] = [];
function walk(dir: string): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (TEXT.test(e.name)) {
      const text = fs.readFileSync(full, "utf8");
      for (const m of MARKERS) if (text.includes(m)) hits.push(`${full}: ${m}`);
    }
  }
}
walk("dist");
if (hits.length) {
  console.error(`deck editor leak check FAILED:\n  ${hits.slice(0, 20).join("\n  ")}`);
  process.exit(1);
}
console.log("deck editor leak check: clean");
