import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  parseSceneAttr,
  resolveState,
  checkSceneRefs,
} from "../../src/lib/deck-scene/refs.ts";
import type { SceneDef } from "../../src/lib/deck-scene/types.ts";

const def: SceneDef = {
  devices: [
    { id: "a", label: "A", kind: "mini", position: [0, 0, 0] },
    { id: "b", label: "B", kind: "phone", position: [1, 0, 0] },
  ],
  links: [
    { id: "ab", from: "a", to: "b", group: "net" },
    { id: "ba", from: "b", to: "a", group: "net" },
  ],
  views: { all: { position: [0, 5, 5], target: [0, 0, 0] } },
};

describe("parseSceneAttr", () => {
  test("parses JSON", () => {
    assert.deepEqual(parseSceneAttr('{"view":"all"}'), { view: "all" });
  });
  test("null for missing or bad input", () => {
    assert.equal(parseSceneAttr(undefined), null);
    assert.equal(parseSceneAttr("{nope"), null);
    assert.equal(parseSceneAttr('{"lit":[]}'), null);
  });
});

describe("resolveState", () => {
  test("defaults to nothing lit", () => {
    const r = resolveState(def, { view: "all" });
    assert.equal(r.lit.size, 0);
    assert.equal(r.links.size, 0);
    assert.deepEqual(r.view, def.views.all);
  });
  test("'all' lights everything", () => {
    const r = resolveState(def, { view: "all", lit: "all", links: "all" });
    assert.deepEqual([...r.lit].sort(), ["a", "b"]);
    assert.deepEqual([...r.links].sort(), ["ab", "ba"]);
  });
  test("a group name lights its links", () => {
    const r = resolveState(def, { view: "all", links: ["net"] });
    assert.deepEqual([...r.links].sort(), ["ab", "ba"]);
  });
});

describe("checkSceneRefs", () => {
  test("clean deck has no issues", () => {
    assert.deepEqual(
      checkSceneRefs(def, [{ slide: "s-1", scene: { view: "all", lit: ["a"], links: ["net"] } }]),
      [],
    );
  });
  test("unknown view, device and link", () => {
    const issues = checkSceneRefs(def, [
      { slide: "s-1", scene: { view: "nope", lit: ["zz"], links: ["yy"] } },
    ]);
    assert.equal(issues.length, 3);
    assert.ok(issues[0].includes("s-1") && issues[0].includes("view 'nope'"));
    assert.ok(issues.some((i) => i.includes("device 'zz'")));
    assert.ok(issues.some((i) => i.includes("link 'yy'")));
  });
  test("duplicate ids and bad endpoints in the def", () => {
    const bad: SceneDef = {
      ...def,
      devices: [...def.devices, { id: "a", label: "A2", kind: "drive", position: [0, 0, 0] }],
      links: [...def.links, { id: "ab", from: "a", to: "ghost" }],
    };
    const issues = checkSceneRefs(bad, []);
    assert.ok(issues.some((i) => i.includes("duplicate device id 'a'")));
    assert.ok(issues.some((i) => i.includes("duplicate link id 'ab'")));
    assert.ok(issues.some((i) => i.includes("'ghost'")));
  });
  test("cable ending at an unknown device", () => {
    const bad: SceneDef = { ...def, cables: [{ from: "a", to: "nowhere" }] };
    const issues = checkSceneRefs(bad, []);
    assert.ok(issues.some((i) => i.includes("cable 'a-nowhere'") && i.includes("'nowhere'")));
  });
});

describe("glTF scenes", () => {
  const gltf = { kind: "gltf" as const, src: "/x/scene.glb" };
  const clips = { main: { markers: { flat: 0, folded: 3 }, fades: {}, errors: [] } };
  test("parseSceneAttr reads a marker", () => {
    assert.deepEqual(parseSceneAttr('{"clip":"main","to":"flat"}'), { clip: "main", to: "flat" });
    assert.equal(parseSceneAttr('{"clip":"main"}'), null);
  });
  test("known clip and marker: no issues", () => {
    assert.deepEqual(checkSceneRefs(gltf, [{ slide: "s-1", scene: { clip: "main", to: "folded" } }], clips), []);
  });
  test("unknown clip and marker", () => {
    const issues = checkSceneRefs(
      gltf,
      [
        { slide: "s-1", scene: { clip: "other", to: "flat" } },
        { slide: "s-2", scene: { clip: "main", to: "nope" } },
      ],
      clips,
    );
    assert.ok(issues.some((i) => i.includes("s-1") && i.includes("clip 'other'")));
    assert.ok(issues.some((i) => i.includes("s-2") && i.includes("marker 'nope'")));
  });
  test("a device state on a glTF deck", () => {
    const issues = checkSceneRefs(gltf, [{ slide: "s-1", scene: { view: "all" } }], clips);
    assert.ok(issues.some((i) => i.includes("device (view, lit, links) scene on a glTF deck")));
  });
  test("a glTF state on a device deck", () => {
    const issues = checkSceneRefs(def, [{ slide: "s-1", scene: { clip: "main", to: "flat" } }]);
    assert.ok(issues.some((i) => i.includes("glTF (clip, to) scene on a device deck")));
  });
  test("clip errors are reported", () => {
    const bad = { main: { markers: { a: 0 }, fades: {}, errors: ["marker 'z' at 99 lies outside the clip"] } };
    assert.ok(checkSceneRefs(gltf, [], bad).some((i) => i.includes("'z'")));
  });
});
