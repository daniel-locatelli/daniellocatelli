// s-fdx1: line icons for the five-descriptions guide diagram. Same family as
// the co-design icons (s-ffd1-icons.ts): isometric projection (x right-down,
// y left-down, z up), amber strokes 1.8 / 1.1, faces filled with the box
// colour so nearer parts hide farther ones, fitted into a pixel box.
// Tessellation patterns and the joint section are drawn flat (plan and
// section), where an isometric view would hide what they show.

type V3 = [number, number, number];
type P2 = [number, number];

const C = Math.cos(Math.PI / 6);
const S = 0.5;
const iso = ([x, y, z]: V3): P2 => [(x - y) * C, (x + y) * S - z];
const rad = (d: number) => (d * Math.PI) / 180;

type Item =
  | { k: "path"; pts: P2[]; closed: boolean; fill: boolean | string; thin?: boolean; dash?: boolean; bare?: boolean; bold?: boolean; color?: string }
  | { k: "arrow"; pts: P2[]; color?: string; thin?: boolean }
  | { k: "dot"; c: P2; r: number };

class Ico {
  items: Item[] = [];
  /** 3D face, filled with the box colour. */
  face(p: V3[]) {
    this.items.push({ k: "path", pts: p.map(iso), closed: true, fill: true });
  }
  /** 3D polygon or polyline with the flat() options. */
  poly(p: V3[], o: { closed?: boolean; thin?: boolean; fill?: boolean | string; dash?: boolean; bold?: boolean; color?: string } = {}) {
    this.flat(p.map(iso), o);
  }
  /** 3D face filled with the box colour and no outline: a hider. */
  solid(p: V3[]) {
    this.items.push({ k: "path", pts: p.map(iso), closed: true, fill: true, bare: true });
  }
  line(p: V3[], o: { closed?: boolean; thin?: boolean; dash?: boolean; bold?: boolean } = {}) {
    this.items.push({ k: "path", pts: p.map(iso), closed: !!o.closed, fill: false, thin: o.thin, dash: o.dash, bold: o.bold });
  }
  dot(a: V3, r = 2) {
    this.items.push({ k: "dot", c: iso(a), r });
  }
  arrow(p: V3[], color?: string, thin?: boolean) {
    this.items.push({ k: "arrow", pts: p.map(iso), color, thin });
  }
  /** Flat 2D shape (plan or section), y down. */
  flat(p: P2[], o: { closed?: boolean; thin?: boolean; fill?: boolean | string; dash?: boolean; bold?: boolean; color?: string } = {}) {
    this.items.push({ k: "path", pts: p, closed: !!o.closed, fill: o.fill ?? false, thin: o.thin, dash: o.dash, bold: o.bold, color: o.color });
  }
}

/** Centres of a flat-topped hex tiling at ring k around the origin (r = 1). */
const hexRing = (k: number): P2[] => {
  if (k === 0) return [[0, 0]];
  const h = Math.sqrt(3);
  const dirs: P2[] = Array.from({ length: 6 }, (_, j) => [h * Math.cos(rad(60 * j + 30)), h * Math.sin(rad(60 * j + 30))]);
  const out: P2[] = [];
  let p: P2 = [dirs[4][0] * k, dirs[4][1] * k];
  for (let j = 0; j < 6; j++)
    for (let m = 0; m < k; m++) {
      out.push(p);
      p = [p[0] + dirs[j][0], p[1] + dirs[j][1]];
    }
  return out;
};

const hexAt = (cx: number, cy: number, r: number, rot = 30): P2[] =>
  Array.from({ length: 6 }, (_, k) => [cx + r * Math.cos(rad(rot + 60 * k)), cy + r * Math.sin(rad(rot + 60 * k))]);

/** Surface z(x, y) on the unit square, drawn as a grid of polylines. */
function patch(ic: Ico, z: (x: number, y: number) => number, nx: number, ny: number, both = true, sx = 2.4, sy = 2.4) {
  const N = 16;
  const edge = (f: (t: number) => V3) =>
    Array.from({ length: N + 1 }, (_, i) => {
      const [x, y, zz] = f(i / N);
      return [x * sx, y * sy, zz] as V3;
    });
  // Fill first, as one face along the outline, so the patch reads as a surface.
  ic.face([
    ...edge((t) => [t, 0, z(t, 0)]),
    ...edge((t) => [1, t, z(1, t)]),
    ...edge((t) => [1 - t, 1, z(1 - t, 1)]),
    ...edge((t) => [0, 1 - t, z(0, 1 - t)]),
  ]);
  for (let i = 1; i < ny; i++) ic.line(edge((t) => [t, i / ny, z(t, i / ny)]), { thin: true });
  if (both) for (let i = 1; i < nx; i++) ic.line(edge((t) => [i / nx, t, z(i / nx, t)]), { thin: true });
  ic.line(
    [
      ...edge((t) => [t, 0, z(t, 0)]),
      ...edge((t) => [1, t, z(1, t)]),
      ...edge((t) => [1 - t, 1, z(1 - t, 1)]),
      ...edge((t) => [0, 1 - t, z(0, 1 - t)]),
    ],
    { closed: true },
  );
}

/** A profile (y, z) extruded along x over [0, L], drawn as solid strips back
 * to front (larger y is nearer), so nearer strips hide what is behind them.
 * `marks` are profile indices that get a thin line along x. */
function extrudeY(ic: Ico, prof: P2[], L: number, marks: Set<number>, boldMarks = false) {
  const n = prof.length - 1;
  for (let i = 0; i < n; i++) {
    const [y0, z0] = prof[i];
    const [y1, z1] = prof[i + 1];
    ic.solid([[0, y0, z0], [L, y0, z0], [L, y1, z1], [0, y1, z1]]);
    ic.line([[0, y0, z0], [0, y1, z1]]);
    ic.line([[L, y0, z0], [L, y1, z1]]);
    // The shared edge with the strip behind, drawn on top of this strip, so a
    // crease stays visible unless a nearer strip covers it.
    if (i === 0) ic.line([[0, y0, z0], [L, y0, z0]]);
    else if (marks.has(i)) ic.line([[0, y0, z0], [L, y0, z0]], boldMarks ? { bold: true } : { thin: true });
    if (i === n - 1) ic.line([[0, y1, z1], [L, y1, z1]]);
  }
}

/** Barrel with creases of amplitude amp (0 = smooth), solid. */
function barrel(ic: Ico, amp: number) {
  const n = 8;
  const N = amp === 0 ? 16 : n;
  const prof = Array.from({ length: N + 1 }, (_, i): P2 => [
    (2.2 * i) / N,
    1.1 * Math.sin((Math.PI * i) / N) + (amp === 0 ? 0 : amp * (i % 2 ? 0.28 : -0.06)),
  ]);
  const marks = amp === 0 ? new Set([4, 8, 12]) : new Set(Array.from({ length: n }, (_, i) => i));
  // Creases drawn at full weight so they read at small size; generators thin.
  extrudeY(ic, prof, 1.8, marks, amp > 0);
}

const SLOPE = rad(30);
const circle = (cx: number, cy: number, r: number): P2[] =>
  Array.from({ length: 20 }, (_, i) => [cx + r * Math.cos(rad(18 * i)), cy + r * Math.sin(rad(18 * i))]);

/** Section of one plate leaving a ridge at the origin, sloping down to
 * side -1 (left) or +1 (right), thickness t, its ridge end cut vertically
 * at x = side * gap. at(s, f): the point s along the plate, f through it. */
function plate(side: number, t: number, gap: number, L = 2.4) {
  const d: P2 = [side * Math.cos(SLOPE), Math.sin(SLOPE)];
  const nd: P2 = [-side * Math.sin(SLOPE), Math.cos(SLOPE)];
  const at = (s: number, f: number): P2 => [s * d[0] + f * t * nd[0], s * d[1] + f * t * nd[1]];
  // s where depth f meets the cut x = side * gap
  const s0 = (f: number) => (gap + f * t * Math.sin(SLOPE)) / Math.cos(SLOPE);
  const pts: P2[] = [at(s0(0), 0), at(L, 0), at(L, 1), at(s0(1), 1)];
  const band = (f0: number, f1: number): P2[] => [at(s0(f0), f0), at(L, f0), at(L, f1), at(s0(f1), f1)];
  return { pts, at, s0, band };
}

/** A three-layer CLT plate in section, the cross layer solid. */
function clt(ic: Ico, P: ReturnType<typeof plate>) {
  ic.flat(P.pts, { closed: true, fill: true });
  ic.flat(P.band(1 / 3, 2 / 3), { closed: true, thin: true, fill: "rgba(224,164,88,0.5)" });
}

/** Joints in true 3D, projected by the same isometric iso() as every other
 * icon. A joint is two three-layer CLT plates meeting at a ridge; section
 * coordinates (u across, v up) from plate(), w along the ridge. Faces are
 * culled against the view direction and painted far to near, opaque. */
const JD = 2.4; // length along the ridge
const JL = 2.0; // plate length in the section
const JT = 0.75; // plate thickness
const VIEW: V3 = [1, 1, 1];
// The ridge runs along the isometric diagonal (x + y): the same projection
// as every icon, with the V symmetric on screen and the ridge receding
// straight back.
const JR: V3 = [Math.SQRT1_2, Math.SQRT1_2, 0]; // along the ridge, toward the viewer
const JU: V3 = [Math.SQRT1_2, -Math.SQRT1_2, 0]; // across the ridge
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => mul(a, 1 / Math.hypot(...a));
/** Section point (x right, y down, as plate() gives it) at w along the ridge. */
const J3 = ([x, y]: P2, w: number): V3 => add(add(mul(JU, x), [0, 0, -y]), mul(JR, w));

type JFace = { pts: V3[]; fill: boolean | string; extra?: { pts: V3[]; fill: string; thin?: boolean }[] };

/** A prism: section quad extruded over w in [0, JD]; outward faces. */
function prism(q: P2[], fill: boolean | string, bands: P2[][] = []): JFace[] {
  const c = q.reduce((a, b) => [a[0] + b[0] / q.length, a[1] + b[1] / q.length] as P2, [0, 0] as P2);
  const ctr = J3(c, JD / 2);
  const faces: JFace[] = [];
  const end = (w: number): JFace => ({
    pts: q.map((p) => J3(p, w)),
    fill,
    extra: bands.map((b) => ({ pts: b.map((p) => J3(p, w)), fill: "rgba(224,164,88,0.5)", thin: true })),
  });
  faces.push(end(0), end(JD));
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    faces.push({ pts: [J3(a, 0), J3(b, 0), J3(b, JD), J3(a, JD)], fill });
  }
  // Orient each face outward, keep those that face the viewer.
  return faces.filter((f) => {
    const n = cross(sub(f.pts[1], f.pts[0]), sub(f.pts[2], f.pts[0]));
    const fc = f.pts.reduce((a, b) => add(a, mul(b, 1 / f.pts.length)), [0, 0, 0] as V3);
    const out = dot3(n, sub(fc, ctr)) > 0 ? n : mul(n, -1);
    return dot3(out, VIEW) > 1e-6;
  });
}

const depth = (f: JFace) => dot3(f.pts.reduce((a, b) => add(a, mul(b, 1 / f.pts.length)), [0, 0, 0] as V3), VIEW);

/** The two plates of every joint, painted, then the joint's own parts on top. */
function joint3(ic: Ico, gap: number, parts: (A: ReturnType<typeof plate>, B: ReturnType<typeof plate>) => void, slit = false) {
  const A = plate(-1, JT, gap, JL);
  const B = plate(1, JT, gap, JL);
  const faces = [...prism(A.pts, true, [A.band(1 / 3, 2 / 3)]), ...prism(B.pts, true, [B.band(1 / 3, 2 / 3)])];
  if (slit) faces.push(...prism([A.pts[0], B.pts[0], B.pts[3], A.pts[3]], "#e0a458"));
  faces.sort((a, b) => depth(a) - depth(b));
  for (const f of faces) {
    ic.poly(f.pts, { closed: true, fill: f.fill });
    for (const e of f.extra ?? []) ic.poly(e.pts, { closed: true, fill: e.fill, thin: e.thin });
  }
  parts(A, B);
}

/** A point on plate P's top face, s along the plate, w along the ridge,
 * lifted a hair off the surface. */
const onTop = (P: ReturnType<typeof plate>, s: number, w: number, lift = 0.02): V3 => {
  const n = unit(sub(J3(P.at(s, 0), 0), J3(P.at(s, 1), 0)));
  return add(J3(P.at(s, 0), w), mul(n, lift));
};

/** A small disk lying on plate P's top face: a screw head or a bolt. */
function disk(ic: Ico, P: ReturnType<typeof plate>, s: number, w: number, r: number, lift = 0.02) {
  const c = onTop(P, s, w, lift);
  const e1 = unit(sub(J3(P.at(s + 1, 0), 0), J3(P.at(s, 0), 0)));
  const pts = Array.from({ length: 16 }, (_, i) => add(c, add(mul(e1, r * Math.cos(rad(22.5 * i))), mul(JR, r * Math.sin(rad(22.5 * i))))));
  ic.poly(pts, { closed: true, fill: "#e0a458" });
}

/** A CLT slab in world coordinates: plan polygon `pts` (either winding),
 * underside at z, thickness t. Visible sides first (with
 * the cross layer as a band, as on the joint icons), then the top face. */
function slab(ic: Ico, pts: P2[], z: number, t: number, band = true) {
  const n = pts.length;
  let A = 0;
  for (let i = 0; i < n; i++) A += pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1];
  const o = Math.sign(A);
  for (let i = 0; i < n; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % n];
    // Outward normal (o * dy, -o * dx); the side faces the viewer if it
    // points towards +x + y.
    if (o * (by - ay) - o * (bx - ax) <= 1e-9) continue;
    ic.face([[ax, ay, z], [bx, by, z], [bx, by, z + t], [ax, ay, z + t]]);
    if (band)
      ic.poly([[ax, ay, z + t / 3], [bx, by, z + t / 3], [bx, by, z + (2 * t) / 3], [ax, ay, z + (2 * t) / 3]], {
        closed: true,
        thin: true,
        fill: "rgba(224,164,88,0.5)",
      });
  }
  ic.face(pts.map(([x, y]) => [x, y, z + t] as V3));
}

/** Light for shading plates by orientation. */
const LIGHT = unit([-0.6, 0.3, 1]);

/** A Goldberg dome GP(n, 0): the dual of a frequency-n geodesic
 * icosahedron (hexagons and 12 pentagons), each face made planar in the
 * tangent plane at its vertex. Radius R, cut by the ground plane
 * z = Z0 * R: faces below are dropped, faces across it are clipped to half
 * plates (cut = true), slivers dropped. s is the mean plate radius. */
function goldbergDome(n: number, Z0f: number, turn: number): { faces: { pts: V3[]; cut: boolean }[]; R: number; s: number } {
  const ph = (1 + Math.sqrt(5)) / 2;
  const I: V3[] = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) I.push([0, a, b * ph], [a, b * ph, 0], [b * ph, 0, a]);
  const Iu = I.map((v) => unit(v));
  const e0 = Math.min(...Iu.slice(1).map((q) => Math.hypot(...sub(q, Iu[0]))));
  const isE = (i: number, j: number) => Math.abs(Math.hypot(...sub(Iu[i], Iu[j])) - e0) < 1e-6;
  // Geodesic vertices and triangles.
  const key = (v: V3) => v.map((x) => x.toFixed(5)).join(",");
  const vid = new Map<string, number>();
  const verts: V3[] = [];
  const idOf = (v: V3) => {
    const u = unit(v);
    const k = key(u);
    if (!vid.has(k)) {
      vid.set(k, verts.length);
      verts.push(u);
    }
    return vid.get(k)!;
  };
  const tris: [number, number, number][] = [];
  for (let i = 0; i < 12; i++)
    for (let j = i + 1; j < 12; j++)
      for (let k = j + 1; k < 12; k++) {
        if (!(isE(i, j) && isE(j, k) && isE(i, k))) continue;
        const [A, B, C] = [Iu[i], Iu[j], Iu[k]];
        const P = (a: number, b: number) => idOf(add(add(mul(A, (n - a - b) / n), mul(B, a / n)), mul(C, b / n)));
        for (let a = 0; a < n; a++)
          for (let b = 0; a + b < n; b++) {
            tris.push([P(a, b), P(a + 1, b), P(a, b + 1)]);
            if (a + b < n - 1) tris.push([P(a + 1, b), P(a + 1, b + 1), P(a, b + 1)]);
          }
      }
  // Rotate: a pentagon vertex (0, 1, ph) to +z, then turn about z.
  const t = unit([0, 1, ph]);
  const kx = unit(cross(t, [0, 0, 1]));
  const ang = Math.acos(t[2]);
  const rot = (v: V3): V3 => {
    const c = Math.cos(ang);
    const sn = Math.sin(ang);
    const w = add(add(mul(v, c), mul(cross(kx, v), sn)), mul(kx, dot3(kx, v) * (1 - c)));
    return [w[0] * Math.cos(turn) - w[1] * Math.sin(turn), w[0] * Math.sin(turn) + w[1] * Math.cos(turn), w[2]];
  };
  const R = 3;
  const V = verts.map((v) => mul(rot(v), R));
  const cents = tris.map(([a, b, c]) => mul(unit(add(add(V[a], V[b]), V[c])), R));
  const raw: V3[][] = V.map((v, i) => {
    const nrm = unit(v);
    const pts = tris.flatMap((tr, ti) => (tr.includes(i) ? [cents[ti]] : []));
    const d = pts.reduce((acc, q) => acc + dot3(q, nrm), 0) / pts.length;
    const flat = pts.map((q) => sub(q, mul(nrm, dot3(q, nrm) - d)));
    const c = mul(nrm, d);
    const u = unit(sub(flat[0], c));
    const w = cross(nrm, u);
    const an = (q: V3) => Math.atan2(dot3(sub(q, c), w), dot3(sub(q, c), u));
    return flat.sort((p, q) => an(p) - an(q));
  });
  const sz = raw.reduce((acc, f) => acc + Math.hypot(...sub(f[0], mul(f.reduce((x, y) => add(x, y), [0, 0, 0] as V3), 1 / f.length))), 0) / raw.length;
  const Z0 = Z0f * R;
  const faces: { pts: V3[]; cut: boolean }[] = [];
  for (const f of raw) {
    if (f.every((q) => q[2] >= Z0)) {
      faces.push({ pts: f.map((q) => [q[0], q[1], q[2] - Z0] as V3), cut: false });
      continue;
    }
    if (f.every((q) => q[2] <= Z0)) continue;
    const zs = f.map((q) => q[2]);
    if ((Math.max(...zs) - Z0) / (Math.max(...zs) - Math.min(...zs)) < 0.25) continue;
    const out: V3[] = [];
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      if (a[2] >= Z0) out.push(a);
      if ((a[2] >= Z0) !== (b[2] >= Z0)) out.push(add(a, mul(sub(b, a), (Z0 - a[2]) / (b[2] - a[2]))));
    }
    faces.push({ pts: out.map((q) => [q[0], q[1], q[2] - Z0] as V3), cut: true });
  }
  return { faces, R, s: sz };
}

/** Table coordinates to plan: a along the table, b across it. The table
 * is turned 25 degrees off the screen's horizontal so its end and the
 * gantry show depth. */
const TA: P2 = [Math.cos(rad(-25)), Math.sin(rad(-25))];
const TB: P2 = [-TA[1], TA[0]];
const J2 = ([a, b]: P2): P2 => [a * TA[0] + b * TB[0], a * TA[1] + b * TB[1]];
const L3 = (a: number, b: number, z: number): V3 => [...J2([a, b]), z] as V3;
/** A box in table coordinates: its faces towards the viewer are the end
 * (+a), the near side (+b) and the top. */
function obox(ic: Ico, [a0, a1]: P2, [b0, b1]: P2, [z0, z1]: P2) {
  ic.face([L3(a1, b0, z0), L3(a1, b1, z0), L3(a1, b1, z1), L3(a1, b0, z1)]);
  ic.face([L3(a0, b1, z0), L3(a1, b1, z0), L3(a1, b1, z1), L3(a0, b1, z1)]);
  ic.face([L3(a0, b0, z1), L3(a1, b0, z1), L3(a1, b1, z1), L3(a0, b1, z1)]);
}


/** One hexagon size, and one boundary, for both evolved icons. */
const EVO_R = 1.15;
const EVO_B = 4.8;

const hyparZ = (x: number, y: number) => 1.5 * ((x / 2.4) * (1 - y / 2.4) + (1 - x / 2.4) * (y / 2.4));
const hyparCorners = (): V3[] => [
  [0, 0, hyparZ(0, 0)],
  [2.4, 0, hyparZ(2.4, 0)],
  [2.4, 2.4, hyparZ(2.4, 2.4)],
  [0, 2.4, hyparZ(0, 2.4)],
];
const freeZ = (x: number, y: number) =>
  0.28 * Math.sin(rad(300 * x + 40)) + 0.22 * Math.cos(rad(260 * y - 30)) + 0.2 * x * y + 0.5;

const icons: Record<string, (ic: Ico) => void> = {
  // Each route as a gesture, input and output (s-fdx1, the process column).
  // Constructed: four straight boundary lines span a ruled surface (hypar).
  "constructed-in"(ic) {
    const c = hyparCorners();
    for (let i = 0; i < 4; i++) ic.line([c[i], c[(i + 1) % 4]]);
    for (const p of c) ic.dot(p, 2);
  },
  "constructed-out"(ic) {
    const L = 2.4;
    const z = hyparZ;
    const N = 6;
    ic.face([[0, 0, z(0, 0)], [L, 0, z(L, 0)], [L, L, z(L, L)], [0, L, z(0, L)]]);
    for (let i = 1; i < N; i++) {
      const t = (i / N) * L;
      ic.line([[t, 0, z(t, 0)], [t, L, z(t, L)]], { thin: true });
      ic.line([[0, t, z(0, t)], [L, t, z(L, t)]], { thin: true });
    }
    ic.line(hyparCorners(), { closed: true });
  },

  // Fitted: a given freeform surface, then planar plates laid onto it.
  "fitted-in"(ic) {
    // A NURBS patch: the surface with its u/v isocurves, and the faint
    // control net hovering over it.
    patch(ic, freeZ, 4, 4, true);
    const n = 3;
    const cp = (i: number, j: number): V3 => [(2.4 * i) / n, (2.4 * j) / n, freeZ(i / n, j / n) + 0.35];
    for (let i = 0; i <= n; i++) {
      ic.line(Array.from({ length: n + 1 }, (_, j) => cp(i, j)), { thin: true, dash: true });
      ic.line(Array.from({ length: n + 1 }, (_, j) => cp(j, i)), { thin: true, dash: true });
    }
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) ic.dot(cp(i, j), 1.4);
  },
  "fitted-out"(ic) {
    patch(ic, freeZ, 1, 1, false);
    // A hex layout in the domain, each edge lifted onto the surface.
    const r = 0.15;
    const w = r * Math.sqrt(3);
    const inside = ([u, v]: P2) => u > -1e-6 && u < 1 + 1e-6 && v > -1e-6 && v < 1 + 1e-6;
    for (let j = -1; j < 7; j++)
      for (let i = -1; i < 6; i++) {
        const cx = i * w + (j % 2 ? w / 2 : 0);
        const cy = j * r * 1.5;
        const h = hexAt(cx, cy, r);
        h.forEach((p, k) => {
          const q = h[(k + 1) % 6];
          if (!inside(p) || !inside(q)) return;
          const pts: V3[] = Array.from({ length: 5 }, (_, m) => {
            const u = p[0] + ((q[0] - p[0]) * m) / 4;
            const v = p[1] + ((q[1] - p[1]) * m) / 4;
            return [u * 2.4, v * 2.4, freeZ(u, v)];
          });
          ic.line(pts, { thin: true });
        });
      }
  },

  // Evolved: the simplest mesh, one hexagon, and a boundary; the mesh grows
  // towards the boundary.
  "evolved-in"(ic) {
    // One cell dividing: two regular hexagons of the mesh's size, slightly
    // overlapping, with the spindle fibres running pole to pole between
    // them (an upper arc, a straight middle line, a lower arc), no pole dots.
    const r = EVO_R;
    const cx = 0.88 * ((r * Math.sqrt(3)) / 2);
    ic.flat(circle(0, 0, EVO_B), { closed: true, thin: true, dash: true });
    for (const x of [-cx, cx]) ic.flat(hexAt(x, 0, r, 30), { closed: true, fill: "rgba(224,164,88,0.22)" });
    const px = cx + 0.4 * r;
    const bulge = 0.42 * r;
    for (const sgn of [-1, 0, 1]) {
      const pts: P2[] = [];
      for (let k = 0; k <= 16; k++) {
        const u = -1 + (2 * k) / 16;
        pts.push([px * u, sgn * bulge * (1 - u * u)]);
      }
      ic.flat(pts, { thin: true });
    }
  },
  "evolved-out"(ic) {
    // The grown mesh, cells the same size as the dividing cell's halves.
    ic.flat(circle(0, 0, EVO_B), { closed: true, thin: true, dash: true });
    const cells = [...hexRing(1), ...hexRing(2).filter(([x, y]) => Math.hypot(x, y) < 3.2)];
    // Pointy-topped, as the dividing cell: rotate the flat-topped tiling by 30 degrees.
    const c30 = Math.cos(rad(30));
    const s30 = Math.sin(rad(30));
    for (const [x, y] of cells) {
      const X = (x * c30 - y * s30) * EVO_R;
      const Y = (x * s30 + y * c30) * EVO_R;
      ic.flat(hexAt(X, Y, EVO_R, 30), { closed: true, thin: true });
    }
    ic.flat(hexAt(0, 0, EVO_R, 30), { closed: true, fill: "rgba(224,164,88,0.4)" });
  },

  // A barrel from smooth to creased: crease amplitude 0, 1/3, 2/3, 1.
  crease0(ic) {
    barrel(ic, 0);
  },
  crease1(ic) {
    barrel(ic, 1 / 3);
  },
  crease2(ic) {
    barrel(ic, 2 / 3);
  },
  crease3(ic) {
    barrel(ic, 1);
  },

  // Plan patterns, each clipped to a square of side 3.
  tri(ic) {
    const s = 1;
    const hh = (s * Math.sqrt(3)) / 2;
    for (let j = 0; j < 4; j++)
      for (let i = -1; i < 4; i++) {
        const x0 = i * s + (j % 2 ? s / 2 : 0);
        const y0 = j * hh;
        ic.flat([[x0, y0], [x0 + s, y0], [x0 + s / 2, y0 + hh]], { closed: true, thin: true });
        ic.flat([[x0 + s, y0], [x0 + s / 2, y0 + hh], [x0 + (3 * s) / 2, y0 + hh]], { closed: true, thin: true });
      }
  },
  quad(ic) {
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 3; i++) ic.flat([[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], { closed: true, thin: true });
  },
  hex(ic) {
    // Symmetric about the centre: a centre cell and two rings, cropped square.
    for (const k of [0, 1, 2]) for (const c of hexRing(k)) ic.flat(hexAt(c[0], c[1], 1, 0), { closed: true, thin: true });
  },
  mix(ic) {
    // Rows of hexagons with strips of quads between them, centred on a hexagon.
    const r = 1;
    const w = r * Math.sqrt(3);
    const q = 1;
    const dy = 2 * r + q;
    for (let j = -2; j <= 2; j++) {
      const y = j * dy;
      for (let i = -3; i <= 3; i++) {
        const x = i * w;
        ic.flat(hexAt(x, y, r), { closed: true, thin: true });
        // The two quads hanging under this hexagon's lower edges.
        ic.flat([[x - w / 2, y + r / 2], [x, y + r], [x, y + r + q], [x - w / 2, y + r / 2 + q]], { closed: true, thin: true });
        ic.flat([[x, y + r], [x + w / 2, y + r / 2], [x + w / 2, y + r / 2 + q], [x, y + r + q]], { closed: true, thin: true });
      }
    }
  },

  // The plate shell: the same hex mesh as load transfer, fabrication, assembly.
  "shell-load"(ic) {
    // A whole small shell: a low dome of planar hex plates (the centre and
    // two rings, each plate the dome's tangent plane at its centre, shaded
    // by orientation). The grid is turned 15 degrees so it is symmetric
    // about the view. The load is shown as the dual graph, plate to plate
    // from the crown out to the rim, placed on the plates. All grey.
    const GR = "#a49e92";
    const Rd = 4.6; // dome radius in plan (beyond the outer plates)
    const Hd = 1.9; // rise
    const TURN = rad(15);
    const rot2 = ([x, y]: P2): P2 => [x * Math.cos(TURN) - y * Math.sin(TURN), x * Math.sin(TURN) + y * Math.cos(TURN)];
    const z = ([x, y]: P2) => Hd * (1 - (x * x + y * y) / (Rd * Rd));
    const grad = ([x, y]: P2): P2 => [(-2 * Hd * x) / (Rd * Rd), (-2 * Hd * y) / (Rd * Rd)];
    /** Height of plate c's plane at plan point p. */
    const onPlate = (c: P2, p: P2): V3 => {
      const [gx, gy] = grad(c);
      return [p[0], p[1], z(c) + gx * (p[0] - c[0]) + gy * (p[1] - c[1])];
    };
    const cells: P2[] = [0, 1, 2].flatMap((k) => hexRing(k)).map(rot2);
    const plate = (c: P2): V3[] => hexAt(c[0], c[1], 0.97, 15).map((q) => onPlate(c, q));
    const toneOf = (c: P2) => {
      const [gx, gy] = grad(c);
      const d = dot3(unit([-gx, -gy, 1]), LIGHT);
      return d > 0.93 ? "#3a2c1b" : d > 0.83 ? "#2a2015" : "#1d1711";
    };
    for (const c of [...cells].sort((p, q) => p[0] + p[1] - (q[0] + q[1]))) ic.poly(plate(c), { closed: true, fill: toneOf(c), bold: true });
    // The dual graph as arrows: from each plate centre to its neighbours'
    // centres one ring further out (crown, ring 1, ring 2), over the
    // plates and across the shared edge; then from each outer plate to the
    // rim. Trimmed at both ends so the heads stay clear of the centres.
    const near = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const ring = (k: number) => hexRing(k).map(rot2);
    const lerp3 = (p: V3, q: V3, t: number): V3 => add(p, mul(sub(q, p), t));
    const T0 = 0.24;
    for (const k of [0, 1])
      for (const c0 of ring(k))
        for (const c1 of ring(k + 1)) {
          if (Math.abs(near(c0, c1) - Math.sqrt(3)) > 1e-6) continue;
          const m: P2 = [(c0[0] + c1[0]) / 2, (c0[1] + c1[1]) / 2];
          const mz: V3 = [m[0], m[1], (onPlate(c0, m)[2] + onPlate(c1, m)[2]) / 2];
          const p0 = onPlate(c0, c0);
          const p1 = onPlate(c1, c1);
          ic.arrow([lerp3(p0, mz, 2 * T0), mz, lerp3(mz, p1, 1 - 2 * T0)], GR, true);
        }
    // Ring 2 to the rim: radially out to the plate's outer boundary.
    for (const c of ring(2)) {
      const u = unit([c[0], c[1], 0]);
      const corner = Math.abs(near(c, [0, 0]) - 2 * Math.sqrt(3)) < 1e-6;
      const reach = corner ? 0.97 * Math.cos(rad(30)) : 0.97;
      const e: P2 = [c[0] + u[0] * reach, c[1] + u[1] * reach];
      const p0 = onPlate(c, c);
      const pe = onPlate(c, e);
      ic.arrow([lerp3(p0, pe, 2 * T0), pe], GR, true);
    }
  },


  "shell-fab"(ic) {
    // A gantry machining centre of the kind the group has: a long, low bed
    // with cross consoles carrying vacuum pods, a flat CLT blank on the
    // pods with hex plates nested and cut in it, and over the left of the
    // bed the enclosed gantry house, a saddle hugging the bed: its front
    // and back faces run down to the bed's base, the bed passing through
    // the tunnel under it; a dark window in the upper front. The bed runs
    // nearly along the screen's horizontal (a), its width into depth (b).
    // Painted far to near: everything left of the house's near end first,
    // then the house, then the bed beyond it.
    const T = 0.3; // bed top
    const LA = 6.4; // bed length
    const WB = 2.2; // bed width
    const hb = WB / 2;
    const h0 = 0.5; // the house, along the bed
    const h1 = 2.4;
    const HL = 1.0; // roof of the tunnel
    const HT = 2.4; // top of the house
    const bk = -0.35; // house back face
    const fb = WB + 0.35; // house front face
    const C = T + 0.08;
    const P = C + 0.18;
    const z1 = P + 0.2; // blank top
    const A0 = 1.2;
    const A1 = LA - 0.3;
    const B0 = 0.25;
    const B1 = WB - 0.25;
    const hr = 0.34;
    const cells: P2[] = [];
    for (let i = 0; ; i++) {
      const ca = A0 + 0.08 + hr + 1.5 * hr * i;
      if (ca + hr > A1 - 0.05) break;
      for (let j = 0; ; j++) {
        const cb = B0 + 0.08 + (Math.sqrt(3) / 2) * hr * (1 + (i % 2)) + Math.sqrt(3) * hr * j;
        if (cb + (Math.sqrt(3) / 2) * hr > B1 - 0.05) break;
        cells.push([ca, cb]);
      }
    }
    // The bed and what is on it over [a0, a1].
    const bedPart = (a0: number, a1: number, cellIn: (c: P2) => boolean) => {
      obox(ic, [a0, a1], [0, WB], [0, T]);
      for (let i = 0; i < 7; i++) {
        const c0 = 0.4 + i * 0.9;
        if (c0 < a0 || c0 >= a1) continue;
        obox(ic, [c0 - 0.04, c0 + 0.34], [0.1, WB - 0.1], [T, C]);
        for (const b of [0.35, WB - 0.65]) obox(ic, [c0, c0 + 0.3], [b, b + 0.3], [C, P]);
      }
      const ba0 = Math.max(a0, A0);
      const ba1 = Math.min(a1, A1);
      if (ba1 > ba0) obox(ic, [ba0, ba1], [B0, B1], [P, z1]);
      for (const c of cells.filter(cellIn)) ic.poly(hexAt(c[0], c[1], hr, 0).map(([u, v]) => L3(u, v, z1)), { closed: true, thin: true });
    };
    bedPart(0, h1, (c) => c[0] - hr < h1);
    // The house: top, front (one face down to the base) with its window,
    // and the near end, a saddle round the tunnel the bed runs through.
    ic.face([L3(h0, bk, HT), L3(h1, bk, HT), L3(h1, fb, HT), L3(h0, fb, HT)]);
    ic.face([L3(h0, fb, 0), L3(h1, fb, 0), L3(h1, fb, HT), L3(h0, fb, HT)]);
    ic.poly([L3(h0 + 0.18, fb, HL + 0.15), L3(h1 - 0.18, fb, HL + 0.15), L3(h1 - 0.18, fb, HT - 0.22), L3(h0 + 0.18, fb, HT - 0.22)], {
      closed: true,
      thin: true,
      fill: "#0b0a08",
    });
    const tg = 0.06; // clearance round the bed
    ic.face([
      L3(h1, bk, 0),
      L3(h1, bk, HT),
      L3(h1, fb, HT),
      L3(h1, fb, 0),
      L3(h1, WB + tg, 0),
      L3(h1, WB + tg, HL),
      L3(h1, -tg, HL),
      L3(h1, -tg, 0),
    ]);
    bedPart(h1, LA, (c) => c[0] - hr >= h1);
  },





  "shell-asm"(ic) {
    // A large dome going up, only its front drawn: a Goldberg polyhedron
    // GP(4, 0) (planar hexagons, 12 pentagons) cut by the ground just below
    // its equator, so the base course is half plates on the ground. The
    // first course placed on the viewer's side (half plates and the full
    // plates between them), one more half plate on each end, shaded by
    // orientation; one plate of the next course arriving above and to the
    // right, dashed leader lines from its vertices to its dashed place.
    const { faces, s: ps } = goldbergDome(4, -0.05, 0);
    const cen = (f: V3[]) => mul(f.reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / f.length);
    const az = (f: V3[]) => Math.atan2(cen(f)[1], cen(f)[0]);
    const front = rad(45); // towards the viewer (+x, +y)
    const signed = (f: V3[]) => Math.atan2(Math.sin(az(f) - front), Math.cos(az(f) - front));
    const nrm = (f: V3[]) => unit(cen(f));
    const toneOf = (f: V3[]) => {
      const d = dot3(nrm(f), LIGHT);
      return d > 0.5 ? "#3a2c1b" : d > 0.1 ? "#2a2015" : "#1d1711";
    };
    const depth = (f: V3[]) => dot3(cen(f), VIEW);
    // The first course: the half plates and the full plates between them.
    const z1 = Math.min(...faces.filter((f) => !f.cut).map((f) => cen(f.pts)[2]));
    const course = faces.filter((f) => cen(f.pts)[2] < z1 + 0.4 * ps);
    const placed = course.filter((f) => Math.abs(signed(f.pts)) < rad(32));
    // One more on each end (screen left is +az): the next half plates.
    const nextHalf = (side: number) =>
      course
        .filter((f) => f.cut && !placed.includes(f) && side * signed(f.pts) > 0)
        .sort((p, q) => side * signed(p.pts) - side * signed(q.pts))[0];
    placed.push(nextHalf(1), nextHalf(-1));
    // The arriving plate: a hexagon of the next course just right of the
    // front, lifted out, up and to the screen's right.
    const nextRow = faces.filter((f) => f.pts.length === 6 && !f.cut && cen(f.pts)[2] > z1 + 0.4 * ps && cen(f.pts)[2] < z1 + 2 * ps);
    const arriving = [...nextRow].sort((p, q) => Math.abs(signed(p.pts) + rad(8)) - Math.abs(signed(q.pts) + rad(8)))[0];
    const nh = nrm(arriving.pts);
    const k = ps / 1.21; // plate size against the earlier icon's
    const lift = mul(add(add(mul(unit([nh[0], nh[1], 0]), 0.8), mul(unit([1, -1, 0]), 1.8)), [0, 0, 1.6]), k);
    const up = arriving.pts.map((q) => add(q, lift));
    for (const f of [...placed].sort((p, q) => depth(p.pts) - depth(q.pts))) ic.poly(f.pts, { closed: true, fill: toneOf(f.pts), bold: true });
    ic.poly(arriving.pts, { closed: true, thin: true, dash: true });
    arriving.pts.forEach((q, i) => ic.poly([q, up[i]], { thin: true, dash: true }));
    ic.poly(up, { closed: true, fill: toneOf(arriving.pts), bold: true });
  },




  // Joints, hinge to rigid as in s-jnt1: finger, screwed, bolted, glued.
  // All four in true isometric, from 3D (see joint3).
  // Wood-wood line hinge: the fingers interlock across the ridge, drawn as
  // the seam on the top faces.
  linehinge(ic) {
    joint3(ic, 0, (A, B) => {
      const n = 4;
      const d = 0.7;
      const seam: V3[] = [];
      for (let k = 0; k < n; k++) {
        const P = k % 2 ? B : A;
        const w0 = (k * JD) / n;
        const w1 = ((k + 1) * JD) / n;
        seam.push(onTop(P, d, w0), onTop(P, d, w1));
        if (k < n - 1) seam.push(onTop(A, 0, w1, 0.02));
      }
      ic.poly(seam, { bold: true });
    });
  },
  // Screwed: inclined, fully threaded screws cross the seam. The same rows
  // of heads on both plates, mirrored about the ridge; each shank (dashed,
  // inside the timber) runs from its head along its axis into the other plate.
  screwed(ic) {
    joint3(ic, 0, (A, B) => {
      const ws = [0.25, 0.5, 0.75].map((k) => k * JD);
      const s = 0.75;
      for (const [P, Q] of [[A, B], [B, A]] as const)
        for (const w of ws) {
          const head = onTop(P, s, w, 0);
          const tip = J3(Q.at(0.55, 0.85), w);
          ic.poly([head, tip], { thin: true, dash: true });
        }
      for (const P of [A, B]) for (const w of ws) disk(ic, P, s, w, 0.09);
    });
  },
  // Bolted: a bent steel plate centred over the ridge, bolts mirrored on
  // both sides and evenly spaced along the ridge.
  connector(ic) {
    joint3(ic, 0, (A, B) => {
      const w0 = 0.2 * JD;
      const w1 = 0.8 * JD;
      const so = 1.25;
      for (const P of [A, B])
        ic.poly([onTop(P, 0, w0, 0.04), onTop(P, so, w0, 0.04), onTop(P, so, w1, 0.04), onTop(P, 0, w1, 0.04)], { closed: true, fill: "#5c4528" });
      for (const P of [A, B]) for (const k of [1 / 3, 2 / 3]) disk(ic, P, 0.62, w0 + k * (w1 - w0), 0.09, 0.05);
    });
  },
  // Glued: the cast slit runs the length of the ridge, nothing else.
  glued(ic) {
    joint3(ic, 0.05, () => {}, true);
  },
};

/** Fixed plan windows (side, centred on the origin) for symmetric patterns. */
const WINDOW: Record<string, number> = { hex: 5.2, mix: 5.6 };


/** SVG markup for one icon, fitted into the w x h box centred on (cx, cy). */
/** A fresh prefix for one copy of the diagram, so its SVG ids are unique
 * on a page that shows the diagram on several slides. */
let fdxSeq = 0;
export const fdxUid = () => `fdx${++fdxSeq}`;

export function fdxIcon(name: string, cx: number, cy: number, w: number, h: number, fill: string, uid = "fdx"): string {
  const ic = new Ico();
  icons[name](ic);
  const all: P2[] = [];
  for (const it of ic.items) {
    if (it.k === "dot") all.push(it.c);
    else all.push(...it.pts);
  }
  // Plan patterns are cropped to a square window, not fitted to their extent.
  const square = ["tri", "quad", "hex", "mix"].includes(name);
  let [x0, x1, y0, y1] = [
    Math.min(...all.map((p) => p[0])),
    Math.max(...all.map((p) => p[0])),
    Math.min(...all.map((p) => p[1])),
    Math.max(...all.map((p) => p[1])),
  ];
  if (square) {
    const m = 0.25;
    const side = WINDOW[name] ?? Math.min(x1 - x0, y1 - y0) - 2 * m;
    const ccx = WINDOW[name] ? 0 : (x0 + x1) / 2;
    const ccy = WINDOW[name] ? 0 : (y0 + y1) / 2;
    x0 = ccx - side / 2;
    y0 = ccy - side / 2;
    x1 = x0 + side;
    y1 = y0 + side;
  }
  const s = Math.min(w / (x1 - x0), h / (y1 - y0));
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const T = ([x, y]: P2): string => `${(cx + (x - mx) * s).toFixed(1)},${(cy + (y - my) * s).toFixed(1)}`;
  const out: string[] = [];
  for (const it of ic.items) {
    if (it.k === "dot") {
      const [px, py] = T(it.c).split(",");
      out.push(`<circle cx="${px}" cy="${py}" r="${it.r}" fill="#e0a458"/>`);
    } else if (it.k === "path") {
      const d = "M" + it.pts.map(T).join("L") + (it.closed ? "Z" : "");
      const f = it.fill === true ? fill : it.fill || "none";
      if (it.bare) {
        out.push(`<path d="${d}" fill="${f}" stroke="${f}" stroke-width="0.6" stroke-linejoin="round"/>`);
        continue;
      }
      out.push(
        `<path d="${d}" fill="${f}" stroke="${it.color ?? "#e0a458"}" stroke-width="${it.thin ? 0.8 : it.bold ? 1.0 : 1.3}"${it.dash ? ' stroke-dasharray="3 3" stroke-opacity="0.6"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`,
      );
    } else {
      const d = "M" + it.pts.map(T).join("L");
      const n = it.pts.length;
      const [ex, ey] = T(it.pts[n - 1]).split(",").map(Number);
      const [px, py] = T(it.pts[n - 2]).split(",").map(Number);
      const a = Math.atan2(ey - py, ex - px);
      // Head length follows the whole arrow's span, so curved arrows
      // (many short segments) keep a visible head.
      const [sx0, sy0] = T(it.pts[0]).split(",").map(Number);
      const hl = Math.min(it.thin ? 3.2 : 7, 0.35 * Math.hypot(ex - sx0, ey - sy0));
      const h1 = `${(ex - hl * Math.cos(a - 0.5)).toFixed(1)},${(ey - hl * Math.sin(a - 0.5)).toFixed(1)}`;
      const h2 = `${(ex - hl * Math.cos(a + 0.5)).toFixed(1)},${(ey - hl * Math.sin(a + 0.5)).toFixed(1)}`;
      out.push(
        `<path d="${d}M${h1}L${ex},${ey}L${h2}" fill="none" stroke="${it.color ?? "#e0a458"}" stroke-width="${it.thin ? 0.9 : 1.3}" stroke-linejoin="round" stroke-linecap="round"/>`,
      );
    }
  }
  // Plan patterns: clip to the window.
  if (square) {
    const id = `${uid}-c-${name}-${Math.round(cx)}-${Math.round(cy)}`;
    const bx = cx - ((x1 - x0) * s) / 2;
    const by = cy - ((y1 - y0) * s) / 2;
    const bw = (x1 - x0) * s;
    const bh = (y1 - y0) * s;
    const frame = `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="none" stroke="#e0a458" stroke-width="0.8" stroke-opacity="0.5"/>`;
    return `<clipPath id="${id}"><rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}"/></clipPath>${frame}<g clip-path="url(#${id})">${out.join("")}</g>`;
  }
  return out.join("");
}
