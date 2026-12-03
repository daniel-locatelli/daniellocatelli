import { test } from "node:test";
import assert from "node:assert/strict";
import { noDeployPointer } from "../../src/integrations/deck-editor";

const resolve = (plugins: object[]) => (noDeployPointer().configResolved as unknown as (c: { plugins: object[] }) => void)({ plugins });

test("the hook that writes the deploy pointer is taken out, also when the config is resolved again", () => {
  const writer: { name: string; writeBundle?: () => void; generateBundle: () => void } = { name: "vite-plugin-cloudflare:output-config", writeBundle() {}, generateBundle() {} };
  resolve([writer]);
  resolve([writer]);
  assert.equal(writer.writeBundle, undefined);
  assert.equal(typeof writer.generateBundle, "function");
});
test("without that plugin the build stops: a new version may write the pointer elsewhere", () => {
  assert.throws(() => resolve([{ name: "other" }]), /deploy pointer/);
});

import { presentBuildProblem } from "../../src/integrations/deck-editor";
import { pathToFileURL } from "node:url";
import { resolve as resolvePath } from "node:path";

const root = pathToFileURL(resolvePath("/proj") + "/");
const out = (p: string) => pathToFileURL(resolvePath("/proj", p) + "/");

test("a draft build is allowed only into dist-present at the project root", () => {
  assert.equal(presentBuildProblem("build", "1", out("dist-present"), root), null);
  assert.match(presentBuildProblem("build", "1", out("dist"), root)!, /dist-present/);
  assert.match(presentBuildProblem("build", "1", out("sub/dist-present"), root)!, /dist-present/);
});
test("without DECK_INCLUDE_DRAFTS, or outside a build, nothing is checked", () => {
  assert.equal(presentBuildProblem("build", undefined, out("dist"), root), null);
  assert.equal(presentBuildProblem("build", "0", out("dist"), root), null);
  assert.equal(presentBuildProblem("dev", "1", out("dist"), root), null);
});
test("the hook is not trusted to still exist: no writeBundle function means the build stops, and a handled plugin passes again", () => {
  assert.throws(() => resolve([{ name: "vite-plugin-cloudflare:output-config", generateBundle() {} }]), /deploy pointer/);
  assert.throws(() => resolve([{ name: "vite-plugin-cloudflare:output-config", writeBundle: "x" }]), /deploy pointer/);
  const w = { name: "vite-plugin-cloudflare:output-config", writeBundle() {} };
  resolve([w]);
  resolve([w]);
});
