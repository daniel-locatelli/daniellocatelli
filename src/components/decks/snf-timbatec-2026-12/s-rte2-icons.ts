// s-rte2: limitations of fitting and their remedies, as small 3D drawings in
// the style of s-cns2-icons.ts (isometric, amber strokes, opaque faces
// painted back to front). One convention in all six: the base surface is a
// dashed boundary plus a few dashed sections, drawn dim and behind; the
// plates sit on it.
//   barrel-before: large hexagons in the tangent planes of a barrel: their
//     tips stand off the surface.
//   barrel-after: narrow across the curved direction, long along the straight
//     one, so they stay close.
//   crease-before: one hexagonal lattice laid over a shell with a ridge
//     crease; the crease cuts cells into slivers (filled).
//   crease-after: split at the crease, each side tessellated on its own, so
//     the plates end on the crease in half hexagons.
//   saddle-before / saddle-after: tangent plane intersection on a saddle,
//     lattice off the principal directions (irregular bow-ties), then aligned
//     (regular bow-ties).

type V3 = [number, number, number];
type P2 = [number, number];
const C = Math.cos(Math.PI / 6);
const iso = ([x, y, z]: V3): P2 => [(x - y) * C, (x + y) * 0.5 - z];
const depth = (p: V3[]) => p.reduce((m, [x, y, z]) => m + x + y + 1.2 * z, 0) / p.length;
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];

type Face = { pts: V3[]; hot?: boolean };
type Line = { pts: V3[]; dash?: boolean; white?: boolean };

const BG = [0x15, 0x12, 0x0e], AMBER = [0xe0, 0xa4, 0x58];
const mix = (a: number) => `rgb(${BG.map((b, k) => Math.round(b + a * (AMBER[k] - b))).join(",")})`;

function svg(faces: Face[], lines: Line[], cx: number, cy: number, w: number, h: number, under = false): string {
  const sorted = faces.slice().sort((a, b) => depth(a.pts) - depth(b.pts));
  const all = [...faces.flatMap((f) => f.pts), ...lines.flatMap((l) => l.pts)].map(iso);
  const x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
  const y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  const s = Math.min(w / (x1 - x0), h / (y1 - y0));
  const T = (p: V3) => { const [x, y] = iso(p); return `${(cx + (x - (x0 + x1) / 2) * s).toFixed(1)},${(cy + (y - (y0 + y1) / 2) * s).toFixed(1)}`; };
  const out: string[] = [];
  const ln = (l: Line) =>
    `<path d="M${l.pts.map(T).join("L")}" fill="none" stroke="${l.white ? (under ? "#a49e92" : "#f2efe9") : "#e0a458"}" stroke-width="${under ? 1 : 1.4}"${l.dash ? ' stroke-dasharray="4 4"' : ""} stroke-linecap="round"/>`;
  if (under) out.push(...lines.map(ln));
  for (const f of sorted)
    out.push(`<path d="M${f.pts.map(T).join("L")}Z" fill="${f.hot ? "#e0a458" : mix(0.16)}" stroke="#e0a458" stroke-width="1.2" stroke-linejoin="round"/>`);
  if (!under) out.push(...lines.map(ln));
  return out.join("");
}

// Base surface z = h(x, y) over [x0, x1] x [y0, y1]: boundary plus n
// sections at constant y, dashed, plus any extra curves (a crease).
function base(h: (x: number, y: number) => number, x0: number, x1: number, y0: number, y1: number, n = 3): Line[] {
  const N = 32;
  const xs = (y: number): V3[] => Array.from({ length: N + 1 }, (_, i) => { const x = x0 + ((x1 - x0) * i) / N; return [x, y, h(x, y)]; });
  const ys = (x: number): V3[] => Array.from({ length: N + 1 }, (_, i) => { const y = y0 + ((y1 - y0) * i) / N; return [x, y, h(x, y)]; });
  const out: Line[] = [xs(y0), xs(y1), ys(x0), ys(x1)].map((pts) => ({ pts, dash: true, white: true }));
  for (let k = 1; k <= n; k++) out.push({ pts: xs(y0 + ((y1 - y0) * k) / (n + 1)), dash: true, white: true });
  return out;
}

// Clip a planar 3D polygon to the plan box [x0, x1] x [y0, y1]: plates are
// cut at the base outline, as at a shell edge. Cutting by vertical planes
// keeps them planar.
function clipBox(q: V3[], x0: number, x1: number, y0: number, y1: number): V3[] {
  const cut = (poly: V3[], ax: 0 | 1, v: number, keepBelow: boolean): V3[] => {
    const out: V3[] = [];
    const ins = (p: V3) => (keepBelow ? p[ax] <= v : p[ax] >= v);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (ins(a)) out.push(a);
      if (ins(a) !== ins(b)) { const t = (v - a[ax]) / (b[ax] - a[ax]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
    }
    return out;
  };
  return cut(cut(cut(cut(q, 0, x0, false), 0, x1, true), 1, y0, false), 1, y1, true);
}
// Plates are cut a little inside the base outline (m of the box size), so
// the dashed outline stays visible around them.
const keep = (faces: Face[], x0: number, x1: number, y0: number, y1: number, m = 0.06): Face[] => {
  const dx = (x1 - x0) * m, dy = (y1 - y0) * m;
  return faces.map((f) => ({ ...f, pts: clipBox(f.pts, x0 + dx, x1 - dx, y0 + dy, y1 - dy) })).filter((f) => f.pts.length >= 3);
};

// Barrel: radius R, axis along y. A hexagonal lattice laid out on the
// unrolled surface (arc length s across, y along); each plate sits in the
// tangent plane at its centre, so shared edges split apart where the plate is
// wide across the curvature. aligned: plates narrow across the curved
// direction, long along the straight one.
function barrel(aligned: boolean) {
  const R = 2.2, faces: Face[] = [], lines: Line[] = [];
  const r = aligned ? 0.62 : 1.0, sx = aligned ? 0.5 : 1;
  const w = Math.sqrt(3) * r * sx, S = 2.6, Y = 5;
  for (let j = -1; j * 1.5 * r <= Y + 1.8; j++)
    for (let i = -9; i <= 9; i++) {
      const s0 = i * w + (j % 2 ? w / 2 : 0), y0 = j * 1.5 * r;
      if (Math.abs(s0) > S) continue;
      const t = s0 / R;
      const c: V3 = [R * Math.sin(t), y0, R * Math.cos(t)];
      const tu: V3 = [Math.cos(t), 0, -Math.sin(t)];
      faces.push({
        pts: Array.from({ length: 6 }, (_, k) => {
          const a = (Math.PI / 3) * k + Math.PI / 6;
          return add(c, add(mul(tu, r * sx * Math.cos(a)), [0, r * Math.sin(a), 0]));
        }),
      });
    }
  const X = R * Math.sin(1.15);
  lines.push(...base((x) => Math.sqrt(R * R - x * x), -X, X, -1, Y + 1));
  return { faces: keep(faces, -X, X, -1, Y + 1), lines, under: true };
}

// Shell with a ridge crease along y at x = 0:
// z = H - K|x| - a x^2 - b (y - Y/2)^2. Each plate is its plan polygon
// lifted onto the tangent plane of its own side at the polygon's centre.
function crease(split: boolean) {
  const r = 0.8, X = 3.4, Y = 5, H = 2, K = 0.35, A = 0.05, B = 0.04;
  const faces: Face[] = [];
  const h = (x: number, y: number) => H - K * Math.abs(x) - A * x * x - B * (y - Y / 2) ** 2;
  const lift = (q: P2[], pos: boolean): V3[] => {
    const cx = q.reduce((m, p) => m + p[0], 0) / q.length, cy = q.reduce((m, p) => m + p[1], 0) / q.length;
    const hx = (pos ? -K : K) - 2 * A * cx, hy = -2 * B * (cy - Y / 2);
    const z0 = H - K * Math.abs(cx) - A * cx * cx - B * (cy - Y / 2) ** 2;
    return q.map(([x, y]) => [x, y, z0 + hx * (x - cx) + hy * (y - cy)] as V3);
  };
  const w = Math.sqrt(3) * r;
  const full = (3 * Math.sqrt(3) / 2) * r * r;
  const area = (q: P2[]) => Math.abs(q.reduce((m, [x, y], i) => { const [u, v] = q[(i + 1) % q.length]; return m + x * v - u * y; }, 0)) / 2;
  const clip = (poly: P2[], pos: boolean): P2[] => {
    const out: P2[] = [];
    const ins = (p: P2) => (pos ? p[0] >= 0 : p[0] <= 0);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (ins(a)) out.push(a);
      if (ins(a) !== ins(b)) { const t = a[0] / (a[0] - b[0]); out.push([0, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  };
  const hexes: { pts: P2[]; side?: boolean }[] = [];
  if (!split) {
    // One pointy-top lattice over the whole shell, offset from the crease:
    // the crease cuts cells into slivers.
    const off = 0.3 * w;
    for (let j = -2; j <= 7; j++)
      for (let i = -4; i <= 4; i++) {
        const cx = i * w + (j & 1 ? w / 2 : 0) + off, cy = j * 1.5 * r;
        hexes.push({ pts: Array.from({ length: 6 }, (_, k) => { const a = (Math.PI / 3) * k + Math.PI / 6; return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as P2; }) });
      }
  } else {
    // Split at the crease, each side tessellated on its own: a flat-top
    // lattice whose first column is centred on the crease, so every boundary
    // plate is a half hexagon with its long edge on the crease.
    const hgt = Math.sqrt(3) * r;
    for (const side of [1, -1])
      for (let c = 0; c <= 4; c++)
        for (let j = -2; j <= 5; j++) {
          const cx = side * c * 1.5 * r, cy = j * hgt + (c % 2 ? hgt / 2 : 0);
          hexes.push({ side: side > 0, pts: Array.from({ length: 6 }, (_, k) => { const a = (Math.PI / 3) * k; return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as P2; }) });
        }
  }
  for (const hex of hexes)
    for (const pos of [true, false]) {
      if (hex.side !== undefined && pos !== hex.side) continue;
      const c = clip(hex.pts, pos);
      if (c.length < 3 || area(c) < 0.01) continue;
      faces.push({ pts: lift(c, pos), hot: !split && area(c) < full * 0.25 });
    }
  faces.splice(0, faces.length, ...keep(faces, -X, X, -1, Y + 1));
  const lines = base(h, -X, X, -1, Y + 1);
  lines.push({ pts: Array.from({ length: 33 }, (_, i) => { const y = -1 + ((Y + 2) * i) / 32; return [0, y, h(0, y)] as V3; }), dash: true, white: true });
  return { faces, lines, under: true };
}

// Saddle z = k (x^2 - y^2) / 2, principal directions along x and y. Each
// plate is the tangent plane of a lattice point cut by the tangent planes of
// its six neighbours (tangent plane intersection). A lattice rotated by phi
// from the principal directions: phi = 0 gives regular bow-ties, phi > 0
// irregular ones.
function saddle(phi: number) {
  const k = 0.6, d = 0.55, faces: Face[] = [], lines: Line[] = [];
  const f = (x: number, y: number) => (k * (x * x - y * y)) / 2;
  const plane = (x: number, y: number) => { const n: V3 = [-k * x, k * y, 1]; return { n, c: n[0] * x + n[1] * y + n[2] * f(x, y) }; };
  const solve = (P: { n: V3; c: number }[]): V3 => {
    const [a, b, c] = P.map((q) => q.n), r = P.map((q) => q.c);
    const det = (m: V3[]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det([a, b, c]);
    const col = (i: number) => det([a, b, c].map((row, j) => row.map((v, q) => (q === i ? r[j] : v)) as V3));
    return [col(0) / D, col(1) / D, col(2) / D];
  };
  const ca = Math.cos(ROT), sa = Math.sin(ROT);
  const W = ([x, y, z]: V3): V3 => [x * ca - y * sa, x * sa + y * ca, z];
  const cs = Math.cos(phi), sn = Math.sin(phi);
  const rot = (u: number, v: number): [number, number] => [u * cs - v * sn, u * sn + v * cs];
  const dirs = Array.from({ length: 6 }, (_, i) => [Math.cos((Math.PI / 3) * i), Math.sin((Math.PI / 3) * i)]);
  const Lb = 1.5; // half side of the base square
  for (let j = -8; j <= 8; j++)
    for (let i = -8; i <= 8; i++) {
      const u = d * (i + (j & 1 ? 0.5 : 0)), v = d * j * Math.sqrt(3) / 2;
      const [x, y] = rot(u, v);
      const P0 = plane(x, y);
      const nb = dirs.map(([a, b]) => { const [p, q] = rot(u + d * a, v + d * b); return plane(p, q); });
      const pts = nb.map((_, m) => solve([P0, nb[m], nb[(m + 1) % 6]]));
      const wp = pts.map(W);
      if (wp.some(([X, Y]) => Math.abs(X) <= Lb && Math.abs(Y) <= Lb)) faces.push({ pts: wp });
    }
  // The plates are turned ROT about z over a square base, so the saddle
  // reads in isometric view.
  lines.push(...base((X, Y) => f(X * ca + Y * sa, -X * sa + Y * ca), -Lb, Lb, -Lb, Lb));
  return { faces: keep(faces, -Lb, Lb, -Lb, Lb), lines, under: true };
}

const ROT = (15 * Math.PI) / 180;
const PHI = (7 * Math.PI) / 180; // lattice 7 deg off the principal directions

export function rte2Icon(name: string, cx: number, cy: number, w: number, h: number): string {
  const g =
    name === "barrel-before" ? barrel(false)
    : name === "barrel-after" ? barrel(true)
    : name === "crease-before" ? crease(false)
    : name === "crease-after" ? crease(true)
    : name === "saddle-before" ? saddle(PHI)
    : saddle(0);
  return svg(g.faces, g.lines, cx, cy, w, h, g.under);
}
