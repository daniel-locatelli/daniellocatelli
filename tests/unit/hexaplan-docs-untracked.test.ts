import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

// Spec section 5: the website repo is public; docs content may never be tracked in it.
test("nothing under src/content/hexaplan-docs is tracked", () => {
  const out = execFileSync("git", ["ls-files", "--", "src/content/hexaplan-docs"], { encoding: "utf8" });
  assert.equal(out.trim(), "", `tracked docs content:\n${out}`);
});

test("src/content/hexaplan-docs is git-ignored", () => {
  assert.match(fs.readFileSync(".gitignore", "utf8"), /^\/src\/content\/hexaplan-docs$/m);
});
