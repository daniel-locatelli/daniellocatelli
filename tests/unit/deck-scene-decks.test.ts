import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { extractSlidesFromMdx } from "../../src/lib/vite-presentation-slides.ts";
import { checkSceneRefs } from "../../src/lib/deck-scene/refs.ts";
import type { SceneState } from "../../src/lib/deck-scene/types.ts";

function findDecks(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) findDecks(p, out);
    else if (name === "deck.mdx") out.push(p);
  }
  return out;
}

test("every scene slide resolves against its deck's scene.ts", async () => {
  const decks = findDecks("src/content");
  let checked = 0;
  for (const file of decks) {
    const { slides } = extractSlidesFromMdx(readFileSync(file, "utf8"), file);
    const scenes = slides.filter((s) => s.config.scene !== undefined);
    if (scenes.length === 0) continue;
    const key = basename(dirname(file)).replace(/^_/, "");
    const defPath = join("src/components/decks", key, "scene.ts");
    assert.ok(existsSync(defPath), `${file}: scene slides but no ${defPath}`);
    const def = (await import(pathToFileURL(defPath).href)).default;
    const issues = checkSceneRefs(
      def,
      scenes.map((s) => ({
        slide: `${file}:${s.line}`,
        scene: s.config.scene as SceneState,
      })),
    );
    assert.deepEqual(issues, [], issues.join("\n"));
    checked++;
  }
  assert.ok(checked >= 1, "expected at least the _scene-demo fixture");
});
