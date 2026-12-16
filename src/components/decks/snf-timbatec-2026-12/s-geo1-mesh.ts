// Small line-drawing kit for the geometry slides (s-geo1, s-geo2): quad
// meshes of reference surfaces, creased by offsetting vertices alternately
// along the surface normal, projected axonometrically and drawn back to
// front with opaque faces (a painter's hidden-line drawing).

export type V3 = [number, number, number];
export type Quad = V3[];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A grid surface p(u, v), u and v in [0, 1], with its normal by finite differences. */
export type Surface = (u: number, v: number) => V3;

export function normalAt(f: Surface, u: number, v: number): V3 {
  const e = 1e-4;
  const du = sub(f(Math.min(u + e, 1), v), f(Math.max(u - e, 0), v));
  const dv = sub(f(u, Math.min(v + e, 1)), f(u, Math.max(v - e, 0)));
  const n = norm(cross(du, dv));
  return n[2] < 0 ? [-n[0], -n[1], -n[2]] : n;
}

/**
 * Quads of a grid surface. `offset(i, j)` gives each vertex's offset along
 * the normal: alternating signs crease the surface (Oval et al. 2024).
 */
export function gridQuads(
  f: Surface,
  nu: number,
  nv: number,
  offset: (i: number, j: number) => number = () => 0,
): Quad[] {
  const P: V3[][] = [];
  for (let i = 0; i <= nu; i++) {
    P.push([]);
    for (let j = 0; j <= nv; j++) {
      const u = i / nu;
      const v = j / nv;
      const p = f(u, v);
      const n = normalAt(f, u, v);
      const o = offset(i, j);
      P[i].push([p[0] + o * n[0], p[1] + o * n[1], p[2] + o * n[2]]);
    }
  }
  const quads: Quad[] = [];
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) quads.push([P[i][j], P[i + 1][j], P[i + 1][j + 1], P[i][j + 1]]);
  return quads;
}

/**
 * A spherical cap of radius 1 on a polar grid: `rings` from the crown to the
 * springing line at polar angle `theta` (radians), `meridians` around.
 * `offset(ring, meridian)` moves a vertex along the sphere normal.
 */
export function domeQuads(
  rings: number,
  meridians: number,
  theta: number,
  offset: (i: number, j: number) => number = () => 0,
): Quad[] {
  const z0 = Math.cos(theta);
  const P: V3[][] = [];
  for (let i = 0; i <= rings; i++) {
    P.push([]);
    const t = (theta * i) / rings;
    for (let j = 0; j < meridians; j++) {
      const p = (2 * Math.PI * j) / meridians;
      const n: V3 = [Math.sin(t) * Math.cos(p), Math.sin(t) * Math.sin(p), Math.cos(t)];
      const r = 1 + (i === 0 ? 0 : offset(i, j));
      P[i].push([r * n[0], r * n[1], r * n[2] - z0]);
    }
  }
  const quads: Quad[] = [];
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < meridians; j++) {
      const k = (j + 1) % meridians;
      quads.push(i === 0 ? [P[0][0], P[1][j], P[1][k]] : [P[i][j], P[i + 1][j], P[i + 1][k], P[i][k]]);
    }
  return quads;
}

export interface View {
  /** Turn about the vertical axis, degrees. */
  az: number;
  /** Elevation of the eye above the horizon, degrees. */
  el: number;
}

export interface Drawn {
  /** SVG polygon points, fitted into the box. */
  faces: string[];
  /** Fitted bounds, for placing labels. */
  w: number;
  h: number;
}

/**
 * Project the quads, sort far to near, and fit them centred into a w x h box
 * whose centre is (cx, cy). `scale` overrides the fit, so several drawings
 * can share one scale.
 */
export function draw(quads: Quad[], view: View, cx: number, cy: number, w: number, h: number, scale?: number): Drawn & { scale: number } {
  const a = (view.az * Math.PI) / 180;
  const e = (view.el * Math.PI) / 180;
  const proj = (p: V3) => {
    const x = p[0] * Math.cos(a) - p[1] * Math.sin(a);
    const y = p[0] * Math.sin(a) + p[1] * Math.cos(a);
    return { X: x, Y: -(y * Math.sin(e) + p[2] * Math.cos(e)), D: -y * Math.cos(e) + p[2] * Math.sin(e) };
  };
  const faces = quads.map((q) => {
    const pts = q.map(proj);
    return { pts, d: pts.reduce((s, p) => s + p.D, 0) / pts.length };
  });
  faces.sort((f, g) => f.d - g.d);
  const xs = faces.flatMap((f) => f.pts.map((p) => p.X));
  const ys = faces.flatMap((f) => f.pts.map((p) => p.Y));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const s = scale ?? Math.min(w / (x1 - x0), h / (y1 - y0));
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  return {
    scale: s,
    w: (x1 - x0) * s,
    h: (y1 - y0) * s,
    faces: faces.map((f) => f.pts.map((p) => `${(cx + (p.X - mx) * s).toFixed(1)},${(cy + (p.Y - my) * s).toFixed(1)}`).join(" ")),
  };
}
