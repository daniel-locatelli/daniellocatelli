// Spec section 5 "Fixture test": with the fixtures copied in, the docs routes exist and
// the shared-page rules hold; after removing them, a rebuild has no docs path.
// Refuses to run if src/content/hexaplan-docs already exists (a real junction or copy).
import { execSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";

const target = "src/content/hexaplan-docs";
if (fs.existsSync(target)) {
  console.error(`${target} exists (draft junction?). Remove it before running the fixture build.`);
  process.exit(2);
}
const sh = (cmd, env = {}) => execSync(cmd, { stdio: "inherit", env: { ...process.env, ...env } });
const read = (p) => fs.readFileSync(p, "utf8");

fs.cpSync("tests/fixtures/hexaplan-docs", target, { recursive: true });
try {
  sh("pnpm exec astro build", { HEXAPLAN_DOCS_LOCAL_BUILD: "1" });
  const out = "dist/client";
  const base = `${out}/hexaplan/docs`;
  for (const p of ["", "grasshopper/getting-started/install/", "python/getting-started/quick-start/",
                   "grasshopper/concepts/curvature-regions/", "python/concepts/curvature-regions/"])
    assert.ok(fs.existsSync(`${base}/${p}index.html`), `missing ${p || "overview"}`);
  const py = read(`${base}/python/concepts/curvature-regions/index.html`);
  assert.match(py, /<link href="[^"]*\/hexaplan\/docs\/grasshopper\/concepts\/curvature-regions\/" rel="canonical">/);
  assert.match(py, /data-pagefind-ignore/);
  const sitemap = fs.readdirSync(out).filter((f) => f.startsWith("sitemap"))
    .map((f) => read(`${out}/${f}`)).join("");
  assert.doesNotMatch(sitemap, /hexaplan\/docs\/python\/concepts/);
  const install = read(`${base}/grasshopper/getting-started/install/index.html`);
  assert.match(install, /href="\/hexaplan\/docs\/python\/getting-started\/quick-start\/"/, "tab switch uses the counterpart");
  console.log("fixture build: routes, canonical, pagefind-ignore, sitemap and tab switch OK");
} finally {
  fs.rmSync(target, { recursive: true, force: true });
}
// Enabled-to-disabled: a rebuild without the fixtures must pass the leak check.
sh("pnpm exec astro build && pnpm check:hexaplan-docs-leak");
console.log("fixture build: disabled rebuild clean");
