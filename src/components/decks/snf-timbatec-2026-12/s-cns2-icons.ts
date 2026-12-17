// s-cns2: line icons for the catalogue of constructed surfaces, in the style
// of s-fdx1-icons.ts (isometric: x right-down, y left-down, z up; amber
// strokes 1.3 / 0.8; faces filled with the box colour so nearer faces hide
// farther ones). Each icon draws the tessellation its surface brings.

type V3 = [number, number, number];
type P2 = [number, number];

const C = Math.cos(Math.PI / 6);
const iso = ([x, y, z]: V3): P2 => [(x - y) * C, (x + y) * 0.5 - z];
const depth = (p: V3[]) => p.reduce((m, [x, y, z]) => m + x + y + 1.2 * z, 0) / p.length;

type Item = { pts: P2[]; closed: boolean; fill: boolean; thin?: boolean; dash?: boolean; d: number; arrow?: boolean; dot?: boolean };

class Ico {
  items: Item[] = [];
  over: Item[] = [];
  /** Face, filled and outlined thin; painted back to front. */
  face(p: V3[]) {
    this.items.push({ pts: p.map(iso), closed: true, fill: true, thin: true, d: depth(p) });
  }
  /** Line drawn over all faces. */
  line(p: V3[], o: { closed?: boolean; thin?: boolean; dash?: boolean; arrow?: boolean } = {}) {
    this.over.push({ pts: p.map(iso), closed: !!o.closed, fill: false, thin: o.thin, dash: o.dash, arrow: o.arrow, d: 0 });
  }
  dot(p: V3) {
    this.over.push({ pts: [iso(p)], closed: false, fill: false, dot: true, d: 0 });
  }
}

const rad = (d: number) => (d * Math.PI) / 180;

const icons: Record<string, (ic: Ico) => void> = {
  // Translational: a parabola-like profile swept along a second curve.
  translational(ic) {
    const n = 6, m = 5;
    const P = (i: number): V3 => { const u = i / n; return [2.6 * u, 0, 0.75 * 4 * u * (1 - u)]; };
    const Q = (j: number): V3 => { const v = j / m; return [0, 2.6 * v, 0.35 * 4 * v * (1 - v)]; };
    const V = (i: number, j: number): V3 => { const a = P(i), b = Q(j); return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) ic.face([V(i, j), V(i + 1, j), V(i + 1, j + 1), V(i, j + 1)]);
    ic.line(Array.from({ length: n + 1 }, (_, i) => V(i, 0)));
    ic.line(Array.from({ length: m + 1 }, (_, j) => V(0, j)));
  },
  // Revolution: a meridian polyline rotated about the vertical axis.
  revolution(ic) {
    const mer: P2[] = [[1.6, 0], [1.5, 0.45], [1.25, 0.85], [0.9, 1.15], [0.45, 1.32]];
    const k = 12;
    const pt = ([r, z]: P2, a: number): V3 => [r * Math.cos(a), r * Math.sin(a), z];
    for (let s = 0; s < k; s++) {
      const a0 = (2 * Math.PI * s) / k, a1 = (2 * Math.PI * (s + 1)) / k;
      for (let i = 0; i < mer.length - 1; i++) ic.face([pt(mer[i], a0), pt(mer[i], a1), pt(mer[i + 1], a1), pt(mer[i + 1], a0)]);
      ic.face([pt(mer[mer.length - 1], a0), pt(mer[mer.length - 1], a1), [0, 0, 1.38]]);
    }
  },
  // Developable: a cone strip; neighbouring rulings meet at the apex, so the
  // quad between them is planar.
  developable(ic) {
    const apex: V3 = [0, 0, 3.4];
    const k = 9;
    const at = (a: number, t: number): V3 => {
      const b: V3 = [2.2 * Math.cos(a), 2.2 * Math.sin(a), 0];
      return [apex[0] + t * (b[0] - apex[0]), apex[1] + t * (b[1] - apex[1]), apex[2] + t * (b[2] - apex[2])];
    };
    const a0 = rad(-20), a1 = rad(160);
    for (let s = 0; s < k; s++) {
      const u = a0 + ((a1 - a0) * s) / k, w = a0 + ((a1 - a0) * (s + 1)) / k;
      ic.face([at(u, 0.45), at(w, 0.45), at(w, 1), at(u, 1)]);
    }
    for (let s = 0; s <= k; s++) {
      const u = a0 + ((a1 - a0) * s) / k;
      ic.line([at(u, 0.45), at(u, 0.3)], { thin: true, dash: true });
    }
  },
  // Hyperbolic paraboloid: the two families of straight rulings; one skew
  // quad of the grid split into two planar triangles.
  hypar(ic) {
    const L = 2.4, N = 5;
    const z = (x: number, y: number) => 1.6 * ((x / L) * (1 - y / L) + (1 - x / L) * (y / L));
    // Turned in plan, so the saddle reads in the isometric view.
    const ca = Math.cos(rad(18)), sa = Math.sin(rad(18));
    const p = (x: number, y: number): V3 => {
      const u = x - L / 2, v = y - L / 2;
      return [u * ca - v * sa, u * sa + v * ca, z(x, y)];
    };
    ic.face([p(0, 0), p(L, 0), p(L, L), p(0, L)].flatMap((q, i, a) => {
      // fill along the straight boundary
      const r = a[(i + 1) % 4];
      return [q, [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2, (q[2] + r[2]) / 2] as V3];
    }));
    for (let i = 1; i < N; i++) {
      const t = (i / N) * L;
      ic.line([p(t, 0), p(t, L)], { thin: true });
      ic.line([p(0, t), p(L, t)], { thin: true });
    }
    const a = (2 / N) * L, b = (3 / N) * L;
    ic.line([p(a, a), p(b, a), p(b, b), p(a, b)], { closed: true });
    ic.line([p(a, a), p(b, b)], { dash: true });
    ic.line([p(0, 0), p(L, 0), p(L, L), p(0, L)], { closed: true });
  },
  // Geodesic dome: icosahedron, frequency 3, projected on the sphere; the
  // upper half.
  geodesic(ic) {
    const t = (1 + Math.sqrt(5)) / 2;
    const raw: V3[] = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t],
      [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ];
    const F = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];
    // Rotate so a vertex points up (z), then project subdivided points.
    const up = raw[5];
    const nu = Math.hypot(...up);
    const ez: V3 = [up[0] / nu, up[1] / nu, up[2] / nu];
    const ex0: V3 = [1, 0, 0];
    const dd = ex0[0] * ez[0];
    const exr: V3 = [ex0[0] - dd * ez[0], -dd * ez[1], -dd * ez[2]];
    const ne = Math.hypot(...exr);
    const ex: V3 = [exr[0] / ne, exr[1] / ne, exr[2] / ne];
    const ey: V3 = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]];
    const R = 1.6;
    const sph = (p: V3): V3 => {
      const n = Math.hypot(...p);
      const q: V3 = [p[0] / n, p[1] / n, p[2] / n];
      return [R * (q[0] * ex[0] + q[1] * ex[1] + q[2] * ex[2]), R * (q[0] * ey[0] + q[1] * ey[1] + q[2] * ey[2]), R * (q[0] * ez[0] + q[1] * ez[1] + q[2] * ez[2])];
    };
    const f = 3;
    for (const [ia, ib, icc] of F) {
      const A = raw[ia], B = raw[ib], Cc = raw[icc];
      const P = (i: number, j: number): V3 => {
        const k = f - i - j;
        return sph([(A[0] * k + B[0] * i + Cc[0] * j) / f, (A[1] * k + B[1] * i + Cc[1] * j) / f, (A[2] * k + B[2] * i + Cc[2] * j) / f]);
      };
      for (let i = 0; i < f; i++)
        for (let j = 0; j < f - i; j++) {
          const tris: V3[][] = [[P(i, j), P(i + 1, j), P(i, j + 1)]];
          if (i + j < f - 1) tris.push([P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)]);
          for (const tr of tris) if (tr.every((q) => q[2] > -0.05)) ic.face(tr);
        }
    }
  },
};


// The generating inputs of each family, drawn as in a modeller (warm white).
const sample = (n: number, f: (t: number) => V3): V3[] => Array.from({ length: n + 1 }, (_, i) => f(i / n));
const inputs: Record<string, (ic: Ico) => void> = {
  // Two curves: a profile and the path it is translated along.
  translational(ic) {
    ic.line(sample(16, (u) => [2.6 * u, 0, 0.75 * 4 * u * (1 - u)]));
    ic.line(sample(16, (v) => [0, 2.6 * v, 0.35 * 4 * v * (1 - v)]), { arrow: true, dash: true });
    ic.dot([0, 0, 0]);
  },
  // An axis and a profile curve rotated about it.
  revolution(ic) {
    ic.line([[0, 0, -0.1], [0, 0, 1.7]], { dash: true });
    ic.line([[1.6, 0, 0], [1.5, 0, 0.45], [1.25, 0, 0.85], [0.9, 0, 1.15], [0.45, 0, 1.32], [0, 0, 1.38]]);
    ic.line(sample(12, (t) => { const a = -0.3 + 1.6 * t; return [0.5 * Math.cos(a), 0.5 * Math.sin(a), 1.62]; }), { arrow: true, thin: true });
  },
  // A cone: an apex and a base curve; every ruling runs through the apex,
  // so the tangent plane stays the same along each ruling.
  developable(ic) {
    const apex: V3 = [0, 0, 3.4];
    const base = (a: number): V3 => [2.2 * Math.cos(a), 2.2 * Math.sin(a), 0];
    const a0 = (-20 * Math.PI) / 180, a1 = (160 * Math.PI) / 180;
    ic.line(sample(24, (t) => base(a0 + (a1 - a0) * t)));
    for (const t of [0, 0.5, 1]) ic.line([apex, base(a0 + (a1 - a0) * t)], { thin: true, dash: true });
    ic.dot(apex);
  },
  // Four corner points; two opposite edges are skew lines.
  hypar(ic) {
    const L = 2.4, ca = Math.cos((18 * Math.PI) / 180), sa = Math.sin((18 * Math.PI) / 180);
    const z = (x: number, y: number) => 1.6 * ((x / L) * (1 - y / L) + (1 - x / L) * (y / L));
    const p = (x: number, y: number): V3 => { const u = x - L / 2, v = y - L / 2; return [u * ca - v * sa, u * sa + v * ca, z(x, y)]; };
    const c = [p(0, 0), p(L, 0), p(L, L), p(0, L)];
    ic.line([c[0], c[1]]);
    ic.line([c[3], c[2]]);
    ic.line([c[0], c[3]], { thin: true, dash: true });
    ic.line([c[1], c[2]], { thin: true, dash: true });
    for (const q of c) ic.dot(q);
  },
  // An icosahedron, its faces to be subdivided and projected to the sphere.
  geodesic(ic) {
    const t = (1 + Math.sqrt(5)) / 2;
    const raw: V3[] = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t],
      [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ];
    const k = 0.6;
    for (let i = 0; i < 12; i++)
      for (let j = i + 1; j < 12; j++) {
        const d = Math.hypot(raw[i][0] - raw[j][0], raw[i][1] - raw[j][1], raw[i][2] - raw[j][2]);
        if (Math.abs(d - 2) < 1e-6) ic.line([raw[i].map((x) => x * k) as V3, raw[j].map((x) => x * k) as V3], { thin: true });
      }
  },
};

/** SVG markup for the inputs of one family, in warm white. */
export function cnsInput(name: string, cx: number, cy: number, w: number, h: number): string {
  const ic = new Ico();
  inputs[name](ic);
  return draw(ic.over, cx, cy, w, h, "none", "#f2efe9");
}

/** SVG markup for one icon, fitted into the w x h box centred on (cx, cy). */
export function cnsIcon(name: string, cx: number, cy: number, w: number, h: number, fill: string): string {
  const ic = new Ico();
  icons[name](ic);
  return draw([...ic.items.sort((a, b) => a.d - b.d), ...ic.over], cx, cy, w, h, fill, "#e0a458");
}

function draw(items: Item[], cx: number, cy: number, w: number, h: number, fill: string, color: string): string {
  const all = items.flatMap((it) => it.pts);
  const x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
  const y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  const s = Math.min(w / (x1 - x0), h / (y1 - y0));
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const X = ([x, y]: P2): P2 => [cx + (x - mx) * s, cy + (y - my) * s];
  const T = (p: P2) => { const [a, b] = X(p); return `${a.toFixed(1)},${b.toFixed(1)}`; };
  return items
    .map((it) => {
      if (it.dot) { const [a, b] = X(it.pts[0]); return `<circle cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="3" fill="${color}"/>`; }
      let d = "M" + it.pts.map(T).join("L") + (it.closed ? "Z" : "");
      if (it.arrow) {
        const [ex, ey] = X(it.pts[it.pts.length - 1]), [px, py] = X(it.pts[it.pts.length - 2]);
        const a = Math.atan2(ey - py, ex - px), hl = 7;
        d += `M${(ex - hl * Math.cos(a - 0.5)).toFixed(1)},${(ey - hl * Math.sin(a - 0.5)).toFixed(1)}L${ex.toFixed(1)},${ey.toFixed(1)}L${(ex - hl * Math.cos(a + 0.5)).toFixed(1)},${(ey - hl * Math.sin(a + 0.5)).toFixed(1)}`;
      }
      return `<path d="${d}" fill="${it.fill ? fill : "none"}" stroke="${color}" stroke-width="${it.thin ? 0.9 : 1.5}"${it.dash ? ' stroke-dasharray="3 3" stroke-opacity="0.7"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
    })
    .join("");
}
