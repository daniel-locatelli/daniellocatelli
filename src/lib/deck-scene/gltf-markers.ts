/**
 * The pure part of the glTF scene: marker order, the playback timeline,
 * fade curves, the .glb JSON chunk and outline edges. No three.js and no DOM,
 * so the unit tests and the deck check can use it in Node.
 * Contract: docs/superpowers/specs/2026-12-15-deck-gltf-scene-design.md.
 */

export interface MarkerOrder {
  names: string[];
  times: number[];
  errors: string[];
}

/** Markers sorted by time. Times outside [0, duration] or shared by two names are errors. */
export function orderMarkers(markers: Record<string, number>, duration: number): MarkerOrder {
  const errors: string[] = [];
  const entries = Object.entries(markers).filter(([name, t]) => {
    if (typeof t !== "number" || !Number.isFinite(t) || t < 0 || t > duration + 1e-6) {
      errors.push(`marker '${name}' at ${t} lies outside the clip (0 to ${duration} s)`);
      return false;
    }
    return true;
  });
  entries.sort((a, b) => a[1] - b[1]);
  for (let i = 1; i < entries.length; i++) {
    if (Math.abs(entries[i][1] - entries[i - 1][1]) < 1e-6) {
      errors.push(`markers '${entries[i - 1][0]}' and '${entries[i][0]}' share the time ${entries[i][1]}`);
    }
  }
  return { names: entries.map((e) => e[0]), times: entries.map((e) => e[1]), errors };
}

export interface Timeline {
  /** Move to a marker; `instant` sets it with no motion. Returns false (and changes nothing) for an unknown name. */
  request(name: string, nowMs: number, instant?: boolean): boolean;
  /** The clip time to show at `nowMs`, and whether a segment is still playing. */
  tick(nowMs: number): { time: number; playing: boolean };
}

/**
 * One marker per slide. Moving to the marker right after the current one plays
 * the segment between them in real time; any other forward move sets the marker
 * just before the target and plays that last segment; backward sets the target.
 * The current marker is the target of the last request, so a request that comes
 * while a segment plays starts from that segment's end.
 */
export function createTimeline(order: MarkerOrder, opts: { reducedMotion?: boolean } = {}): Timeline {
  const index = new Map(order.names.map((n, i) => [n, i]));
  let current = -1;
  let seg: { from: number; to: number; start: number } | null = null;
  let still = 0;

  return {
    request(name, nowMs, instant = false) {
      const i = index.get(name);
      if (i === undefined) return false;
      const t = order.times[i];
      if (instant || current < 0 || i <= current || opts.reducedMotion) {
        seg = null;
        still = t;
      } else {
        seg = { from: order.times[i - 1], to: t, start: nowMs };
      }
      current = i;
      return true;
    },
    tick(nowMs) {
      if (!seg) return { time: still, playing: false };
      const time = seg.from + Math.max(0, nowMs - seg.start) / 1000;
      if (time >= seg.to) {
        still = seg.to;
        seg = null;
        return { time: still, playing: false };
      }
      return { time, playing: true };
    },
  };
}

/** Linear between samples, held at the ends. `t` is strictly increasing. */
export function sampleCurve(t: number[], v: number[], x: number): number {
  if (x <= t[0]) return v[0];
  const last = t.length - 1;
  if (x >= t[last]) return v[last];
  let i = 1;
  while (t[i] < x) i++;
  const k = (x - t[i - 1]) / (t[i] - t[i - 1]);
  return v[i - 1] + (v[i] - v[i - 1]) * k;
}

export interface FadeCurve {
  t: number[];
  opacity?: number[];
  intensity?: number[];
}

export interface ClipExtras {
  markers: Record<string, number>;
  fades: Record<string, FadeCurve>;
  errors: string[];
}

/** The `extras` of the animation: markers and fade curves, with the bad curves dropped and reported. */
export function parseClipExtras(extras: unknown): ClipExtras {
  const out: ClipExtras = { markers: {}, fades: {}, errors: [] };
  const e = (extras ?? {}) as { markers?: unknown; fades?: unknown };
  if (e.markers && typeof e.markers === "object") {
    for (const [name, t] of Object.entries(e.markers as Record<string, unknown>)) {
      if (typeof t === "number") out.markers[name] = t;
      else out.errors.push(`marker '${name}' is not a number`);
    }
  } else {
    out.errors.push("the clip has no markers in its extras");
  }
  for (const [node, raw] of Object.entries((e.fades ?? {}) as Record<string, FadeCurve>)) {
    const t = raw?.t;
    const ok =
      Array.isArray(t) &&
      t.length > 0 &&
      t.every((x, i) => typeof x === "number" && (i === 0 || x > t[i - 1])) &&
      (["opacity", "intensity"] as const).every((k) => raw[k] === undefined || (Array.isArray(raw[k]) && raw[k]!.length === t.length));
    if (ok) out.fades[node] = raw;
    else out.errors.push(`fade curve for node '${node}' is malformed (t must increase; values must match t)`);
  }
  return out;
}

/** The JSON chunk of a binary glTF. */
export function readGlbJson(bytes: Uint8Array): unknown {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a binary glTF (.glb)");
  const len = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) throw new Error("the first .glb chunk is not JSON");
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len)));
}

/**
 * Markers and fades of every clip in a glTF JSON, by clip name, with marker
 * order checked against the clip's length (the largest sampler input time).
 */
export function glbClips(json: unknown): Record<string, ClipExtras> {
  const j = json as {
    animations?: { name?: string; extras?: unknown; samplers?: { input: number }[] }[];
    accessors?: { max?: number[] }[];
  };
  const out: Record<string, ClipExtras> = {};
  for (const [i, a] of (j.animations ?? []).entries()) {
    const c = parseClipExtras(a.extras);
    const duration = Math.max(0, ...(a.samplers ?? []).map((s) => j.accessors?.[s.input]?.max?.[0] ?? 0));
    c.errors.push(...orderMarkers(c.markers, duration).errors);
    out[a.name ?? `animation_${i}`] = c;
  }
  return out;
}

/**
 * Outline edges of one triangle primitive, as pairs of vertex indices: every
 * edge used by one triangle only, plus every edge whose two faces differ by
 * more than `thresholdDeg`. Vertices are welded by position (as
 * THREE.EdgesGeometry does). `shapes` is the base positions followed by each
 * morph target's absolute positions; the result is the union over them.
 */
export function outlineEdges(shapes: Float32Array[], index: ArrayLike<number> | null, thresholdDeg = 20): number[] {
  const base = shapes[0];
  const n = base.length / 3;
  const tri = index ?? Array.from({ length: n }, (_, i) => i);
  // Weld on the base shape: a morph moves welded vertices together.
  const weld = new Int32Array(n);
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(base[3 * i] * 1e4)},${Math.round(base[3 * i + 1] * 1e4)},${Math.round(base[3 * i + 2] * 1e4)}`;
    const w = seen.get(key);
    if (w === undefined) {
      seen.set(key, i);
      weld[i] = i;
    } else weld[i] = w;
  }
  const cos = Math.cos((thresholdDeg * Math.PI) / 180);
  const keep = new Map<string, [number, number]>();
  for (const pos of shapes) {
    const normal = (a: number, b: number, c: number) => {
      const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2];
      const vx = pos[3 * c] - pos[3 * a], vy = pos[3 * c + 1] - pos[3 * a + 1], vz = pos[3 * c + 2] - pos[3 * a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const l = Math.hypot(x, y, z) || 1;
      return [x / l, y / l, z / l];
    };
    const edges = new Map<string, { a: number; b: number; normals: number[][] }>();
    for (let f = 0; f + 2 < tri.length; f += 3) {
      const v = [tri[f], tri[f + 1], tri[f + 2]];
      const nrm = normal(v[0], v[1], v[2]);
      for (let k = 0; k < 3; k++) {
        const a = v[k], b = v[(k + 1) % 3];
        const wa = weld[a], wb = weld[b];
        if (wa === wb) continue;
        const key = wa < wb ? `${wa}_${wb}` : `${wb}_${wa}`;
        const e = edges.get(key);
        if (e) e.normals.push(nrm);
        else edges.set(key, { a, b, normals: [nrm] });
      }
    }
    for (const [key, e] of edges) {
      if (keep.has(key)) continue;
      const [n1, n2] = e.normals;
      const crease = e.normals.length === 1 || n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2] <= cos;
      if (crease) keep.set(key, [e.a, e.b]);
    }
  }
  return [...keep.values()].flat();
}
