// s-ffd1: the 16 isometric line icons of the plate-shell co-design diagram.
// A tiny painter: every icon is built from 3D faces and lines in world units,
// projected isometrically (x right-down, y left-down, z up), drawn in the
// order they are added (back to front), and fitted into a pixel box. Faces
// are filled with the cell colour so nearer parts hide farther ones.

type V3 = [number, number, number];
type P2 = [number, number];

const C = Math.cos(Math.PI / 6);
const S = 0.5;
const proj = ([x, y, z]: V3): P2 => [(x - y) * C, (x + y) * S - z];
const rad = (d: number) => (d * Math.PI) / 180;

type Item =
  | { k: "path"; pts: P2[]; closed: boolean; fill: boolean; thin?: boolean; dash?: boolean }
  | { k: "arrow"; pts: P2[]; thin?: boolean }
  | { k: "dot"; c: P2; r: number };

class Ico {
  items: Item[] = [];
  face(p: V3[]) {
    this.items.push({ k: "path", pts: p.map(proj), closed: true, fill: true });
  }
  line(p: V3[], o: { closed?: boolean; thin?: boolean; dash?: boolean } = {}) {
    this.items.push({ k: "path", pts: p.map(proj), closed: !!o.closed, fill: false, thin: o.thin, dash: o.dash });
  }
  /** Screen-space shape: offsets in projected units from a 3D anchor. */
  scr(a: V3, offs: P2[], o: { closed?: boolean; fill?: boolean; thin?: boolean } = {}) {
    const [ax, ay] = proj(a);
    this.items.push({
      k: "path",
      pts: offs.map(([x, y]) => [ax + x, ay + y]),
      closed: !!o.closed,
      fill: !!o.fill,
      thin: o.thin,
    });
  }
  arrow(p: V3[], thin = false) {
    this.items.push({ k: "arrow", pts: p.map(proj), thin });
  }
  scrArrow(a: V3, offs: P2[]) {
    const [ax, ay] = proj(a);
    this.items.push({ k: "arrow", pts: offs.map(([x, y]) => [ax + x, ay + y]) });
  }
  dot(a: V3, r = 3.2) {
    this.items.push({ k: "dot", c: proj(a), r });
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    this.face([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]);
    this.face([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]);
    this.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]);
  }
  /** Polygon in the xy plane extruded from z0 to z1. */
  prismZ(poly: P2[], z0: number, z1: number) {
    const ccw = area(poly) > 0;
    const sides: { d: number; f: V3[] }[] = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const n: P2 = ccw ? [ey, -ex] : [-ey, ex];
      if (n[0] + n[1] > 1e-9)
        sides.push({
          d: a[0] + a[1] + b[0] + b[1],
          f: [[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]],
        });
    });
    sides.sort((u, v) => u.d - v.d).forEach((s) => this.face(s.f));
    this.face(poly.map(([x, y]) => [x, y, z1]));
  }
  /** Polygon in the yz plane extruded along x from x0 to x1. */
  extrudeX(poly: P2[], x0: number, x1: number) {
    const ccw = area(poly) > 0;
    const sides: { d: number; f: V3[] }[] = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const ey = b[0] - a[0];
      const ez = b[1] - a[1];
      const n: P2 = ccw ? [ez, -ey] : [-ez, ey];
      if (n[0] + n[1] > 1e-9)
        sides.push({
          d: a[0] + a[1] + b[0] + b[1],
          f: [[x0, a[0], a[1]], [x0, b[0], b[1]], [x1, b[0], b[1]], [x1, a[0], a[1]]],
        });
    });
    sides.sort((u, v) => u.d - v.d).forEach((s) => this.face(s.f));
    this.face(poly.map(([y, z]) => [x1, y, z]));
  }
}

function area(p: P2[]) {
  let s = 0;
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  });
  return s / 2;
}

const norm = ([a, b]: P2): P2 => {
  const l = Math.hypot(a, b);
  return [a / l, b / l];
};

/** Section of a plate leaving a joint at the origin along dir, with its
 * joint end bevelled to the vertical bisector plane y = side * g / 2. */
function plateSec(dir: P2, t: number, L: number, g: number): P2[] {
  const d = norm(dir);
  const n: P2 = [-d[1], d[0]];
  const side = Math.sign(d[0]);
  const yb = (side * g) / 2;
  const at = (o: number): P2 => {
    // point on the line (o * n + s * d) with y = yb
    const s = (yb - o * n[0]) / d[0];
    return [o * n[0] + s * d[0], o * n[1] + s * d[1]];
  };
  const e1: P2 = [d[0] * L + (n[0] * t) / 2, d[1] * L + (n[1] * t) / 2];
  const e2: P2 = [d[0] * L - (n[0] * t) / 2, d[1] * L - (n[1] * t) / 2];
  return [at(t / 2), e1, e2, at(-t / 2)];
}

const shift = (p: P2[], [dy, dz]: P2): P2[] => p.map(([y, z]) => [y + dy, z + dz]);

function coins(ic: Ico, x: number, y: number, z: number, n = 3, r = 0.36, h = 0.12) {
  const arc = (zz: number, t0: number, t1: number): V3[] =>
    Array.from({ length: 17 }, (_, i) => {
      const t = rad(t0 + ((t1 - t0) * i) / 16);
      return [x + r * Math.cos(t), y + r * Math.sin(t), zz];
    });
  for (let i = 0; i < n; i++) {
    const z0 = z + i * h;
    const z1 = z0 + h;
    ic.face([...arc(z0, -45, 135), ...arc(z1, 135, -45)]);
  }
  const zt = z + n * h;
  ic.face(arc(zt, 0, 360));
  const rr = r * 0.5;
  ic.line(
    Array.from({ length: 25 }, (_, i) => {
      const t = rad((360 * i) / 24);
      return [x + rr * Math.cos(t), y + rr * Math.sin(t), zt] as V3;
    }),
    { thin: true },
  );
}

function drop(ic: Ico, a: V3, H = 1.5, R = 0.42) {
  const cy = -R;
  const ty = -H;
  const d = cy - ty;
  const al = Math.asin(R / d);
  const pts: P2[] = [[0, ty]];
  // arc from the right tangent point round the bottom to the left one
  const tr = Math.PI / 2 - al;
  for (let i = 0; i <= 24; i++) {
    const t = -tr + ((Math.PI + 2 * tr) * i) / 24;
    pts.push([R * Math.cos(t), cy + R * Math.sin(t)]);
  }
  ic.scr(a, pts, { closed: true, fill: true });
  ic.scr(
    a,
    Array.from({ length: 7 }, (_, i) => {
      const t = rad(150 + (60 * i) / 6);
      return [R * 0.62 * Math.cos(t), cy + R * 0.62 * Math.sin(t)] as P2;
    }),
    { thin: true },
  );
}


// Sections seen from their front end: a profile in a (v, z) plane, extruded
// back along a horizontal axis turned PHI from the x axis, so the profile
// faces the viewer and the depth recedes up and to the left.
const PHI = rad(36);
const E1: P2 = [Math.cos(PHI), Math.sin(PHI)];
const E2: P2 = [Math.sin(PHI), -Math.cos(PHI)];
const W = (u: number, v: number, z: number): V3 => [u * E1[0] + v * E2[0], u * E1[1] + v * E2[1], z];

function extSec(ic: Ico, poly: P2[], u0: number, u1: number) {
  const ccw = area(poly) > 0;
  const k = E2[0] + E2[1];
  const sides: { d: number; f: V3[] }[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const ev = b[0] - a[0];
    const ez = b[1] - a[1];
    const n: P2 = ccw ? [ez, -ev] : [-ez, ev];
    if (n[0] * k + n[1] > 1e-9)
      sides.push({
        d: (a[0] + b[0]) * k + a[1] + b[1],
        f: [W(u0, a[0], a[1]), W(u0, b[0], b[1]), W(u1, b[0], b[1]), W(u1, a[0], a[1])],
      });
  });
  sides.sort((x, y) => x.d - y.d).forEach((f) => ic.face(f.f));
  ic.face(poly.map(([v, z]) => W(u1, v, z)));
}
/** Two plates of a joint, the farther (v > 0, since E2 points away) first. */
function pair(ic: Ico, A: P2[], B: P2[], u0: number, u1: number) {
  extSec(ic, B, u0, u1);
  extSec(ic, A, u0, u1);
}
const arcVZ = (c: P2, r: number, a0: number, a1: number, n = 24): P2[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = rad(a0 + ((a1 - a0) * i) / n);
    return [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)];
  });

// ---------------------------------------------------------------- icons

const icons: Record<string, (ic: Ico) => void> = {
  span(ic) {
    const xs = [0, 1, 2, 3, 4];
    const zs = [0, 0.9, 0, 0.9, 0];
    const D = 1.5;
    for (let i = 0; i < 4; i++)
      ic.face([[xs[i], 0, zs[i]], [xs[i + 1], 0, zs[i + 1]], [xs[i + 1], D, zs[i + 1]], [xs[i], D, zs[i]]]);
    const yd = D + 0.55;
    ic.line([[0, D + 0.1, 0], [0, yd + 0.15, 0]], { thin: true });
    ic.line([[4, D + 0.1, 0], [4, yd + 0.15, 0]], { thin: true });
    ic.line([[0, yd, 0], [4, yd, 0]]);
    ic.line([[-0.15, yd - 0.15, 0], [0.15, yd + 0.15, 0]]);
    ic.line([[3.85, yd - 0.15, 0], [4.15, yd + 0.15, 0]]);
    const xh = 4.6;
    ic.line([[3.1, D, 0.9], [xh + 0.15, D, 0.9]], { thin: true });
    ic.line([[4.1, D, 0], [xh + 0.15, D, 0]], { thin: true });
    ic.line([[xh, D, 0], [xh, D, 0.9]]);
    ic.line([[xh - 0.15, D, -0.1], [xh + 0.15, D, 0.1]]);
    ic.line([[xh - 0.15, D, 0.8], [xh + 0.15, D, 1.0]]);
  },

  tess(ic) {
    const R = 1;
    const g = 0.88;
    const hexes = [30, 150, 270].map((th) => {
      const c: P2 = [R * Math.cos(rad(th)), R * Math.sin(rad(th))];
      const poly = Array.from({ length: 6 }, (_, k) => {
        const p = rad(th + 180 + 60 * k);
        return [c[0] + g * R * Math.cos(p), c[1] + g * R * Math.sin(p)] as P2;
      });
      return { c, poly };
    });
    hexes.sort((a, b) => a.c[0] + a.c[1] - (b.c[0] + b.c[1])).forEach((h) => ic.prismZ(h.poly, 0, 0.16));
    ic.dot([0, 0, 0.16], 3.6);
  },

  jangle(ic) {
    const J: P2 = [0, 1.2];
    const dA = norm([-1, -0.8]);
    const dB = norm([1, -0.8]);
    const t = 0.26;
    const U = 1.1;
    pair(ic, shift(plateSec(dA, t, 1.7, 0), J), shift(plateSec(dB, t, 1.7, 0), J), 0, U);
    const half = (Math.atan2(dB[0], -dB[1]) * 180) / Math.PI;
    const zc = J[1] - t / 2 / Math.sin(rad(half));
    ic.line(arcVZ([0, zc], 0.62, -90 - half, -90 + half).map(([v, z]) => W(U, v, z)));
  },

  glued(ic) {
    const J: P2 = [0, 1.2];
    const dA = norm([-1, -0.7]);
    const dB = norm([1, -0.7]);
    const t = 0.28;
    const L = 1.5;
    const U = 1.0;
    pair(ic, shift(plateSec(dA, t, L, 0.1), J), shift(plateSec(dB, t, L, 0.1), J), 0, U);
    for (const d of [dA, dB]) {
      const a: P2 = [J[0] + d[0] * (L + 0.15), J[1] + d[1] * (L + 0.15)];
      const b: P2 = [J[0] + d[0] * (L + 0.8), J[1] + d[1] * (L + 0.8)];
      ic.arrow([W(U, a[0], a[1]), W(U, b[0], b[1])]);
    }
    ic.arrow(arcVZ([J[0], J[1] + 0.05], 0.55, 160, 20).map(([v, z]) => W(U, v, z)));
  },

  gap(ic) {
    const dA = norm([-1, 0.62]);
    const dB = norm([1, 0.62]);
    pair(ic, plateSec(dA, 0.3, 1.7, 0.2), plateSec(dB, 0.3, 1.7, 0.2), 0, 1.1);
  },

  seal(ic) {
    const dA = norm([-1, 0.62]);
    const dB = norm([1, 0.62]);
    const t = 0.3;
    const g = 0.2;
    const U = 1.1;
    const A = plateSec(dA, t, 1.6, g);
    const B = plateSec(dB, t, 1.6, g);
    // tape under the slit
    const lowA = A[0][1] < A[3][1] ? A[0] : A[3];
    const lowB = B[0][1] < B[3][1] ? B[0] : B[3];
    const zt = Math.min(lowA[1], lowB[1]);
    extSec(ic, [[lowA[0] - 0.3, zt - 0.07], [lowB[0] + 0.3, zt - 0.07], [lowB[0] + 0.3, zt], [lowA[0] - 0.3, zt]], 0.1, U);
    pair(ic, A, B, 0, U);
    // a cradle holding both plates while the resin cures
    const pa: P2 = [dA[0] - (dA[1] * t) / 2, dA[1] + (dA[0] * t) / 2];
    const pb: P2 = [dB[0] + (dB[1] * t) / 2, dB[1] - (dB[0] * t) / 2];
    const zb = zt - 0.45;
    ic.line([W(U + 0.02, pa[0], pa[1]), W(U + 0.02, pa[0], zb), W(U + 0.02, pb[0], zb), W(U + 0.02, pb[0], pb[1])]);
  },

  clt(ic) {
    const n = 5;
    const T = 0.26;
    const Lx = 3.2;
    const Ly = 1.7;
    for (let i = 0; i < n; i++) ic.box(0, 0, i * T, Lx, Ly, (i + 1) * T);
    for (let i = 1; i < n; i += 2) {
      const zc = i * T + T / 2;
      for (let x = 0.3; x < Lx - 0.1; x += 0.4)
        ic.line([[x, Ly, i * T + 0.05], [x, Ly, (i + 1) * T - 0.05]], { thin: true });
      ic.line([[Lx, 0.1, zc], [Lx, Ly - 0.1, zc]], { thin: true });
    }
    for (let i = 0; i < n; i += 2)
      for (let y = 0.25; y < Ly - 0.1; y += 0.4)
        ic.line([[Lx, y, i * T + 0.05], [Lx, y, (i + 1) * T - 0.05]], { thin: true });
  },

  struct(ic) {
    const N = 3;
    const s = 1;
    const T = 0.16;
    ic.box(0, 0, 0, N * s, N * s, T);
    const hx = [0.14, 0.32, 0.54, 0.82, 1.2, 1.7];
    hx.forEach((x) => ic.line([[x, 0.04, T], [x, N - 0.04, T]], { thin: true, dash: false }));
    for (let i = 1; i < N; i++) {
      ic.line([[i * s, 0, T], [i * s, N * s, T]]);
      ic.line([[0, i * s, T], [N * s, i * s, T]]);
    }
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) ic.line([[i * s, j * s, T], [(i + 1) * s, (j + 1) * s, T]]);
  },

  nest(ic) {
    ic.box(0, 0, 0, 4.2, 2.6, 0.22);
    const z = 0.22;
    const polys: P2[][] = [
      [[0.2, 0.2], [1.4, 0.2], [1.7, 1.0], [1.1, 1.5], [0.2, 1.3]],
      [[1.6, 0.2], [2.8, 0.2], [2.6, 1.0], [1.9, 1.1]],
      [[3.0, 0.2], [4.0, 0.2], [4.0, 1.2], [3.3, 1.4], [2.85, 0.9]],
      [[0.2, 1.5], [1.2, 1.7], [1.4, 2.4], [0.2, 2.4]],
      [[1.4, 1.6], [2.0, 1.3], [2.7, 1.3], [3.0, 1.9], [2.6, 2.4], [1.6, 2.4]],
      [[3.15, 1.6], [4.0, 1.45], [4.0, 2.4], [2.85, 2.4], [3.15, 1.95]],
    ];
    polys.forEach((p) => ic.line(p.map(([x, y]) => [x, y, z] as V3), { closed: true }));
  },

  segments(ic) {
    const xs = [0, 1, 2, 3];
    const zb = 1.0;
    const zs = [0, 0.55, 0, 0.55].map((v) => v + zb);
    const D = 1.4;
    for (let i = 0; i < 3; i++)
      ic.face([[xs[i], 0, zs[i]], [xs[i + 1], 0, zs[i + 1]], [xs[i + 1], D, zs[i + 1]], [xs[i], D, zs[i]]]);
    const H: V3 = [1.5, 0.7, 3.2];
    const corners: V3[] = [[0, 0, zs[0]], [3, 0, zs[3]], [0, D, zs[0]], [3, D, zs[3]]];
    corners.forEach((c) => ic.line([H, c], { thin: true }));
    const r = 0.16;
    const hook: P2[] = [[-r, -0.55], [-r, -r]];
    for (let i = 0; i <= 12; i++) {
      const p = Math.PI - (Math.PI * i) / 12;
      hook.push([r * Math.cos(p), -r + r * Math.sin(p)]);
    }
    hook.push([r, -r - 0.12]);
    ic.scr(H, hook);
    ic.scr(H, [[-r, -0.55], [-r, -1.2]]);
    ic.scr(H, [[-r - 0.14, -0.55], [-r + 0.14, -0.55], [-r + 0.14, -0.78], [-r - 0.14, -0.78]], { closed: true, fill: true });
  },

  cnc(ic) {
    // workpiece with a milled slot
    ic.box(-1.4, -1.0, -0.5, 1.3, 1.0, -0.2);
    const zt = -0.2;
    const w = 0.3;
    ic.line([[-1.4, -w, zt], [0, -w, zt]]);
    ic.line([[-1.4, w, zt], [0, w, zt]]);
    ic.line(
      Array.from({ length: 13 }, (_, i) => {
        const p = rad(-90 + (180 * i) / 12);
        return [w * Math.cos(p), w * Math.sin(p), zt] as V3;
      }),
    );
    // the bit
    const r = 0.3;
    const rx = r * Math.SQRT2 * C;
    const ry = r * Math.SQRT2 * S;
    const zTop = 2.8;
    const zF = 0.12;
    const base: V3 = [0, 0, zt + 0.02];
    const ell = (z: number, t0: number, t1: number): P2[] =>
      Array.from({ length: 25 }, (_, i) => {
        const t = t0 + ((t1 - t0) * i) / 24;
        return [rx * Math.cos(t), -z + ry * Math.sin(t)] as P2;
      });
    const body: P2[] = [[-rx, -zTop], [-rx, -zF], [0, 0], [rx, -zF], [rx, -zTop], ...ell(zTop, 0, -Math.PI)];
    ic.scr(base, body, { closed: true, fill: true });
    ic.scr(base, ell(zTop, 0, 2 * Math.PI), { closed: true });
    ic.scr(base, ell(1.5, 0, Math.PI));
    // two helical flutes, front half only
    for (const t0 of [0, Math.PI]) {
      let run: P2[] = [];
      for (let i = 0; i <= 60; i++) {
        const z = zF + ((1.5 - zF) * i) / 60;
        const th = t0 + 4.2 * z;
        const vis = Math.cos(th) + Math.sin(th) > 0;
        const p: P2 = [(Math.cos(th) - Math.sin(th)) * r * C, (Math.cos(th) + Math.sin(th)) * r * S - z];
        if (vis) run.push(p);
        else if (run.length) {
          if (run.length > 1) ic.scr(base, run, { thin: true });
          run = [];
        }
      }
      if (run.length > 1) ic.scr(base, run, { thin: true });
    }
  },

  truck(ic) {
    ic.box(0, 0, 0.3, 2.9, 1.2, 0.5);
    ic.box(0.05, 0.05, 0.5, 2.85, 1.15, 0.72);
    ic.box(3.0, 0, 0.3, 3.9, 1.2, 1.35);
    ic.line([[3.9, 0.15, 0.85], [3.9, 1.05, 0.85], [3.9, 1.05, 1.22], [3.9, 0.15, 1.22]], { closed: true, thin: true });
    ic.line([[3.15, 1.2, 0.85], [3.75, 1.2, 0.85], [3.75, 1.2, 1.22], [3.15, 1.2, 1.22]], { closed: true, thin: true });
    for (const cx of [0.55, 2.3, 3.45]) {
      const ring = (rr: number): V3[] =>
        Array.from({ length: 25 }, (_, i) => {
          const t = rad((360 * i) / 24);
          return [cx + rr * Math.cos(t), 1.22, 0.3 + rr * Math.sin(t)];
        });
      ic.face(ring(0.28));
      ic.line(ring(0.1), { thin: true });
    }
  },

  price(ic) {
    ic.box(0, 0, 0, 2.6, 1.7, 0.3);
    coins(ic, 3.5, 0.5, 0);
  },

  adhesive(ic) {
    drop(ic, [0, 0, 0], 1.7, 0.5);
    coins(ic, 1.0, -0.6, 0);
  },

  time(ic) {
    const zc = 1.0;
    const R = 0.9;
    const ring = (x: number, rr: number): V3[] =>
      Array.from({ length: 37 }, (_, i) => {
        const t = rad((360 * i) / 36);
        return [x, rr * Math.cos(t), zc + rr * Math.sin(t)];
      });
    ic.face(ring(-0.18, R));
    ic.face(ring(0, R));
    for (let k = 0; k < 12; k++) {
      const t = rad(30 * k);
      const a = k % 3 === 0 ? 0.74 : 0.82;
      ic.line([[0, a * R * Math.cos(t), zc + a * R * Math.sin(t)], [0, 0.9 * R * Math.cos(t), zc + 0.9 * R * Math.sin(t)]], { thin: k % 3 !== 0 });
    }
    ic.line([[0, 0, zc + 0.58 * R], [0, 0, zc], [0, -0.42 * R, zc - 0.2 * R]]);
    ic.dot([0, 0, zc], 2.4);
    coins(ic, 1.0, -0.9, 0);
  },

  carbon(ic) {
    ic.box(0, 0, 0, 2.2, 1.4, 0.3);
    ic.arrow([[1.1, 0.7, 1.7], [1.1, 0.7, 0.5]]);
    drop(ic, [3.0, 0.4, 0], 1.6, 0.46);
    ic.arrow([[3.75, -0.1, 0.1], [3.75, -0.1, 1.5]]);
  },
};

// ---------------------------------------------------------------- render

export function renderIcon(
  name: string,
  cx: number,
  cy: number,
  w: number,
  h: number,
  fill: string,
): string {
  const ic = new Ico();
  icons[name](ic);
  const all: P2[] = [];
  for (const it of ic.items) {
    if (it.k === "dot") all.push(it.c);
    else all.push(...it.pts);
  }
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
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
      out.push(
        `<path d="${d}" fill="${it.fill ? fill : "none"}" stroke="#e0a458" stroke-width="${it.thin ? 1.1 : 1.8}"${it.dash ? ' stroke-dasharray="3 3"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`,
      );
    } else {
      const d = "M" + it.pts.map(T).join("L");
      const n = it.pts.length;
      const [ex, ey] = T(it.pts[n - 1]).split(",").map(Number);
      const [px, py] = T(it.pts[n - 2]).split(",").map(Number);
      const a = Math.atan2(ey - py, ex - px);
      const hl = 7;
      const h1 = `${(ex - hl * Math.cos(a - 0.5)).toFixed(1)},${(ey - hl * Math.sin(a - 0.5)).toFixed(1)}`;
      const h2 = `${(ex - hl * Math.cos(a + 0.5)).toFixed(1)},${(ey - hl * Math.sin(a + 0.5)).toFixed(1)}`;
      out.push(
        `<path d="${d}M${h1}L${ex},${ey}L${h2}" fill="none" stroke="#e0a458" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`,
      );
    }
  }
  return out.join("");
}
