/**
 * pnpm deck:present [locale/]<slug>: a production build that includes draft decks, in dist-present/ (git-ignored),
 * served on this machine only. Nothing goes online. The real `pnpm build` never sets DECK_INCLUDE_DRAFTS.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { preview } from "vite";

const POINTER = ".wrangler/deploy/config.json";

const m = (process.argv[2] ?? "").match(/^(?:([a-z]{2})\/)?(_?[a-z0-9-]+)$/);
const locale = m?.[1] ?? "en";
const slug = m?.[2];
if (!slug || !existsSync(`src/content/teaching/${locale}/${slug}/deck.mdx`)) {
  console.error("usage: pnpm deck:present [locale/]<slug>   (no such deck)");
  process.exit(2);
}
/** A pointer left by an earlier present build is removed, with the folder it names. Returns whether there was one. */
function dropDraftPointer(): boolean {
  if (!existsSync(POINTER) || !readFileSync(POINTER, "utf8").includes("dist-present")) return false;
  rmSync("dist-present", { recursive: true, force: true });
  rmSync(POINTER, { force: true });
  return true;
}
if (dropDraftPointer()) console.error("deck:present: a deploy pointer left by an earlier present build named dist-present. Both are deleted. Run `pnpm build` before any deploy.");
const built = spawnSync("pnpm exec astro build --outDir dist-present", { stdio: "inherit", shell: true, env: { ...process.env, DECK_INCLUDE_DRAFTS: "1" } });
if (dropDraftPointer()) { // noDeployPointer() did not do its work
  console.error("deck:present: the build pointed `wrangler deploy` at the drafts. Both are deleted; run `pnpm build` before any deploy.");
  process.exit(1);
}
if (built.status !== 0) process.exit(1);
const server = await preview({
  configFile: false, appType: "mpa", build: { outDir: "dist-present/client" },
  preview: { port: 4390, host: "localhost", open: false },
});
const origin = server.resolvedUrls!.local[0].replace(/\/$/, "");
console.log(`\nPresent: ${origin}${locale === "en" ? "" : `/${locale}`}/teaching/${slug}/deck/\nCtrl+C stops it.`);
