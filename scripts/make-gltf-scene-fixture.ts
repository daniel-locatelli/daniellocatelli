/**
 * Writes the fixture .glb for the _gltf-demo deck: two plates meeting at a
 * lit slit, a fold, a third plate fading in that also morphs, and a resume
 * after a gap. It exercises every part of the glTF scene contract
 * (docs/superpowers/specs/2026-12-15-deck-gltf-scene-design.md) without the
 * Python exporter.
 *
 *   node --import tsx scripts/make-gltf-scene-fixture.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";

type V3 = [number, number, number];
type Q = [number, number, number, number];

const bin: number[] = [];
const bufferViews: object[] = [];
const accessors: object[] = [];

function pushData(data: Float32Array | Uint16Array, target?: number): number {
  while (bin.length % 4) bin.push(0);
  const bytes = new Uint8Array(data.buffer.slice(0));
  const offset = bin.length;
  for (const b of bytes) bin.push(b);
  bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) });
  return bufferViews.length - 1;
}
function accessor(data: number[], type: "SCALAR" | "VEC3" | "VEC4", opts: { index?: boolean; minmax?: boolean } = {}): number {
  const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
  const arr = opts.index ? new Uint16Array(data) : new Float32Array(data);
  const view = pushData(arr, opts.index ? 34963 : type === "VEC3" && opts.minmax ? 34962 : undefined);
  const acc: Record<string, unknown> = {
    bufferView: view,
    componentType: opts.index ? 5123 : 5126,
    count: data.length / n,
    type,
  };
  if (opts.minmax) {
    const min = Array(n).fill(Infinity);
    const max = Array(n).fill(-Infinity);
    for (let i = 0; i < data.length; i++) {
      min[i % n] = Math.min(min[i % n], data[i]);
      max[i % n] = Math.max(max[i % n], data[i]);
    }
    Object.assign(acc, { min, max });
  }
  accessors.push(acc);
  return accessors.length - 1;
}

/** A box from x0..x1, y0..y1, z0..z1 (8 shared vertices, 12 triangles). */
function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  const p: number[] = [];
  for (const z of [z0, z1]) for (const y of [y0, y1]) for (const x of [x0, x1]) p.push(x, y, z);
  const idx = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5];
  return { p, idx };
}

const meshes: object[] = [];
function mesh(name: string, p: number[], idx: number[], targets: number[][] = []): number {
  const prim: Record<string, unknown> = {
    attributes: { POSITION: accessor(p, "VEC3", { minmax: true }) },
    indices: accessor(idx, "SCALAR", { index: true }),
  };
  if (targets.length) prim.targets = targets.map((t) => ({ POSITION: accessor(t, "VEC3", { minmax: true }) }));
  meshes.push({ name, primitives: [prim], ...(targets.length ? { weights: targets.map(() => 0) } : {}) });
  return meshes.length - 1;
}
function lines(name: string, p: number[]): number {
  meshes.push({ name, primitives: [{ attributes: { POSITION: accessor(p, "VEC3", { minmax: true }) }, mode: 1 }] });
  return meshes.length - 1;
}

// Plates: 1.6 m wide, 0.1 m thick, 1.2 m deep, meeting at x = 0 with a 6 mm slit.
const T = 0.1, D = 1.2, W = 1.6, G = 0.003;
const plateA = box(-W, -G, -T / 2, T / 2, -D / 2, D / 2);
const plateB = box(G, W, -T / 2, T / 2, -D / 2, D / 2);
const slit = box(-G, G, -T / 2, T / 2, -D / 2, D / 2);
const layerLines = (x0: number, x1: number) => {
  const out: number[] = [];
  for (let k = 1; k < 5; k++) {
    const y = -T / 2 + (k * T) / 5;
    out.push(x0, y, D / 2 + 0.001, x1, y, D / 2 + 0.001);
  }
  return out;
};
// A third plate whose far corner lifts by morph.
const third = box(-W, W, -T / 2, T / 2, -D / 2 - 1.4, -D / 2 - 0.2);
const lift = third.p.map((v, i) => (i % 3 === 1 && third.p[i - 1] > 0 && third.p[i + 1] < -D / 2 - 1 ? 0.5 : 0));

const nodes: Record<string, unknown>[] = [];
const node = (n: Record<string, unknown>) => (nodes.push(n), nodes.length - 1);
const nA = node({ name: "plate-a", mesh: mesh("plate-a", plateA.p, plateA.idx), extras: { material: "plate" } });
const nLA = node({ name: "layers-a", mesh: lines("layers-a", layerLines(-W, -G)), extras: { material: "layer" } });
const nB = node({ name: "plate-b", mesh: mesh("plate-b", plateB.p, plateB.idx), extras: { material: "plate" } });
const nLB = node({ name: "layers-b", mesh: lines("layers-b", layerLines(G, W)), extras: { material: "layer" } });
const nHinge = node({ name: "hinge", children: [nB, nLB] });
const nSlit = node({ name: "slit", mesh: mesh("slit", slit.p, slit.idx), extras: { material: "slit" } });
const nThird = node({ name: "third", mesh: mesh("third", third.p, third.idx, [lift]), extras: { material: "dome" } });
const nCam = node({ name: "camera", camera: 0 });
const root = node({ name: "root", children: [nA, nLA, nHinge, nSlit, nThird] });

function lookAt(eye: V3, target: V3): Q {
  // Camera looks down -Z: build the rotation whose -Z points at target.
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(...f);
  const z = f.map((v) => -v / fl);
  const up = [0, 1, 0];
  let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
  const xl = Math.hypot(...x);
  x = x.map((v) => v / xl);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const m00 = x[0], m01 = y[0], m02 = z[0], m10 = x[1], m11 = y[1], m12 = z[1], m20 = x[2], m21 = y[2], m22 = z[2];
  const tr = m00 + m11 + m22;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    return [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
  return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
}

// Markers: flat 0, folded 2, third 4.5, (gap) lift-start 5, lift 7.5.
const markers = { flat: 0, folded: 2, third: 4.5, "lift-start": 5, lift: 7.5 };
const camKeys: [number, V3][] = [
  [0, [0, 0.05, 3.2]],
  [2, [0, 0.4, 3.4]],
  [4.5, [2.5, 3.5, 4.5]],
  [5, [2.5, 3.5, 4.5]],
  [7.5, [-3, 3, 4]],
];
const camT = camKeys.map((k) => k[0]);
const camPos = camKeys.flatMap((k) => k[1]);
const camRot = camKeys.flatMap((k) => lookAt(k[1], [0, 0, -0.6]));
// Fold: plate B turns about the slit's top edge by 30 degrees (150 between the plates).
const fold = (deg: number): Q => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];

const samplers: object[] = [];
const channels: object[] = [];
function channel(nodeIdx: number, path: string, t: number[], v: number[], type: "VEC3" | "VEC4" | "SCALAR") {
  samplers.push({ input: accessor(t, "SCALAR", { minmax: true }), output: accessor(v, type), interpolation: "LINEAR" });
  channels.push({ sampler: samplers.length - 1, target: { node: nodeIdx, path } });
}
channel(nCam, "translation", camT, camPos, "VEC3");
channel(nCam, "rotation", camT, camRot, "VEC4");
channel(nHinge, "rotation", [0, 2, 7.5], [...fold(0), ...fold(30), ...fold(30)], "VEC4");
channel(nThird, "weights", [0, 5, 7.5], [0, 0, 1], "SCALAR");

const gltf = {
  asset: { version: "2.0", generator: "make-gltf-scene-fixture.ts" },
  scene: 0,
  scenes: [{ nodes: [root, nCam] }],
  nodes,
  meshes,
  cameras: [{ type: "perspective", perspective: { yfov: 0.6, aspectRatio: 16 / 9, znear: 0.05, zfar: 100 } }],
  animations: [
    {
      name: "main",
      samplers,
      channels,
      extras: {
        markers,
        fades: {
          third: { t: [2, 4.5], opacity: [0, 1] },
          slit: { t: [0, 2, 4.5], intensity: [1, 1, 0.4] },
        },
      },
    },
  ],
  accessors,
  bufferViews,
  buffers: [{ byteLength: 0 }],
};

while (bin.length % 4) bin.push(0);
gltf.buffers[0].byteLength = bin.length;
let jsonText = JSON.stringify(gltf);
while (jsonText.length % 4) jsonText += " ";
const json = new TextEncoder().encode(jsonText);
const total = 12 + 8 + json.length + 8 + bin.length;
const out = new Uint8Array(total);
const dv = new DataView(out.buffer);
dv.setUint32(0, 0x46546c67, true);
dv.setUint32(4, 2, true);
dv.setUint32(8, total, true);
dv.setUint32(12, json.length, true);
dv.setUint32(16, 0x4e4f534a, true);
out.set(json, 20);
dv.setUint32(20 + json.length, bin.length, true);
dv.setUint32(24 + json.length, 0x004e4942, true);
out.set(bin, 28 + json.length);
mkdirSync("public/presentations/gltf-demo", { recursive: true });
writeFileSync("public/presentations/gltf-demo/scene.glb", out);
console.log(`wrote public/presentations/gltf-demo/scene.glb (${total} bytes)`);
