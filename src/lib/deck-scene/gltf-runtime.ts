import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { AnySceneState, GltfSceneDef } from "./types";
import { isGltfState } from "./types";
import type { SceneHandle } from "./runtime";
import { renderRatio } from "./runtime";
import {
  createTimeline,
  glbClips,
  orderMarkers,
  edgeKeys,
  outlineEdges,
  slitAxis,
  nearestRun,
  sampleCurve,
  type ClipExtras,
  type FadeCurve,
} from "./gltf-markers";

/**
 * The generic glTF scene: one .glb, one clip driven marker to marker, slide by
 * slide. It knows four material hints and nothing about what the file shows.
 * Contract: docs/superpowers/specs/2026-12-15-deck-gltf-scene-design.md.
 */

// Palette of the phd-progress deck.
const AMBER = new THREE.Color(0xe0a458);
const WARM = new THREE.Color(0xf2efe9);
/** Below the bloom threshold: the slit reads as warm white, low key, with no halo; dimmed slits go grey. */
const SLIT_GAIN = 0.8;
const BG = 0x000000;

type Hint = "plate" | "dome" | "slit" | "layer" | "layer-fill";
const HINTS: Hint[] = ["plate", "dome", "slit", "layer", "layer-fill"];

export interface GltfSceneHandle extends SceneHandle {
  /** The clips read from the file, for the dev check of slide markers. */
  clips: Record<string, ClipExtras>;
}

interface Part {
  /** The fade curves on this object and its ancestors, multiplied. */
  fades: FadeCurve[];
  /** Base opacity of each material, scaled by the fades. */
  materials: { m: THREE.Material & { opacity: number; color?: THREE.Color }; opacity: number; color?: THREE.Color; glow: boolean; line?: boolean; noDepth?: boolean; solid?: boolean }[];
  objects: THREE.Object3D[];
  /**
   * A slit seen along its length draws one thin line down its axis, and its fill fades
   * once the gap is thinner on screen than that line; seen end on (a section) it keeps
   * its fill and the full outline.
   */
  /** A plate's outline with and without its glued edges: while it scales in, its slits are not shown yet, so it draws them all. */
  edges?: { all: number[]; free: number[] };
  /** axis: the slit's runs down its middle (top and bottom face); only the run toward the camera is drawn. */
  gap?: { width: number; dir: THREE.Vector3; fill: Part["materials"][number]; edge: LineMaterial; edgeEntry: Part["materials"][number]; axis: number[]; runs: number[][]; full: number[]; along: boolean | null };
  /** pairs: vertex pairs, or with mid, quadruples [a, b, c, d] drawn from mid(a, b) to mid(c, d). */
  outline?: { mesh: THREE.Mesh; pairs: number[]; geo: LineSegmentsGeometry; morphs: boolean; last: string; mid?: boolean };
}

function hintOf(o: THREE.Object3D | null): Hint | null {
  for (let p = o; p; p = p.parent) {
    const h = p.userData?.material;
    if (HINTS.includes(h)) return h as Hint;
  }
  return null;
}

/** Base positions followed by each morph target's absolute positions. */
function shapes(geo: THREE.BufferGeometry): Float32Array[] {
  const base = geo.attributes.position.array as Float32Array;
  const out = [base];
  const rel = geo.morphTargetsRelative;
  for (const t of geo.morphAttributes.position ?? []) {
    const a = t.array as Float32Array;
    out.push(rel ? base.map((v, i) => v + a[i]) : a);
  }
  return out;
}

/** The mesh's current (morphed) position of vertex i. */
function morphed(mesh: THREE.Mesh, i: number, out: THREE.Vector3): THREE.Vector3 {
  out.fromBufferAttribute(mesh.geometry.attributes.position as THREE.BufferAttribute, i);
  const targets = mesh.geometry.morphAttributes.position;
  const w = mesh.morphTargetInfluences;
  if (!targets || !w) return out;
  const base = out.clone();
  const t = new THREE.Vector3();
  for (let k = 0; k < targets.length; k++) {
    if (!w[k]) continue;
    t.fromBufferAttribute(targets[k] as THREE.BufferAttribute, i);
    if (mesh.geometry.morphTargetsRelative) out.addScaledVector(t, w[k]);
    else out.addScaledVector(t.sub(base), w[k]);
  }
  return out;
}

export async function mountGltfScene(
  container: HTMLElement,
  def: GltfSceneDef,
  opts: { reducedMotion: boolean },
): Promise<GltfSceneHandle> {
  const canvas = container.querySelector("canvas")!;
  const gltf = await new GLTFLoader().loadAsync(def.src);
  const json = gltf.parser.json as { animations?: { name?: string }[]; nodes?: { name?: string }[] };
  const clips = glbClips(json);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setClearColor(BG, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  scene.add(gltf.scene);
  scene.add(new THREE.HemisphereLight(0xfff4e6, 0x050403, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 0.8);
  key.position.set(-6, 10, 8);
  scene.add(key);

  const camera = (gltf.cameras[0] as THREE.PerspectiveCamera | undefined) ?? new THREE.PerspectiveCamera(30, 16 / 9, 0.05, 500);
  if (!gltf.cameras[0]) {
    camera.position.set(0, 4, 12);
    camera.lookAt(0, 0, 0);
    console.warn(`[deck-scene] ${def.src} has no camera; using a fixed one`);
  }

  const composer = new EffectComposer(
    renderer,
    new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }),
  );
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.18, 0.15, 0.85);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // Fade curves by object: glTF node names map to objects through the parser.
  const nodeObject = new Map<number, THREE.Object3D>();
  for (const [obj, a] of gltf.parser.associations) {
    if (obj instanceof THREE.Object3D && a?.nodes !== undefined) nodeObject.set(a.nodes, obj);
  }
  const clipName = gltf.animations.find((c) => c.name === "main") ? "main" : gltf.animations[0]?.name;
  const extras = clipName ? clips[clipName] : undefined;
  const fadeOf = new Map<THREE.Object3D, FadeCurve>();
  for (const [name, curve] of Object.entries(extras?.fades ?? {})) {
    const i = (json.nodes ?? []).findIndex((n) => n.name === name);
    const obj = nodeObject.get(i);
    if (obj) fadeOf.set(obj, curve);
    else if (import.meta.env.DEV) console.warn(`[deck-scene] ${def.src}: fade for unknown node '${name}'`);
  }

  // Materials by hint, one clone per part so each can fade on its own.
  const parts: Part[] = [];
  const lineMaterials: LineMaterial[] = [];
  const drawables: THREE.Object3D[] = [];
  gltf.scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh || (o as THREE.LineSegments).isLineSegments) drawables.push(o);
  });
  // The triangle edges of each slit, in its parent's frame: a plate edge that runs
  // along a glued joint is the glue's to draw, so the plate leaves it out.
  const unitXf = (o: THREE.Object3D) => {
    const m = new THREE.Matrix4().compose(o.position, o.quaternion, new THREE.Vector3(1, 1, 1));
    const v = new THREE.Vector3();
    return (p: ArrayLike<number>, i: number) => v.set(p[3 * i], p[3 * i + 1], p[3 * i + 2]).applyMatrix4(m).toArray();
  };
  const slitEdges = new Map<THREE.Object3D | null, Set<string>>();
  for (const o of drawables) {
    if (hintOf(o) !== "slit" || !(o as THREE.Mesh).isMesh) continue;
    const g = (o as THREE.Mesh).geometry;
    const keys = edgeKeys(g.attributes.position.array, g.index ? g.index.array : null, unitXf(o));
    const set = slitEdges.get(o.parent) ?? new Set<string>();
    for (const k of keys) set.add(k);
    slitEdges.set(o.parent, set);
  }
  for (const o of drawables) {
    const hint = hintOf(o);
    const fades: FadeCurve[] = [];
    for (let p: THREE.Object3D | null = o; p; p = p.parent) {
      const f = fadeOf.get(p);
      if (f) fades.push(f);
    }
    const part: Part = { fades, materials: [], objects: [o] };
    if ((o as THREE.LineSegments).isLineSegments || hint === "layer") {
      // The filled cross layers mark the layers; the grey layer lines would only edge them.
      o.visible = false;
      continue;
    } else if (hint === "layer-fill") {
      // A CLT cross layer on a cut or side face: a pastel amber band, no outline.
      const m = new THREE.MeshBasicMaterial({
        // Pastel of the deck's amber: amber toward its warm white, shown as is
        // (tone mapping would darken it to brown).
        color: AMBER.clone().lerp(WARM, 0.15).multiplyScalar(0.62),
        toneMapped: false,
        side: THREE.DoubleSide,
        // No depth write, and drawn after the plates (which hide it) but before the
        // glue: so a band can never cover the glue, however close they lie.
        depthWrite: false,
      });
      o.renderOrder = 1;
      (o as THREE.Mesh).material = m;
      part.materials.push({ m, opacity: 1, glow: false, noDepth: true });
    } else if (hint === "slit") {
      // Pulled forward in depth so the layer bands, 0.3 mm proud of the cut face, never cover the glue.
      const m = new THREE.MeshBasicMaterial({
        color: WARM.clone().multiplyScalar(SLIT_GAIN),
        toneMapped: false,
        transparent: true,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -40,
      });
      (o as THREE.Mesh).material = m;
      o.renderOrder = 2;
      part.materials.push({ m, opacity: 1, color: WARM.clone().multiplyScalar(SLIT_GAIN), glow: true });
      // A real slit is millimetres wide: from a distance the fill vanishes, so its
      // outline is drawn in screen pixels and keeps the glued edge visible.
      const mesh = o as THREE.Mesh;
      const geo = mesh.geometry;
      const lgeo = new LineSegmentsGeometry();
      const edge = new LineMaterial({ color: WARM.clone().multiplyScalar(SLIT_GAIN), linewidth: 2.5, transparent: true, alphaToCoverage: true, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 });
      lineMaterials.push(edge);
      const lines = new LineSegments2(lgeo, edge);
      lines.renderOrder = 2; // over the plates' amber edges, which run along the same joint
      mesh.add(lines);
      part.objects.push(lines);
      const edgeEntry: Part["materials"][number] = { m: edge as unknown as Part["materials"][number]["m"], opacity: 1, color: WARM.clone().multiplyScalar(SLIT_GAIN), glow: true, line: true };
      part.materials.push(edgeEntry);
      // One line down the middle of the slit, as thin as the plates' edges.
      const full = outlineEdges(shapes(geo), geo.index ? geo.index.array : null, 20);
      const axis = slitAxis(geo.attributes.position.array, full);
      part.outline = { mesh, pairs: full, geo: lgeo, morphs: !!geo.morphAttributes.position?.length, last: "" };
      if (axis.length) {
        const p = geo.attributes.position;
        const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i);
        const w = at(axis[0]).distanceTo(at(axis[1]));
        const dir = at(axis[2]).add(at(axis[3])).sub(at(axis[0])).sub(at(axis[1])).normalize();
        geo.computeBoundingSphere();
        const runs = axis.length === 8 ? [axis.slice(0, 4), axis.slice(4)] : [axis];
        part.gap = { width: w, dir, fill: part.materials[0], edge, edgeEntry, axis, runs, full, along: null };
      }
      updateOutline(part.outline, true);
    } else {
      const dome = hint === "dome";
      const mesh = o as THREE.Mesh;
      // Solid black: the plates occlude the edges behind them.
      const fill = new THREE.MeshBasicMaterial({
        color: 0x000000,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      mesh.material = fill;
      // Black on black: fading the fill shows nothing, but a see-through fill would
      // show the glue and the layer bands behind it. So it stays solid while shown.
      part.materials.push({ m: fill, opacity: 1, glow: false, solid: true });
      if (!hint && import.meta.env.DEV) console.warn(`[deck-scene] ${def.src}: mesh '${o.name}' has no material hint; drawn as a plate`);
      const geo = mesh.geometry;
      const all = outlineEdges(shapes(geo), geo.index ? geo.index.array : null, 20);
      let pairs = all;
      // extras.outline "all": the plate draws its glued edges too (a plate seen from afar,
      // where a 4 mm slit's axis line can hide behind a neighbour at a grazing angle).
      const glued = mesh.userData?.outline === "all" ? undefined : slitEdges.get(mesh.parent);
      if (glued) {
        const xf = unitXf(mesh);
        const pos = geo.attributes.position.array;
        const key = (i: number) => xf(pos, i).map((v) => Math.round(v * 1e4)).join(",");
        const kept: number[] = [];
        for (let k = 0; k < pairs.length; k += 2) {
          const a = key(pairs[k]), b = key(pairs[k + 1]);
          if (!glued.has(a < b ? `${a}|${b}` : `${b}|${a}`)) kept.push(pairs[k], pairs[k + 1]);
        }
        pairs = kept;
        if (kept.length < all.length) part.edges = { all, free: kept };
      }
      const lgeo = new LineSegmentsGeometry();
      const edge = new LineMaterial({
        color: AMBER.clone().multiplyScalar(dome ? 0.8 : 1),
        linewidth: dome ? 1 : 1.4,
        transparent: true,
        alphaToCoverage: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
      });
      lineMaterials.push(edge);
      const lines = new LineSegments2(lgeo, edge);
      mesh.add(lines);
      part.objects.push(lines);
      part.materials.push({ m: edge as unknown as Part["materials"][number]["m"], opacity: 1, glow: false, line: true });
      part.outline = { mesh, pairs, geo: lgeo, morphs: !!geo.morphAttributes.position?.length, last: "" };
      updateOutline(part.outline, true);
    }
    parts.push(part);
  }

  function updateOutline(ol: NonNullable<Part["outline"]>, force = false) {
    const w = ol.mesh.morphTargetInfluences;
    const sig = w ? w.map((x) => x.toFixed(4)).join(",") : "";
    if (!force && (!ol.morphs || sig === ol.last)) return;
    ol.last = sig;
    const v = new THREE.Vector3();
    let pos: Float32Array;
    if (ol.mid) {
      // each quadruple is one segment, between the midpoints of its two pairs
      pos = new Float32Array((ol.pairs.length / 2) * 3);
      const w2 = new THREE.Vector3();
      for (let k = 0; k < ol.pairs.length / 2; k++) {
        morphed(ol.mesh, ol.pairs[2 * k], v);
        morphed(ol.mesh, ol.pairs[2 * k + 1], w2);
        v.add(w2).multiplyScalar(0.5).toArray(pos, 3 * k);
      }
    } else {
      pos = new Float32Array(ol.pairs.length * 3);
      for (let k = 0; k < ol.pairs.length; k++) morphed(ol.mesh, ol.pairs[k], v).toArray(pos, 3 * k);
    }
    // three.js caches an instanced geometry's draw count at its first render
    // (_maxInstanceCount); when the pairs change (a slit's axis or a plate's glued
    // edges) that cap would cut the new outline short, so clear it.
    const g = ol.geo as LineSegmentsGeometry & { _maxInstanceCount?: number };
    if (pos.length !== g.attributes.instanceStart?.count * 6) g._maxInstanceCount = undefined;
    g.setPositions(pos);
  }

  // The clip, driven by setting its time.
  const clip = gltf.animations.find((c) => c.name === clipName);
  const mixer = new THREE.AnimationMixer(gltf.scene);
  const action = clip ? mixer.clipAction(clip) : null;
  if (action) {
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
  }
  const order = orderMarkers(extras?.markers ?? {}, clip?.duration ?? 0);
  const timeline = createTimeline(order, { reducedMotion: opts.reducedMotion });

  const _cam = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _eye = new THREE.Vector3();
  const _inv = new THREE.Matrix4();
  const apply = (t: number) => {
    if (action) {
      action.time = t;
      mixer.update(0);
    }
    gltf.scene.updateMatrixWorld(true);
    for (const p of parts) {
      let op = 1;
      let inten = 1;
      for (const f of p.fades) {
        if (f.opacity) op *= sampleCurve(f.t, f.opacity, t);
        if (f.intensity) inten *= sampleCurve(f.t, f.intensity, t);
      }
      // A part scaled to nothing (not yet shown) is hidden: its outline is drawn in
      // screen pixels and would otherwise collapse to a visible dot.
      // (getWorldScale reports 1 for a degenerate matrix, so read the axes directly.)
      const e = p.objects[0].matrixWorld.elements;
      const scaled = Math.min(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
      const shown = op > 0.002 && scaled > 1e-4;
      for (const o of p.objects) o.visible = shown;
      if (p.edges && p.outline && shown) {
        const want = scaled < 0.999 ? p.edges.all : p.edges.free;
        if (p.outline.pairs !== want) {
          p.outline.pairs = want;
          updateOutline(p.outline, true);
        }
      }
      for (const m of p.materials) {
        m.m.opacity = m.solid ? m.opacity : m.opacity * op;
        if (!m.line) {
          m.m.transparent = m.m.opacity < 0.999;
          m.m.depthWrite = !m.noDepth && (m.solid || op > 0.98);
        }
        if (m.glow && m.color && m.m.color) m.m.color.copy(m.color).multiplyScalar(inten);
      }
      if (p.gap && shown) {
        const c = p.objects[0] as THREE.Mesh;
        const centre = c.geometry.boundingSphere!.center.clone().applyMatrix4(c.matrixWorld);
        const view = centre.clone().sub(camera.getWorldPosition(_cam));
        const d = Math.max(1e-6, view.length());
        // the gap's width in screen pixels at the slit's distance
        const px = (p.gap.width * renderer.domElement.clientHeight) / (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
        // Seen along its length (its axis more than ~12 degrees off the line of sight), or from
        // so far that the glue is under a pixel: then the joint is one more amber edge. End on
        // and close, it shows the glue.
        const along = px < 1 || _dir.copy(p.gap.dir).transformDirection(c.matrixWorld).cross(view.divideScalar(d)).length() > 0.2;
        // the run on the face toward the camera; the far one shows through where the plates
        // around it taper to nothing (a node's apex)
        let run = p.gap.runs[0];
        if (p.gap.runs.length === 2 && Math.abs(c.matrixWorld.determinant()) > 1e-12) {
          camera.getWorldPosition(_eye).applyMatrix4(_inv.copy(c.matrixWorld).invert());
          const near = nearestRun(c.geometry.attributes.position.array, p.gap.axis, [_eye.x, _eye.y, _eye.z]);
          run = near[0] === p.gap.runs[0][0] && near[1] === p.gap.runs[0][1] ? p.gap.runs[0] : p.gap.runs[1];
        }
        if (along && p.outline && p.gap.along && p.outline.pairs !== run) {
          p.outline.pairs = run;
          updateOutline(p.outline, true);
        }
        if (along !== p.gap.along && p.outline) {
          p.gap.along = along;
          p.outline.pairs = along ? run : p.gap.full;
          p.outline.mid = along;
          // along its length the joint is one more plate edge: amber, as thin as the others;
          // end on, the glue: warm white
          p.gap.edge.linewidth = along ? 1.4 : 2.5;
          p.gap.edge.toneMapped = !along ? false : true;
          p.gap.edge.needsUpdate = true;
          p.gap.edgeEntry.glow = !along;
          if (along) p.gap.edge.color.copy(AMBER);
          updateOutline(p.outline, true);
        }
        const m = p.gap.fill.m;
        m.visible = true;
        if (along) {
          const f = THREE.MathUtils.smoothstep(px, 2.5, 6);
          m.opacity *= f;
          m.visible = f > 0.002;
          m.transparent = m.opacity < 0.999;
          m.depthWrite = !m.transparent;
        }
      }
      if (p.outline) updateOutline(p.outline);
    }
  };

  let raf = 0;
  let paused = false;
  const frame = (now: number) => {
    raf = 0;
    const { time, playing } = timeline.tick(now);
    apply(time);
    composer.render();
    if (playing && !paused) raf = requestAnimationFrame(frame);
  };
  const kick = () => {
    if (!raf && !paused) raf = requestAnimationFrame(frame);
  };

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    const ratio = renderRatio(w, h);
    renderer.setPixelRatio(ratio);
    composer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    bloom.resolution.set(w, h);
    for (const m of lineMaterials) m.resolution.set(w, h);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    kick(); // one frame after every resize, even when idle
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);

  return {
    clips,
    setState(state: AnySceneState, o?: { instant?: boolean }) {
      if (!isGltfState(state)) return; // a device state on a glTF deck: checkSceneRefs reports it
      if (clipName && state.clip !== clipName) return;
      paused = false;
      if (!timeline.request(state.to, performance.now(), o?.instant)) {
        if (import.meta.env.DEV) console.warn(`[deck-scene] unknown marker '${state.to}'`);
      }
      cancelAnimationFrame(raf);
      raf = 0;
      kick(); // at least one frame for every request
    },
    pause() {
      paused = true;
      cancelAnimationFrame(raf);
      raf = 0;
    },
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mixer.stopAllAction();
      composer.dispose();
      renderer.dispose();
    },
  };
}
