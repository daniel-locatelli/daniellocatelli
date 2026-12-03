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
