// s-mor1: a simplified growing shell, our own. It starts as one triangle
// with a vertex on each of its three supports.
// - Growth: every edge's rest length grows a little each step.
// - Springs: edges are damped springs integrated with velocities; each pulls
//   toward a length a little shorter than its rest (tension), which keeps
//   the surface taut. A bending term smooths it and a light upward load
//   lifts the extra area into a shell.
// - Remeshing (isotropic, after Botsch and Kobbelt) keeps the triangles near
//   equilateral at one target edge length L: edges over 4/3 L split, edges
//   under 4/5 L collapse, edges flip toward valence six, and each vertex
//   slides within the surface toward the area-weighted centre of its ring.
//   L falls smoothly from the seed's edge, so vertices are added steadily.
// Deterministic, and capped at MAX_STEPS steps.

export type V3 = [number, number, number];
type Tri = [number, number, number];

const ek = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a);
const ea = (k: number) => Math.floor(k / 65536);
const eb = (k: number) => k % 65536;

export interface GrowthOptions {
  size?: number;
  growSteps?: number;
  maxGrowth?: number;
  lEnd?: number;
  perStep?: number;
  stiff?: number;
  edgeDamp?: number;
  damp?: number;
  bend?: number;
  lloyd?: number;
  pressure?: number;
  up?: number;
  tension?: number;
  rimFair?: number;
  rimTension?: number;
  rimFairZ?: number;
}

export class GrowingShell {
  static MAX_STEPS = 1000;

  p: V3[] = [];
  v: V3[] = [];
  pinned: boolean[] = [];
  dead: boolean[] = [];
  tris: Tri[] = [];
  rest = new Map<number, number>();
  anchors: number[] = [];
  steps = 0;
  settle = 0;
  o: Required<GrowthOptions>;
  private topo: { edges: [number, number, number][]; rim: boolean[]; ring: number[][] } | null = null;

  constructor(opts: GrowthOptions = {}) {
    this.o = {
      size: 3,
      growSteps: 480,
      maxGrowth: 1.8,
      lEnd: 0.6,
      perStep: 2,
      stiff: 0.05,
      edgeDamp: 0.05,
      damp: 0.12,
      bend: 0.05,
      lloyd: 0.1,
      pressure: 0.003,
      up: 0.5,
      tension: 0.1,
      rimFair: 0.08,
      rimTension: 0.1,
      rimFairZ: 1,
      ...opts,
    };
    const s = this.o.size;
    // Seed: one triangle, one vertex on each support
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3 + Math.PI / 2;
      this.p.push([s * Math.cos(a), s * Math.sin(a), 0]);
    }
    this.tris.push([0, 1, 2]);
    this.v = this.p.map(() => [0, 0, 0]);
    this.pinned = this.p.map(() => true);
    this.dead = this.p.map(() => false);
    this.anchors.push(0, 1, 2);
    for (const t of this.tris)
      for (let k = 0; k < 3; k++) {
        const key = ek(t[k], t[(k + 1) % 3]);
        if (!this.rest.has(key)) this.rest.set(key, this.len(t[k], t[(k + 1) % 3]));
      }
  }

  get growing() {
    return this.steps < this.o.growSteps;
  }

  get settled() {
    return (!this.growing && this.settle >= 200) || this.steps >= GrowingShell.MAX_STEPS;
  }

  /** Live vertices (collapses leave unused slots behind). */
  get vertexCount() {
    return this.dead.filter((d) => !d).length;
  }

  /** Tension, eased in over the first steps so the seed does not jolt. */
  get tensionNow() {
    return this.o.tension * Math.min(1, this.steps / 120);
  }

  /** Target edge length: the seed holds, then L falls smoothly to lEnd. */
  get target() {
    const { lEnd, growSteps } = this.o;
    const size = 0.72 * this.o.size * Math.sqrt(3); // just below the seed's side, so it splits at once
    const hold = 20;
    const t = Math.min(1, Math.max(0, this.steps - hold) / (0.85 * growSteps - hold));
    const s = t * t * (3 - 2 * t);
    return size * Math.pow(lEnd / size, s);
  }

  /** Rest length that puts an edge of length l at equilibrium under tension. */
  private calm(l: number) {
    return l / (1 - this.tensionNow);
  }

  private len(a: number, b: number) {
    const [x, y, z] = this.p[a];
    const [X, Y, Z] = this.p[b];
    return Math.hypot(x - X, y - Y, z - Z);
  }

  private cross(a: number, b: number, c: number) {
    const [A, B, C] = [this.p[a], this.p[b], this.p[c]];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  }

  area(t: Tri) {
    const f = this.cross(t[0], t[1], t[2]);
    return Math.hypot(f[0], f[1], f[2]) / 2;
  }

  private edgeMap() {
    const m = new Map<number, number[]>();
    this.tris.forEach((t, f) => {
      for (let k = 0; k < 3; k++) {
        const key = ek(t[k], t[(k + 1) % 3]);
        const l = m.get(key);
        if (l) l.push(f);
        else m.set(key, [f]);
      }
    });
    return m;
  }

  private topology() {
    if (!this.topo) {
      const rim = this.p.map(() => false);
      const edges: [number, number, number][] = [];
      for (const [k, fs] of this.edgeMap()) {
        edges.push([ea(k), eb(k), fs.length]);
        if (fs.length === 1) rim[ea(k)] = rim[eb(k)] = true;
      }
      const ring: number[][] = this.p.map(() => []);
      this.tris.forEach((t, f) => t.forEach((i) => ring[i].push(f)));
      this.topo = { edges, rim, ring };
    }
    return this.topo;
  }

  normals(): V3[] {
    const n: V3[] = this.p.map(() => [0, 0, 0]);
    for (const [a, b, c] of this.tris) {
      const f = this.cross(a, b, c);
      for (const i of [a, b, c]) for (let k = 0; k < 3; k++) n[i][k] += f[k];
    }
    return n.map((v) => {
      const l = Math.hypot(...v) || 1;
      return [v[0] / l, v[1] / l, v[2] / l];
    });
  }

  /** Split up to perStep edges longer than 4/3 L at their midpoints, longest first. */
  private split(L: number) {
    const em = this.edgeMap();
    const long = [...em.keys()]
      .map((k) => [k, this.len(ea(k), eb(k))] as const)
      .filter(([, l]) => l > (4 / 3) * L)
      .sort((x, y) => y[1] - x[1] || x[0] - y[0]);
    if (!long.length) return;
    const touched = new Set<number>();
    const drop = new Set<number>();
    const add: Tri[] = [];
    let made = 0;
    for (const [k] of long) {
      if (made >= this.o.perStep) break;
      const fs = em.get(k)!;
      if (fs.some((f) => touched.has(f))) continue;
      made++;
      const a = ea(k);
      const b = eb(k);
      const m = this.p.length;
      const [A, B] = [this.p[a], this.p[b]];
      this.p.push([(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2]);
      const [Va, Vb] = [this.v[a], this.v[b]];
      this.v.push([(Va[0] + Vb[0]) / 2, (Va[1] + Vb[1]) / 2, (Va[2] + Vb[2]) / 2]);
      this.pinned.push(false);
      this.dead.push(false);
      const r = this.rest.get(k) ?? this.calm(this.len(a, b));
      this.rest.delete(k);
      this.rest.set(ek(a, m), r / 2);
      this.rest.set(ek(m, b), r / 2);
      for (const f of fs) {
        touched.add(f);
        drop.add(f);
        const t = this.tris[f];
        const j = [0, 1, 2].find((i) => ek(t[i], t[(i + 1) % 3]) === k)!;
        const [u, v, w] = [t[j], t[(j + 1) % 3], t[(j + 2) % 3]];
        add.push([u, m, w], [m, v, w]);
        this.rest.set(ek(m, w), this.calm(this.len(m, w)));
      }
    }
    if (drop.size) {
      this.tris = this.tris.filter((_, f) => !drop.has(f)).concat(add);
      this.topo = null;
    }
  }

  /** Collapse the shortest edge under 4/5 L, if that keeps the mesh valid. */
  private collapse(L: number) {
    const em = this.edgeMap();
    const rim = this.p.map(() => false);
    const nbr: Set<number>[] = this.p.map(() => new Set());
    for (const [k, fs] of em) {
      nbr[ea(k)].add(eb(k));
      nbr[eb(k)].add(ea(k));
      if (fs.length === 1) rim[ea(k)] = rim[eb(k)] = true;
    }
    const short = [...em.keys()]
      .map((k) => [k, this.len(ea(k), eb(k))] as const)
      .filter(([, l]) => l < 0.8 * L)
      .sort((x, y) => x[1] - y[1] || x[0] - y[0]);
    for (const [k] of short) {
      let keepV = ea(k);
      let gone = eb(k);
      if (this.pinned[keepV] && this.pinned[gone]) continue;
      if (this.pinned[gone] || (rim[gone] && !rim[keepV])) [keepV, gone] = [gone, keepV];
      if (rim[keepV] && rim[gone] && em.get(k)!.length !== 1) continue;
      const shared = [...nbr[keepV]].filter((x) => nbr[gone].has(x)).length;
      if (shared !== em.get(k)!.length) continue;
      const pos: V3 =
        this.pinned[keepV] || (rim[keepV] && !rim[gone])
          ? [...this.p[keepV]]
          : ([0, 1, 2].map((i) => (this.p[keepV][i] + this.p[gone][i]) / 2) as V3);
      const old = this.p[keepV];
      let ok = true;
      const next: Tri[] = [];
      for (const t of this.tris) {
        if (t.includes(keepV) && t.includes(gone)) continue;
        if (!t.includes(gone) && !t.includes(keepV)) {
          next.push(t);
          continue;
        }
        const before = this.cross(t[0], t[1], t[2]);
        const nt = t.map((x) => (x === gone ? keepV : x)) as Tri;
        this.p[keepV] = pos;
        const after = this.cross(nt[0], nt[1], nt[2]);
        this.p[keepV] = old;
        const lb = Math.hypot(before[0], before[1], before[2]);
        const la = Math.hypot(after[0], after[1], after[2]);
        if (before[0] * after[0] + before[1] * after[1] + before[2] * after[2] < 0.7 * lb * la) ok = false;
        for (const x of nt)
          if (x !== keepV && Math.hypot(pos[0] - this.p[x][0], pos[1] - this.p[x][1], pos[2] - this.p[x][2]) > (4 / 3) * L) ok = false;
        next.push(nt);
      }
      if (!ok) continue;
      this.p[keepV] = pos;
      this.v[keepV] = [0, 1, 2].map((i) => (this.v[keepV][i] + this.v[gone][i]) / 2) as V3;
      this.v[gone] = [0, 0, 0];
      this.dead[gone] = true;
      this.tris = next;
      // Rest lengths: drop the gone vertex's edges, give the merged edges calm ones
      for (const key of [...this.rest.keys()]) if (ea(key) === gone || eb(key) === gone) this.rest.delete(key);
      for (const t of next)
        if (t.includes(keepV))
          for (let j = 0; j < 3; j++) {
            const key = ek(t[j], t[(j + 1) % 3]);
            if (!this.rest.has(key)) this.rest.set(key, this.calm(this.len(t[j], t[(j + 1) % 3])));
          }
      this.topo = null;
      return;
    }
  }

  /** Flip toward valence six (four on the rim) on nearly flat pairs, keeping orientation. */
  private flip() {
    const em = this.edgeMap();
    const val = this.p.map(() => 0);
    const rim = this.p.map(() => false);
    for (const [k, fs] of em) {
      val[ea(k)]++;
      val[eb(k)]++;
      if (fs.length === 1) rim[ea(k)] = rim[eb(k)] = true;
    }
    const goal = (i: number) => (rim[i] ? 4 : 6);
    const touched = new Set<number>();
    const dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    const unit = (x: number[]) => {
      const l = Math.hypot(x[0], x[1], x[2]) || 1e-9;
      return [x[0] / l, x[1] / l, x[2] / l];
    };
    for (const [k, fs] of em) {
      if (fs.length !== 2 || touched.has(fs[0]) || touched.has(fs[1])) continue;
      const a = ea(k);
      const b = eb(k);
      const t0 = this.tris[fs[0]];
      const t1 = this.tris[fs[1]];
      const c = t0.find((x) => x !== a && x !== b);
      const d = t1.find((x) => x !== a && x !== b);
      if (c === undefined || d === undefined || em.has(ek(c, d))) continue;
      const dev = (i: number, dv: number) => (val[i] + dv - goal(i)) ** 2;
      const before = dev(a, 0) + dev(b, 0) + dev(c, 0) + dev(d, 0);
      const after = dev(a, -1) + dev(b, -1) + dev(c, 1) + dev(d, 1);
      if (after >= before) continue;
      const n0 = unit(this.cross(t0[0], t0[1], t0[2]));
      const n1 = unit(this.cross(t1[0], t1[1], t1[2]));
      if (dot(n0, n1) < Math.cos(Math.PI / 6)) continue;
      const j = t0.indexOf(c);
      const [x, y] = [t0[(j + 1) % 3], t0[(j + 2) % 3]];
      if (dot(unit(this.cross(c, x, d)), n0) < 0.5 || dot(unit(this.cross(d, y, c)), n0) < 0.5) continue;
      this.tris[fs[0]] = [c, x, d];
      this.tris[fs[1]] = [d, y, c];
      this.rest.delete(k);
      this.rest.set(ek(c, d), this.calm(this.len(c, d)));
      val[a]--;
      val[b]--;
      val[c]++;
      val[d]++;
      touched.add(fs[0]);
      touched.add(fs[1]);
      this.topo = null;
    }
  }

  step() {
    if (this.settled) return;
    if (this.growing) {
      const g = Math.pow(this.o.maxGrowth, 1 / this.o.growSteps);
      for (const [k, r] of this.rest) this.rest.set(k, r * g);
      const L = this.target;
      this.split(L);
      if (this.steps > 20 && this.steps % 2 === 0) this.collapse(L);
      if (this.steps % 3 === 0) this.flip();
    } else this.settle++;
    this.integrate();
    this.integrate();
    this.steps++;
  }

  /** One explicit step: damped springs, bending, the area slide, the load, then velocities. */
  private integrate() {
    const P = this.p;
    const V = this.v;
    const { stiff, edgeDamp, damp, bend, lloyd, pressure, up, rimFair, rimTension } = this.o;
    const tension = this.tensionNow;
    const { edges, rim, ring } = this.topology();
    const n = this.normals();
    const drag = damp + 0.12 * Math.min(1, this.settle / 150);
    const F: V3[] = P.map(() => [0, 0, 0]);
    const sum: V3[] = P.map(() => [0, 0, 0]);
    const cnt = P.map(() => 0);
    const rimNb: number[][] = P.map(() => []);
    for (const [a, b, faces] of edges) {
      if (faces === 1) {
        rimNb[a].push(b);
        rimNb[b].push(a);
      }
      const d = [P[b][0] - P[a][0], P[b][1] - P[a][1], P[b][2] - P[a][2]];
      const l = Math.hypot(d[0], d[1], d[2]) || 1e-9;
      const dir = [d[0] / l, d[1] / l, d[2] / l];
      const rv = (V[b][0] - V[a][0]) * dir[0] + (V[b][1] - V[a][1]) * dir[1] + (V[b][2] - V[a][2]) * dir[2];
      const r = this.rest.get(ek(a, b)) ?? l;
      // Free edges are stiffer cables: more tension, so each span reads as one arch
      const tn = faces === 1 ? tension * (rimTension / this.o.tension) : tension;
      const f = stiff * (l - (1 - tn) * r) + edgeDamp * rv;
      for (let i = 0; i < 3; i++) {
        F[a][i] += f * dir[i];
        F[b][i] -= f * dir[i];
      }
      const rimEdge = faces === 1;
      if (!rim[a] || rimEdge) {
        for (let i = 0; i < 3; i++) sum[a][i] += P[b][i];
        cnt[a]++;
      }
      if (!rim[b] || rimEdge) {
        for (let i = 0; i < 3; i++) sum[b][i] += P[a][i];
        cnt[b]++;
      }
    }
    // Free boundary fairing: the 1D Laplacian along the boundary, then its
    // Laplacian again (bilaplacian), which evens the curve without pulling
    // the arches straight
    const lap = (i: number): number[] => {
      const nb = rimNb[i];
      if (nb.length !== 2) return [0, 0, 0];
      return [0, 1, 2].map((k) => (P[nb[0]][k] + P[nb[1]][k]) / 2 - P[i][k]);
    };
    const rimLap = P.map((_, i) => (rimNb[i].length === 2 ? lap(i) : [0, 0, 0]));
    for (let i = 0; i < P.length; i++) {
      if (this.pinned[i] || this.dead[i] || !ring[i]?.length) continue;
      if (rimNb[i].length === 2 && rimFair > 0) {
        const [x, y] = rimNb[i];
        for (let k = 0; k < 3; k++) F[i][k] += (k === 2 ? this.o.rimFairZ : 1) * rimFair * (rimLap[i][k] - (rimLap[x][k] + rimLap[y][k]) / 2);
      }
      const c = cnt[i] || 1;
      const L = [sum[i][0] / c - P[i][0], sum[i][1] / c - P[i][1], sum[i][2] / c - P[i][2]];
      const ln = L[0] * n[i][0] + L[1] * n[i][1] + L[2] * n[i][2];
      // Area-weighted centre of the ring, for the slide within the surface
      let w = 0;
      const C = [0, 0, 0];
      for (const f of ring[i]) {
        const t = this.tris[f];
        const A = this.area(t);
        for (let k = 0; k < 3; k++) C[k] += (A * (P[t[0]][k] + P[t[1]][k] + P[t[2]][k])) / 3;
        w += A;
      }
      const S = w > 0 ? [C[0] / w - P[i][0], C[1] / w - P[i][1], C[2] / w - P[i][2]] : [0, 0, 0];
      const sn = S[0] * n[i][0] + S[1] * n[i][1] + S[2] * n[i][2];
      const slide = rim[i] ? 0 : lloyd;
      for (let k = 0; k < 3; k++) {
        F[i][k] += bend * ln * n[i][k] + 0.02 * (L[k] - ln * n[i][k]) + slide * (S[k] - sn * n[i][k]);
        F[i][k] += pressure * ((1 - up) * n[i][k] + (k === 2 ? up : 0));
      }
    }
    for (let i = 0; i < P.length; i++) {
      if (this.pinned[i] || this.dead[i]) continue;
      for (let k = 0; k < 3; k++) {
        V[i][k] = (V[i][k] + F[i][k]) * (1 - drag);
        P[i][k] += V[i][k];
      }
      if (P[i][2] < 0) {
        P[i][2] = 0;
        if (V[i][2] < 0) V[i][2] = 0;
      }
    }
  }
}
