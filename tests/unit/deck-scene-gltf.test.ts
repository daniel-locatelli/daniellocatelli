import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  orderMarkers,
  createTimeline,
  sampleCurve,
  parseClipExtras,
  readGlbJson,
  outlineEdges,
} from "../../src/lib/deck-scene/gltf-markers.ts";

const order = orderMarkers({ b: 3, a: 0, c: 6, "d-start": 6.5, d: 9 }, 10);

describe("orderMarkers", () => {
  test("orders by time", () => {
    assert.deepEqual(order.names, ["a", "b", "c", "d-start", "d"]);
    assert.deepEqual(order.errors, []);
  });
  test("rejects times outside the clip and ties", () => {
    const r = orderMarkers({ a: 0, b: 2, c: 2, z: 11, n: -1 }, 10);
    assert.ok(r.errors.some((e) => e.includes("'z'")));
    assert.ok(r.errors.some((e) => e.includes("'n'")));
    assert.ok(r.errors.some((e) => e.includes("'b'") && e.includes("'c'")));
  });
});

describe("createTimeline", () => {
  test("the first request sets the marker", () => {
    const tl = createTimeline(order);
    tl.request("b", 0);
    assert.deepEqual(tl.tick(0), { time: 3, playing: false });
  });
  test("next marker plays the segment in real time", () => {
    const tl = createTimeline(order);
    tl.request("a", 0);
    tl.request("b", 1000);
    assert.deepEqual(tl.tick(1000), { time: 0, playing: true });
    assert.deepEqual(tl.tick(2500), { time: 1.5, playing: true });
    assert.deepEqual(tl.tick(4000), { time: 3, playing: false });
  });
  test("a skip forward sets the marker before the target, then plays", () => {
    const tl = createTimeline(order);
    tl.request("b", 0);
    tl.request("d", 0);
    assert.deepEqual(tl.tick(0), { time: 6.5, playing: true });
    assert.deepEqual(tl.tick(2500), { time: 9, playing: false });
  });
  test("backward sets the target instantly", () => {
    const tl = createTimeline(order);
    tl.request("c", 0);
    tl.request("a", 0);
    assert.deepEqual(tl.tick(0), { time: 0, playing: false });
  });
  test("a request mid-segment ends that segment first", () => {
    const tl = createTimeline(order);
    tl.request("a", 0);
    tl.request("b", 0); // plays 0 -> 3
    tl.tick(1000);
    tl.request("c", 1000); // b is now current; c is next: play 3 -> 6
    assert.deepEqual(tl.tick(1000), { time: 3, playing: true });
    tl.request("a", 1500); // backward: instant
    assert.deepEqual(tl.tick(1500), { time: 0, playing: false });
  });
  test("reduced motion sets every marker", () => {
    const tl = createTimeline(order, { reducedMotion: true });
    tl.request("a", 0);
    tl.request("b", 0);
    assert.deepEqual(tl.tick(0), { time: 3, playing: false });
  });
  test("an unknown marker leaves the scene where it is", () => {
    const tl = createTimeline(order);
    tl.request("b", 0);
    assert.equal(tl.request("nope", 0), false);
    assert.deepEqual(tl.tick(0), { time: 3, playing: false });
  });
});

describe("sampleCurve", () => {
  test("linear between samples, held at the ends", () => {
    const t = [1, 3];
    const v = [0, 1];
    assert.equal(sampleCurve(t, v, 0), 0);
    assert.equal(sampleCurve(t, v, 2), 0.5);
    assert.equal(sampleCurve(t, v, 5), 1);
  });
});

describe("parseClipExtras", () => {
  test("reads markers and fades, reports bad curves", () => {
    const r = parseClipExtras({
      markers: { a: 0, b: 1 },
      fades: {
        n1: { t: [0, 1], opacity: [0, 1] },
        n2: { t: [1, 0], intensity: [1, 1] },
        n3: { t: [0, 1], opacity: [1] },
      },
    });
    assert.deepEqual(r.markers, { a: 0, b: 1 });
    assert.ok(r.fades.n1);
    assert.ok(r.errors.some((e) => e.includes("n2")));
    assert.ok(r.errors.some((e) => e.includes("n3")));
  });
});

describe("readGlbJson", () => {
  test("reads the JSON chunk", () => {
    const json = new TextEncoder().encode(JSON.stringify({ asset: { version: "2.0" } }) + "  ");
    const pad = (4 - (json.length % 4)) % 4;
    const len = 12 + 8 + json.length + pad;
    const buf = new Uint8Array(len);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, len, true);
    dv.setUint32(12, json.length + pad, true);
    dv.setUint32(16, 0x4e4f534a, true);
    buf.set(json, 20);
    buf.fill(0x20, 20 + json.length);
    assert.deepEqual(readGlbJson(buf), { asset: { version: "2.0" } });
  });
  test("rejects a non-glb", () => {
    assert.throws(() => readGlbJson(new Uint8Array(24)));
  });
});

describe("outlineEdges", () => {
  // A unit square of two triangles: the diagonal is flat, so only the four sides draw.
  test("a flat quad draws its boundary only", () => {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    const idx = new Uint32Array([0, 1, 2, 0, 2, 3]);
    assert.equal(outlineEdges([pos], idx, 20).length / 2, 4);
  });
  test("a fold above the threshold draws, below does not", () => {
    // Two triangles sharing edge 0-1, the second tilted by angle a.
    const fold = (a: number) => {
      const r = (a * Math.PI) / 180;
      return new Float32Array([0, 0, 0, 1, 0, 0, 0.5, 1, 0, 0.5, -Math.cos(r), Math.sin(r)]);
    };
    const idx = new Uint32Array([0, 1, 2, 1, 0, 3]);
    assert.equal(outlineEdges([fold(10)], idx, 20).length / 2, 4);
    assert.equal(outlineEdges([fold(30)], idx, 20).length / 2, 5);
  });
  test("a morph target's crease is in the union", () => {
    const flat = new Float32Array([0, 0, 0, 1, 0, 0, 0.5, 1, 0, 0.5, -1, 0]);
    const bent = new Float32Array([0, 0, 0, 1, 0, 0, 0.5, 1, 0, 0.5, -0.5, 0.8]);
    const idx = new Uint32Array([0, 1, 2, 1, 0, 3]);
    assert.equal(outlineEdges([flat, bent], idx, 20).length / 2, 5);
  });
  test("split vertices at the same position are welded", () => {
    // Same flat quad, the diagonal's vertices duplicated.
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]);
    const idx = new Uint32Array([0, 1, 2, 3, 4, 5]);
    assert.equal(outlineEdges([pos], idx, 20).length / 2, 4);
  });
});

describe("createTimeline, instant", () => {
  test("an instant request sets even the next marker", () => {
    const tl = createTimeline(order);
    tl.request("a", 0);
    tl.request("b", 0, true);
    assert.deepEqual(tl.tick(0), { time: 3, playing: false });
  });
});
