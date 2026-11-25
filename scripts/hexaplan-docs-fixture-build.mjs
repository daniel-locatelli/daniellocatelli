// Spec section 5 "Fixture test": with the fixtures copied in, the docs routes exist and
// the shared-page rules hold; after removing them, a rebuild has no docs path.
// Refuses to run if src/content/hexaplan-docs already exists (a real junction or copy).
import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";

const target = "src/content/hexaplan-docs";
if (fs.existsSync(target)) {
  console.error(`${target} exists (draft junction?). Remove it before running the fixture build.`);
  process.exit(2);
}
const sh = (cmd, env = {}) => execSync(cmd, { stdio: "inherit", env: { ...process.env, ...env } });
const read = (p) => fs.readFileSync(p, "utf8");

try {
  fs.cpSync("tests/fixtures/hexaplan-docs", target, { recursive: true });
  sh("pnpm exec astro build", { HEXAPLAN_DOCS_LOCAL_BUILD: "1" });
  const out = "dist/client";
  const base = `${out}/hexaplan/docs`;
  for (const p of ["", "grasshopper/getting-started/install/", "python/getting-started/quick-start/",
                   "grasshopper/concepts/curvature-regions/", "python/concepts/curvature-regions/"])
    assert.ok(fs.existsSync(`${base}/${p}index.html`), `missing ${p || "overview"}`);
  const py = read(`${base}/python/concepts/curvature-regions/index.html`);
  assert.match(py, /<link href="[^"]*\/hexaplan\/docs\/grasshopper\/concepts\/curvature-regions\/" rel="canonical">/);
  assert.match(py, /data-pagefind-ignore/);
  const gh = read(`${base}/grasshopper/concepts/curvature-regions/index.html`);
  assert.doesNotMatch(gh, /data-pagefind-ignore/, "canonical copy stays indexable");
  const sitemap = fs.readdirSync(out).filter((f) => f.startsWith("sitemap"))
    .map((f) => read(`${out}/${f}`)).join("");
  assert.ok(sitemap.length > 0, "no sitemap file found");
  assert.match(sitemap, /hexaplan\/docs\/grasshopper\/concepts\//, "shared page listed under grasshopper");
  assert.doesNotMatch(sitemap, /hexaplan\/docs\/python\/concepts/);
  const install = read(`${base}/grasshopper/getting-started/install/index.html`);
  assert.match(install, /href="\/hexaplan\/docs\/python\/getting-started\/quick-start\/"/, "tab switch uses the counterpart");
  console.log("fixture build: routes, canonical, pagefind-ignore, sitemap and tab switch OK");
} finally {
  fs.rmSync(target, { recursive: true, force: true });
}
// Negative proof: with docs output present and the opt-in unset, the guard must fire.
{
  const strictEnv = { ...process.env };
  delete strictEnv.HEXAPLAN_DOCS_LOCAL_BUILD;
  const r = spawnSync("pnpm check:hexaplan-docs-leak", { shell: true, encoding: "utf8", env: strictEnv });
  assert.equal(r.status, 1, `leak guard should exit 1 over docs output, got ${r.status}`);
  assert.match(`${r.stdout}${r.stderr}`, /FAILED/, "leak guard output should say FAILED");
  console.log("fixture build: leak guard fires on docs output");
}
// Enabled-to-disabled: a rebuild without the fixtures must pass the leak check.
const cleanEnv = { ...process.env };
delete cleanEnv.HEXAPLAN_DOCS_LOCAL_BUILD;
execSync("pnpm exec astro build && pnpm check:hexaplan-docs-leak", { stdio: "inherit", env: cleanEnv });
assert.ok(!fs.existsSync("dist/client/hexaplan/docs"), "docs output remains after disabled rebuild");
console.log("fixture build: disabled rebuild clean");
