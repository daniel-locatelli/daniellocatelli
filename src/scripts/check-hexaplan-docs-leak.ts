/**
 * Post-build: fails if any hexaplan docs output exists (spec section 5).
 * In CI the content folder is absent, so this proves nothing leaked through the
 * sitemap, llms.txt, .md twins or the chat profile. Locally, with the
 * junction present, a production build fails unless HEXAPLAN_DOCS_LOCAL_BUILD=1:
 * a guard against deploying from a machine that has the draft.
 */
import fs from "node:fs";
import path from "node:path";
import { SENTINEL } from "../lib/hexaplan-docs";

if (!fs.existsSync("dist/client/index.html")) {
  console.error("hexaplan docs leak check FAILED: build output missing (dist/client/index.html); run the build first.");
  process.exit(1);
}

const allowed = process.env.HEXAPLAN_DOCS_LOCAL_BUILD === "1";
const roots = ["dist", "src/generated/chat-profile"];
const hits: string[] = [];

function walk(dir: string) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      if (full.replaceAll("\\", "/").includes("/hexaplan/docs")) hits.push(`${full}: docs route`);
      walk(full);
    } else if (/\.(html|xml|txt|md|json|js|mjs|cjs|css|svg|webmanifest|pf_meta|pf_fragment)$/.test(name) || name.includes("pagefind")) {
      const text = fs.readFileSync(full, "utf8");
      if (text.includes(SENTINEL)) hits.push(`${full}: sentinel`);
      // Server bundles carry the route pattern and URL helper as code even when the folder is
      // absent, so only the sentinel (actual docs content) is meaningful there.
      const isServerCode = /\.(mjs|cjs)$/.test(name);
      if (!isServerCode && text.includes("/hexaplan/docs/")) hits.push(`${full}: docs URL`);
    }
  }
}
for (const r of roots) walk(r);

if (hits.length === 0) {
  console.log("hexaplan docs leak check: clean");
} else if (allowed) {
  console.warn(`hexaplan docs leak check: ${hits.length} docs outputs (allowed by HEXAPLAN_DOCS_LOCAL_BUILD=1; never deploy this build)`);
} else {
  console.error(`hexaplan docs leak check FAILED: docs content in a production build.\n  ${hits.slice(0, 20).join("\n  ")}`);
  console.error("If this is a local preview build, set HEXAPLAN_DOCS_LOCAL_BUILD=1. Never deploy it.");
  process.exit(1);
}
