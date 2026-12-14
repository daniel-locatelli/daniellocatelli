import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { DeviceKind, SceneTable } from "./types";

/**
 * Flat dark shell shared by all meshes of one device: fully rough, no metal,
 * no reflections. The edges carry the detail. Polygon offset keeps the edge
 * lines on top.
 */
export function makeShell(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x090b0a,
    metalness: 0,
    roughness: 1,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

/** Screen-space line material for feature edges; width in CSS pixels. */
export function makeEdgeMaterial(width = 1.2): LineMaterial {
  // Lines lie on the surface; pull them forward so they do not z-fight with it.
  return new LineMaterial({
    color: 0x4ade80,
    linewidth: width,
    transparent: true,
    opacity: 1,
    // Fades the line's sides across the MSAA samples: smooth, not stair-stepped.
    alphaToCoverage: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
}

/**
 * Adds the feature edges (creases sharper than `angle` degrees) of every mesh
 * under `root` as fat lines, children of their mesh so they follow it.
 */
export function addEdges(root: THREE.Object3D, m: LineMaterial, angle = 28): void {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && !(o instanceof LineSegments2)) meshes.push(mesh);
  });
  for (const mesh of meshes) {
    // A mesh may trace its own lines (smooth fillets have no crease to find).
    const geo = new LineSegmentsGeometry();
    if (mesh.userData.edgeLines) {
      geo.setPositions(mesh.userData.edgeLines as number[]);
    } else {
      const edges = new THREE.EdgesGeometry(mesh.geometry, mesh.userData.edgeAngle ?? angle);
      geo.fromEdgesGeometry(edges);
      edges.dispose();
    }
    const lines = new LineSegments2(geo, m);
    lines.renderOrder = 1;
    mesh.add(lines);
  }
}

/**
 * A stand-in block. Sharp, not rounded: its body must match its outline
 * exactly, or outline corners outside a rounded body show through it.
 */
function rbox(w: number, h: number, d: number, m: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * A slab with rounded vertical corners (w along x, d along z, h tall), bottom
 * on y = 0. The corners turn smoothly, so only the top and bottom outlines
 * (and the steps of a bevel) get edge lines.
 */
/** A rounded rectangle (w along x, d along y of the shape plane). */
function roundedRect(w: number, d: number, r: number): THREE.Shape {
  const x = w / 2;
  const z = d / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-x + r, -z);
  shape.lineTo(x - r, -z);
  shape.absarc(x - r, -z + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(x, z - r);
  shape.absarc(x - r, z - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-x + r, z);
  shape.absarc(-x + r, z - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-x, -z + r);
  shape.absarc(-x + r, -z + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

/** Line-segment pairs tracing a shape's outline at height y (shape y maps to -z). */
function loopAt(shape: THREE.Shape, y: number): number[] {
  const pts = shape.getSpacedPoints(96);
  const out: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    out.push(pts[i].x, y, -pts[i].y, pts[i + 1].x, y, -pts[i + 1].y);
  }
  return out;
}

/**
 * The tangent edges a CAD program shows on a rounded slab with filleted top
 * and bottom: where each fillet meets the top, bottom and side wall, where
 * each rounded corner meets a flat side, and the arcs where the corner
 * blends run over the fillets. A smooth surface has no crease to find, so
 * these are traced from the construction.
 */
function filletLines(w: number, d: number, h: number, r: number, f: number): number[] {
  const out: number[] = [];
  const outer = roundedRect(w, d, r);
  const inner = roundedRect(w - 2 * f, d - 2 * f, Math.max(r - f, 0.01));
  out.push(...loopAt(inner, h), ...loopAt(outer, h - f), ...loopAt(outer, f), ...loopAt(inner, 0));
  // The 8 points where the inner outline's straight sides meet its corner
  // arcs, each with the outward normal of its straight side.
  const X = w / 2 - f;
  const Z = d / 2 - f;
  const ri = Math.max(r - f, 0.01);
  const seams: [number, number, number, number][] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      seams.push([sx * (X - ri), sz * Z, 0, sz]);
      seams.push([sx * X, sz * (Z - ri), sx, 0]);
    }
  }
  const steps = 8;
  for (const [px, pz, nx, nz] of seams) {
    // Vertical seam on the side wall, between the two fillets.
    out.push(px + nx * f, f, pz + nz * f, px + nx * f, h - f, pz + nz * f);
    // Quarter arcs over the top and bottom fillets.
    for (const [cy, sy] of [[h - f, 1], [f, -1]] as const) {
      for (let i = 0; i < steps; i++) {
        const a0 = (i / steps) * (Math.PI / 2);
        const a1 = ((i + 1) / steps) * (Math.PI / 2);
        out.push(
          px + nx * f * Math.sin(a0), cy + sy * f * Math.cos(a0), pz + nz * f * Math.sin(a0),
          px + nx * f * Math.sin(a1), cy + sy * f * Math.cos(a1), pz + nz * f * Math.sin(a1),
        );
      }
    }
  }
  return out;
}

function roundedSlab(
  w: number,
  d: number,
  h: number,
  r: number,
  m: THREE.Material,
  /** Radius of a smooth fillet along the top and bottom edges. */
  fillet = 0,
): THREE.Mesh {
  // The fillet grows the outline, so the extruded shape is inset by it.
  const inner = roundedRect(w - 2 * fillet, d - 2 * fillet, Math.max(r - fillet, 0.01));
  const geo = new THREE.ExtrudeGeometry(inner, {
    depth: h - 2 * fillet,
    curveSegments: 10,
    bevelEnabled: fillet > 0,
    bevelThickness: fillet,
    bevelSize: fillet,
    bevelSegments: 8,
  });
  geo.rotateX(-Math.PI / 2); // extrude upwards
  geo.translate(0, fillet, 0); // the fillet hangs below the extrusion
  const mesh = new THREE.Mesh(geo, m);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (fillet > 0) {
    mesh.userData.edgeLines = filletLines(w, d, h, r, fillet);
  }
  return mesh;
}

/** A mesh that casts and receives shadows. */
function part(geo: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, m);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * A laptop keyboard as one mesh: rows of key caps in key units (1u = 1.9 cm),
 * each row 15u wide, function row in front of the hinge. Top of the deck at y.
 */
function keyboard(m: THREE.Material, y: number, zBack: number): THREE.Mesh {
  const u = 0.19;
  const gap = 0.035;
  const capH = 0.012;
  const rows: { keys: number[]; depth: number }[] = [
    { keys: Array(15).fill(1), depth: 0.12 },
    { keys: [...Array(13).fill(1), 2], depth: u },
    { keys: [1.5, ...Array(12).fill(1), 1.5], depth: u },
    { keys: [1.75, ...Array(11).fill(1), 2.25], depth: u },
    { keys: [2.25, ...Array(10).fill(1), 2.75], depth: u },
    { keys: [1.25, 1.25, 1.25, 6.25, 1.25, 1.25, 1.25, 1.25], depth: u },
  ];
  const caps: THREE.BufferGeometry[] = [];
  // Only the top outline of each cap: the full box edges pile up into a glow.
  const lines: number[] = [];
  const top = y + capH;
  let z = zBack;
  for (const row of rows) {
    let x = -7.5 * u;
    for (const k of row.keys) {
      const w = k * u - gap;
      const d = row.depth - gap;
      const cx = x + (k * u) / 2;
      const cz = z + row.depth / 2;
      const cap = new THREE.BoxGeometry(w, capH, d);
      cap.translate(cx, y + capH / 2, cz);
      caps.push(cap);
      const [x0, x1, z0, z1] = [cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2];
      lines.push(
        x0, top, z0, x1, top, z0,
        x1, top, z0, x1, top, z1,
        x1, top, z1, x0, top, z1,
        x0, top, z1, x0, top, z0,
      );
      x += k * u;
    }
    z += row.depth;
  }
  const mesh = part(mergeGeometries(caps), m);
  for (const c of caps) c.dispose();
  mesh.userData.edgeLines = lines;
  return mesh;
}

/** Stand-in shape for a device; sits on y = 0. */
export function buildStandIn(kind: DeviceKind, m: THREE.Material): THREE.Object3D {
  const g = new THREE.Group();
  switch (kind) {
    case "laptop": {
      // 33 x 23 cm, 1.6 cm deck, corners rounded by 1 cm.
      const W = 3.3;
      const D = 2.3;
      const T = 0.16;
      g.add(roundedSlab(W, D, T, 0.1, m));
      g.add(keyboard(m, T, -0.98));
      const pad = roundedSlab(1.0, 0.58, 0.004, 0.04, m);
      pad.position.set(0, T, 0.62);
      g.add(pad);
      // Two ports on each side.
      for (const sx of [-1, 1]) {
        for (const pz of [-0.3, 0.05]) {
          const p = rbox(0.008, 0.045, 0.14, m);
          p.position.set(sx * (W / 2), T / 2, pz);
          g.add(p);
        }
      }
      const barrel = part(new THREE.CylinderGeometry(0.055, 0.055, 2.5, 20), m);
      barrel.rotation.z = Math.PI / 2;
      barrel.position.set(0, T, -1.08);
      g.add(barrel);
      // The lid opens about the barrel; its face is at z = 0 of the hinge.
      const hinge = new THREE.Group();
      hinge.position.set(0, T, -1.08);
      hinge.rotation.x = -0.28;
      const H = 2.2;
      const lid = roundedSlab(W, H, 0.07, 0.1, m);
      lid.rotation.x = -Math.PI / 2;
      lid.position.y = H / 2;
      hinge.add(lid);
      // Display inset by the bezel, thicker at the bottom.
      const display = roundedSlab(W - 0.24, H - 0.32, 0.004, 0.03, m);
      display.rotation.x = -Math.PI / 2;
      display.position.set(0, H / 2 + 0.06, 0.004);
      hinge.add(display);
      const cam = part(new THREE.CylinderGeometry(0.022, 0.022, 0.004, 16), m);
      cam.rotation.x = Math.PI / 2;
      cam.position.set(0, H - 0.05, 0.002);
      hinge.add(cam);
      g.add(hinge);
      break;
    }
    case "mini": {
      // 20 x 20 x 3.6 cm with rounded vertical corners, like the real one,
      // raised on its round foot.
      const lift = 0.03;
      const b = roundedSlab(2, 2, 0.36, 0.3, m);
      b.position.y = lift;
      g.add(b);
      const foot = part(new THREE.CylinderGeometry(0.8, 0.8, lift, 48), m);
      foot.position.y = lift / 2;
      g.add(foot);
      // Status light at the front right.
      const led = part(new THREE.CylinderGeometry(0.014, 0.014, 0.006, 12), m);
      led.rotation.x = Math.PI / 2;
      led.position.set(0.78, lift + 0.18, 1.003);
      g.add(led);
      // Ports along the back: power, ethernet, 2x Thunderbolt, HDMI, 2x USB-A, audio.
      const ports: [number, number, number][] = [
        [-0.75, 0.1, 0.1], [-0.5, 0.15, 0.13], [-0.27, 0.09, 0.035], [-0.13, 0.09, 0.035],
        [0.05, 0.15, 0.05], [0.27, 0.12, 0.045], [0.45, 0.12, 0.045], [0.68, 0.035, 0.035],
      ];
      for (const [px, pw, ph] of ports) {
        const p = rbox(pw, ph, 0.008, m);
        p.position.set(px, lift + 0.16, -1);
        g.add(p);
      }
      break;
    }
    case "drive": {
      // A slim portable drive: 8 x 11 x 1.4 cm, small fillet on its edges.
      const b = roundedSlab(0.82, 1.1, 0.14, 0.2, m, 0.035);
      g.add(b);
      break;
    }
    case "phone": {
      // 7 x 15 x 0.8 cm, lying flat, rounded vertical corners.
      const b = roundedSlab(0.72, 1.48, 0.08, 0.11, m);
      g.add(b);
      // Left side, top at -z: ring/silent switch, then volume up and down,
      // placed by their distance from the top edge (3.1, 4.7, 6.3 cm).
      const side: [number, number][] = [[0.31, 0.08], [0.47, 0.13], [0.63, 0.13]];
      for (const [fromTop, len] of side) {
        const btn = rbox(0.012, 0.026, len, m);
        btn.position.set(-0.36 - 0.004, 0.04, -0.74 + fromTop);
        g.add(btn);
      }
      break;
    }
    case "cloud": {
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry(0.6, 0), m);
      s.castShadow = true;
      // A plain icosahedron: every one of its 30 edges is drawn.
      s.userData.edgeAngle = 1;
      g.add(s);
      break;
    }
    case "point":
      // Nothing to draw: a link's open end.
      break;
  }
  return g;
}

/**
 * Takes a loaded model, applies one material to every mesh, rotates it, scales
 * it so its longest dimension is `size`, centres it on x/z and puts its
 * bottom on y = 0.
 */
export function fitModel(
  root: THREE.Object3D,
  m: THREE.Material,
  size: number,
  rotation?: [number, number, number],
): THREE.Object3D {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.material = m;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
  const holder = new THREE.Group();
  if (rotation) root.rotation.set(...rotation);
  holder.add(root);
  holder.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(holder);
  const dims = box.getSize(new THREE.Vector3());
  const k = size / Math.max(dims.x, dims.y, dims.z, 1e-6);
  root.scale.multiplyScalar(k);
  holder.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(holder);
  const c = box.getCenter(new THREE.Vector3());
  root.position.x -= c.x;
  root.position.z -= c.z;
  root.position.y -= box.min.y;
  return holder;
}

/**
 * A desk built like a real one, top surface at y = 0 (1 unit = 10 cm):
 * a 3 cm top with an overhang, a 7 cm apron frame under it, 4.5 cm square
 * legs, and nothing low between the legs.
 */
export function buildTable(t: SceneTable): THREE.Object3D {
  const m = new THREE.MeshStandardMaterial({
    color: 0x080a09,
    roughness: 1,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const g = new THREE.Group();
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  const H = t.height ?? 7.2;
  const topT = 0.3;
  const overhang = 0.6;
  const leg = 0.45;
  const apronH = 0.7;
  const apronT = 0.18;
  // Frame footprint: the top minus its overhang; legs sit in its corners.
  const fw = t.width - 2 * overhang;
  const fd = t.depth - 2 * overhang;
  const lx = fw / 2 - leg / 2;
  const lz = fd / 2 - leg / 2;

  box(t.width, topT, t.depth, 0, -topT / 2, 0);
  // Apron: four rails just under the top, flush with the outer leg faces.
  const ay = -topT - apronH / 2;
  for (const sz of [-1, 1]) box(fw - 2 * leg, apronH, apronT, 0, ay, sz * (fd / 2 - apronT / 2));
  for (const sx of [-1, 1]) box(apronT, apronH, fd - 2 * leg, sx * (fw / 2 - apronT / 2), ay, 0);
  // Legs from under the top to the floor.
  const legH = H - topT;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) box(leg, legH, leg, sx * lx, -topT - legH / 2, sz * lz);
  }

  g.position.set(...t.position);
  // Faint constant edges, so the tables read as part of the same drawing.
  const edge = makeEdgeMaterial(1);
  edge.color.set(0x4ade80).multiplyScalar(0.22);
  addEdges(g, edge);
  return g;
}

/** Bounds of `obj`'s meshes in its own frame (so a turned device keeps tight sides). */
function localBox(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  const inv = obj.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || o instanceof LineSegments2) return;
    mesh.geometry.computeBoundingBox();
    const bb = mesh.geometry.boundingBox!.clone();
    box.union(bb.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld)));
  });
  return box;
}

/**
 * A port on the side of `obj` that faces `toward`, in world space, plus the
 * outward direction of that side. Ports sit just above the table, offset
 * along the side by `offset` towards the target.
 */
function port(obj: THREE.Object3D, toward: THREE.Vector3, offset: number) {
  const box = localBox(obj);
  const t = obj.worldToLocal(toward.clone());
  const c = box.getCenter(new THREE.Vector3());
  const dir = Math.sign(t.x - c.x) || 1;
  const side = Math.sign(t.z - c.z) || 1;
  const local = new THREE.Vector3(dir > 0 ? box.max.x : box.min.x, box.min.y + 0.06, c.z + side * offset);
  const out = new THREE.Vector3(dir, 0, 0).transformDirection(obj.matrixWorld);
  return { point: obj.localToWorld(local), out, side };
}

/**
 * A cable lying on the table from device `a` to device `b`: it leaves the
 * side of `a` facing `b`, slacks a little, and enters the facing side of `b`.
 * Ports and lead-outs follow each device's rotation. Cables from one device
 * use separate ports and bow apart, so they never cross.
 */
export function buildCable(a: THREE.Object3D, b: THREE.Object3D, m: LineMaterial): Line2 {
  const wa = new THREE.Box3().setFromObject(a).getCenter(new THREE.Vector3());
  const wb = new THREE.Box3().setFromObject(b).getCenter(new THREE.Vector3());
  const pa = port(a, wb, 0.25);
  const pb = port(b, wa, 0);
  const start = pa.point;
  const end = pb.point;
  end.y = start.y = Math.min(start.y, end.y);
  const span = start.distanceTo(end);
  const lead = 0.35;
  const mid = start.clone().lerp(end, 0.5);
  mid.z += pa.side * (0.25 + span * 0.15);
  const curve = new THREE.CatmullRomCurve3([
    start,
    start.clone().addScaledVector(pa.out, lead),
    mid,
    end.clone().addScaledVector(pb.out, lead),
    end,
  ]);
  const pts = curve.getPoints(48).flatMap((p) => [p.x, p.y, p.z]);
  const line = new Line2(new LineGeometry().setPositions(pts), m);
  line.renderOrder = 1;
  return line;
}

/** An arched curve between two anchor points. */
export function linkCurve(a: THREE.Vector3, b: THREE.Vector3): THREE.CubicBezierCurve3 {
  const d = a.distanceTo(b);
  const lift = 0.6 + Math.min(d * 0.3, 5);
  const c1 = a.clone().lerp(b, 0.25);
  const c2 = a.clone().lerp(b, 0.75);
  c1.y = Math.max(a.y, b.y) + lift;
  c2.y = Math.max(a.y, b.y) + lift;
  return new THREE.CubicBezierCurve3(a, c1, c2, b);
}

/**
 * Ribbon material for a link (after Shopify's BFCM globe arcs): the tube is
 * drawn from its start up to `uDraw`, with a bright head at the drawing front
 * and, once drawn, packets that travel along it. Values above the bloom
 * threshold glow.
 */
export function makeLinkMaterial(color: THREE.Color, pingPong = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: color },
      uDraw: { value: 0 },
      uTime: { value: 0 },
      uStart: { value: 0 },
      uFaint: { value: 0.035 },
      uPingPong: { value: pingPong ? 1 : 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uDraw;
      uniform float uTime;
      uniform float uStart;
      uniform float uFaint;
      uniform float uPingPong;
      varying vec2 vUv;
      void main() {
        float s = vUv.x;
        float drawn = step(s, uDraw);
        // Bright head at the drawing front while the link is being drawn.
        float head = (1.0 - smoothstep(0.0, 0.08, abs(s - uDraw))) * step(uDraw, 0.999) * smoothstep(0.0, 0.05, uDraw);
        // Packets once drawn: short bright segments travelling from A to B. The
        // clock starts when this link finishes drawing (uStart), so the first
        // packet leaves the source right behind the head, and packets that have
        // not entered the link yet stay hidden.
        float tau = max(uTime - uStart, 0.0) * 0.2;
        float p = fract(s * 1.2 - tau + 0.99);
        float entered = step(s * 1.2, tau + 0.02);
        float packet = smoothstep(0.9, 1.0, p) * smoothstep(1.0, 0.98, p) * step(0.999, uDraw) * entered;
        // Ping-pong: one packet out to B and back to A, eased at each end.
        float leg = fract(max(uTime - uStart, 0.0) * 0.18);
        float pos = smoothstep(0.0, 1.0, 1.0 - abs(leg * 2.0 - 1.0));
        float ball = (1.0 - smoothstep(0.0, 0.035, abs(s - pos))) * step(0.999, uDraw);
        packet = mix(packet, ball, uPingPong);
        // Body fades towards the start (a trail behind the travel direction).
        float body = mix(0.13, 0.24, s);
        // Fade both ends so links meeting at a device do not pile up.
        float ends = smoothstep(0.0, 0.06, s) * smoothstep(1.0, 0.94, s);
        float glow = ends * (drawn * (body + 0.8 * packet) + 0.8 * head);
        float a = max(glow, uFaint * ends);
        vec3 col = mix(uColor, vec3(1.0), clamp(packet + head, 0.0, 1.0) * 0.6);
        gl_FragColor = vec4(col * a, a);
      }
    `,
  });
}

/**
 * A logo traced as glowing line art, lying flat (in the XZ plane, its top
 * towards -z so it reads upright from the cameras), `size` units tall.
 * "apple": a simplified apple with a bite and a leaf, hand-drawn from curves.
 */
export function buildLogo(kind: "apple", m: LineMaterial, size: number): LineSegments2 {
  const body = new THREE.Shape();
  body.moveTo(0, 0.6);
  body.bezierCurveTo(0.15, 0.7, 0.4, 0.7, 0.47, 0.5);
  body.quadraticCurveTo(0.3, 0.33, 0.5, 0.12); // the bite
  body.bezierCurveTo(0.45, -0.05, 0.33, -0.3, 0.2, -0.32);
  body.bezierCurveTo(0.12, -0.34, 0.06, -0.26, 0, -0.27);
  body.bezierCurveTo(-0.06, -0.26, -0.12, -0.34, -0.2, -0.32);
  body.bezierCurveTo(-0.4, -0.28, -0.55, 0.1, -0.5, 0.35);
  body.bezierCurveTo(-0.45, 0.65, -0.15, 0.72, 0, 0.6);
  const leaf = new THREE.Shape();
  leaf.moveTo(0.02, 0.7);
  leaf.bezierCurveTo(0.03, 0.85, 0.15, 0.95, 0.22, 0.97);
  leaf.bezierCurveTo(0.22, 0.85, 0.12, 0.72, 0.02, 0.7);
  void kind;
  // The outline spans y -0.34 .. 0.97: centre it and scale to `size`.
  const k = size / 1.31;
  const cy = (0.97 - 0.34) / 2;
  const pos: number[] = [];
  for (const shape of [body, leaf]) {
    const pts = shape.getPoints(24);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      pos.push(a.x * k, 0, -(a.y - cy) * k, b.x * k, 0, -(b.y - cy) * k);
    }
  }
  const geo = new LineSegmentsGeometry();
  geo.setPositions(pos);
  const lines = new LineSegments2(geo, m);
  lines.renderOrder = 1;
  return lines;
}
