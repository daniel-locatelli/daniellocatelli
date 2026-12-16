import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { AnySceneState, SceneDef } from "./types";
import { isGltfState } from "./types";
import { resolveState } from "./refs";
import {
  addEdges,
  buildLogo,
  buildCable,
  buildStandIn,
  buildTable,
  fitModel,
  linkCurve,
  makeEdgeMaterial,
  makeLinkMaterial,
  makeShell,
} from "./builders";

export interface SceneHandle {
  setState(state: AnySceneState, opts?: { instant?: boolean }): void;
  /** Stop rendering while no slide shows the scene; the next setState resumes. */
  pause(): void;
  destroy(): void;
}

const GREEN = new THREE.Color(0x4ade80);
// Edge colours: dim is a faint trace; lit goes above the bloom threshold.
const EDGE_DIM = GREEN.clone().multiplyScalar(0.16);
const EDGE_LIT = GREEN.clone().multiplyScalar(1.3);
const SHELL_DIM = new THREE.Color(0x090b0a);
const SHELL_LIT = new THREE.Color(0x141917);
const BG = 0x000000;
const DURATION = 900;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

interface Item {
  k: number; // 0 dim .. 1 lit, the displayed value
  label?: HTMLElement;
  anchor: THREE.Vector3;
  /** Where the label sits, when not over `anchor`. */
  labelAnchor?: THREE.Vector3;
  /** A `point` device: its label continues the link that ends there, instead of floating above. */
  atEnd?: boolean;
}
interface DeviceItem extends Item {
  shell: THREE.MeshStandardMaterial;
  edge: LineMaterial;
}
interface CableItem {
  from: string;
  to: string;
  material: LineMaterial;
}
interface LinkItem extends Item {
  material: THREE.ShaderMaterial;
  /** Fully drawn on the last frame: its packets are already travelling. */
  flowing: boolean;
}

/** About a 1080p screen rendered at 1.25x: what the scene was tuned to hold at full frame rate. */
const PIXEL_BUDGET = 1920 * 1080 * 1.25 * 1.25;

/**
 * Render scale for a canvas of w x h CSS pixels: 1.25x the device pixels (at most 2x), lowered
 * until the frame fits PIXEL_BUDGET, but never below 1x (below that the edges blur). A 1440p
 * or 4K screen otherwise rendered 2 to 4 times the pixels, with bloom on top, and the
 * animation stuttered.
 */
export function renderRatio(w: number, h: number, dpr = window.devicePixelRatio): number {
  const want = Math.min(Math.max(dpr, 1) * 1.25, 2);
  const fit = Math.sqrt(PIXEL_BUDGET / Math.max(1, w * h));
  return Math.max(1, Math.min(want, fit));
}

async function loadModel(loader: GLTFLoader, url: string): Promise<THREE.Object3D | null> {
  try {
    const gltf = await loader.loadAsync(url);
    return gltf.scene;
  } catch (err) {
    console.warn(`[deck-scene] model ${url} did not load; using the stand-in`, err);
    return null;
  }
}

export async function mountScene(
  container: HTMLElement,
  def: SceneDef,
  opts: { reducedMotion: boolean },
): Promise<SceneHandle> {
  const canvas = container.querySelector("canvas")!;
  const labelsEl = container.querySelector<HTMLElement>(".deck-scene-labels")!;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  // Render 1.25x the screen's pixels and let the browser scale down: the many
  // fine edges (keys, fillets) stair-step at 1x even with MSAA. More than this
  // (with 8x MSAA) dropped frames and made the link packets jump.
  // The ratio is set per size in resize(): on a large or high-DPI screen the
  // pixel count is capped (see renderRatio), or the frame rate drops.
  renderer.setClearColor(BG, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 300);
  const target = new THREE.Vector3();

  // Soft light: a cool sky/ground fill plus one shadow-casting key light.
  scene.add(new THREE.HemisphereLight(0xdfe9e3, 0x0b0d0c, 0.5));
  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(-12, 30, 22);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 6;
  key.shadow.bias = -0.0005;
  Object.assign(key.shadow.camera, { left: -28, right: 28, top: 20, bottom: -20, near: 1, far: 90 });
  scene.add(key);

  for (const t of def.tables ?? []) scene.add(buildTable(t));

  // The composer renders off-screen, where the canvas's own antialias does not
  // apply: give its target 4x MSAA, or every edge and ribbon is jagged.
  const composer = new EffectComposer(
    renderer,
    new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }),
  );
  composer.addPass(new RenderPass(scene, camera));
  // Only lit edges, link heads and packets pass the threshold.
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.22, 0.15, 0.85);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const makeLabel = (text: string, cls: string) => {
    const el = document.createElement("div");
    el.className = `deck-scene-label ${cls}`;
    el.textContent = text;
    labelsEl.appendChild(el);
    return el;
  };

  // Devices: models where available, stand-ins otherwise. Links need each
  // device's height, so all models load before links are built.
  const loader = new GLTFLoader();
  const devices = new Map<string, DeviceItem>();
  const objects = new Map<string, THREE.Object3D>();
  await Promise.all(
    def.devices.map(async (d) => {
      const shell = makeShell();
      const edge = makeEdgeMaterial();
      let object: THREE.Object3D | null = null;
      if (d.model) {
        const loaded = await loadModel(loader, d.model);
        if (loaded) object = fitModel(loaded, shell, d.size ?? 2, d.modelRotation);
      }
      object ??= buildStandIn(d.kind, shell);
      addEdges(object, edge);
      object.position.set(...d.position);
      object.rotation.y = d.rotationY ?? 0;
      scene.add(object);
      object.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(object);
      objects.set(d.id, object);
      if (d.logo) {
        // On the top face, centred, a quarter of the device's footprint across.
        const logo = buildLogo(d.logo, edge, Math.min(box.max.x - box.min.x, box.max.z - box.min.z) * 0.25);
        logo.position.set((box.min.x + box.max.x) / 2, box.max.y + 0.004, (box.min.z + box.max.z) / 2);
        logo.rotation.y = d.rotationY ?? 0;
        scene.add(logo);
      }
      const anchor = new THREE.Vector3(d.position[0], box.max.y, d.position[2]);
      if (d.kind === "cloud" || d.kind === "point") anchor.y = d.position[1];
      devices.set(d.id, { k: 0, shell, edge, anchor, atEnd: d.kind === "point", label: d.label ? makeLabel(d.label, "is-device") : undefined });
    }),
  );
  for (const d of def.devices) {
    const self = devices.get(d.id);
    const other = d.labelBetween ? devices.get(d.labelBetween) : undefined;
    // Midway, and lower than a single device's label: it names the pair, not either one.
    if (self && other) self.labelAnchor = self.anchor.clone().lerp(other.anchor, 0.5).setY(Math.max(self.anchor.y, other.anchor.y) - 0.5);
  }

  const links = new Map<string, LinkItem>();
  for (const l of def.links) {
    const a = devices.get(l.from);
    const b = devices.get(l.to);
    if (!a || !b) continue;
    const curve = linkCurve(a.anchor, b.anchor);
    const material = makeLinkMaterial(GREEN.clone(), l.pingPong);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 128, 0.022, 6, false), material);
    tube.renderOrder = 2;
    scene.add(tube);
    links.set(l.id, {
      k: 0,
      flowing: false,
      material,
      anchor: curve.getPoint(0.5),
      label: l.label ? makeLabel(l.label, "is-link") : undefined,
    });
  }

  const cables: CableItem[] = [];
  for (const c of def.cables ?? []) {
    const a = objects.get(c.from);
    const b = objects.get(c.to);
    if (!a || !b) continue;
    const material = makeEdgeMaterial(1.6);
    scene.add(buildCable(a, b, material));
    cables.push({ from: c.from, to: c.to, material });
  }

  // --- state and tween --------------------------------------------------
  let from = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), dev: new Map<string, number>(), lnk: new Map<string, number>() };
  let to = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), dev: new Map<string, number>(), lnk: new Map<string, number>() };
  let tweenStart = -1;
  let raf = 0;
  let anyLitLink = false;
  // Link labels only when the slide names its links; with "all" they crowd.
  let linkLabels = true;

  const apply = (t: number) => {
    camera.position.lerpVectors(from.pos, to.pos, t);
    target.lerpVectors(from.tgt, to.tgt, t);
    camera.lookAt(target);
    for (const [id, d] of devices) {
      d.k = THREE.MathUtils.lerp(from.dev.get(id) ?? 0, to.dev.get(id) ?? 0, t);
      d.shell.color.copy(SHELL_DIM).lerp(SHELL_LIT, d.k);
      d.edge.color.copy(EDGE_DIM).lerp(EDGE_LIT, d.k);
      d.label?.classList.toggle("is-lit", d.k > 0.5);
    }
    for (const c of cables) {
      // A cable lights with the dimmer of its two devices.
      const k = Math.min(devices.get(c.from)!.k, devices.get(c.to)!.k);
      c.material.color.copy(EDGE_DIM).lerp(EDGE_LIT, k);
    }
    for (const [id, l] of links) {
      l.k = THREE.MathUtils.lerp(from.lnk.get(id) ?? 0, to.lnk.get(id) ?? 0, t);
      // The ribbon grows from its source as the link lights up.
      l.material.uniforms.uDraw.value = l.k;
      l.label?.classList.toggle("is-lit", linkLabels && l.k > 0.5);
    }
  };

  const projectLabels = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    const v = new THREE.Vector3();
    const place = (item: Item, lift: number) => {
      if (!item.label) return;
      v.copy(item.labelAnchor ?? item.anchor);
      if (!item.atEnd) v.y += lift;
      v.project(camera);
      const x = ((v.x + 1) / 2) * w;
      const y = ((1 - v.y) / 2) * h;
      // An open end's label sits on the end itself, just past it to the left (the only open end leaves the desk leftwards); -80% puts the dots, which sit on the baseline, level with it.
      item.label.style.transform = item.atEnd ? `translate(-100%, -80%) translate(${x - 1}px, ${y}px)` : `translate(-50%, -100%) translate(${x}px, ${y}px)`;
    };
    for (const d of devices.values()) place(d, 0.9);
    for (const l of links.values()) place(l, 0.25);
  };

  const renderOnce = (now: number) => {
    const time = opts.reducedMotion ? 0.3 : now / 1000;
    for (const l of links.values()) {
      const u = l.material.uniforms;
      u.uTime.value = time;
      // Restart a link's packet clock each time it finishes drawing; with
      // reduced motion the whole packet train shows at once, standing still.
      const drawn = u.uDraw.value >= 0.999;
      if (drawn && !l.flowing) u.uStart.value = opts.reducedMotion ? -100 : time;
      l.flowing = drawn;
    }
    composer.render();
    projectLabels();
  };

  const frame = (now: number) => {
    raf = 0;
    let tweening = false;
    if (tweenStart >= 0) {
      const t = Math.min(1, (now - tweenStart) / DURATION);
      apply(ease(t));
      tweening = t < 1;
      if (!tweening) tweenStart = -1;
    }
    renderOnce(now);
    if (tweening || (anyLitLink && !opts.reducedMotion)) raf = requestAnimationFrame(frame);
  };
  let paused = false;
  const kick = () => {
    if (!raf && !paused) raf = requestAnimationFrame(frame);
  };

  const snapshot = () => ({
    pos: camera.position.clone(),
    tgt: target.clone(),
    dev: new Map([...devices].map(([id, d]) => [id, d.k])),
    lnk: new Map([...links].map(([id, l]) => [id, l.k])),
  });

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    const ratio = renderRatio(w, h);
    renderer.setPixelRatio(ratio);
    composer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    bloom.resolution.set(w, h);
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m instanceof LineMaterial) m.resolution.set(w, h);
    });
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    renderOnce(performance.now());
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);

  let first = true;
  return {
    setState(state, o) {
      if (isGltfState(state)) return; // a glTF state on a device deck: checkSceneRefs reports it
      const r = resolveState(def, state);
      if (!r.view) return;
      paused = false;
      from = snapshot(); // a running tween is replaced from the displayed values
      to = {
        pos: new THREE.Vector3(...r.view.position),
        tgt: new THREE.Vector3(...r.view.target),
        dev: new Map([...devices.keys()].map((id) => [id, r.lit.has(id) ? 1 : 0])),
        lnk: new Map([...links.keys()].map((id) => [id, r.links.has(id) ? 1 : 0])),
      };
      anyLitLink = r.links.size > 0;
      linkLabels = state.links !== "all";
      if (o?.instant || first || opts.reducedMotion) {
        first = false;
        tweenStart = -1;
        apply(1);
        resize();
        kick();
        return;
      }
      tweenStart = performance.now();
      kick();
    },
    pause() {
      // The canvas fades out over 0.5 s; let it fade, then stop drawing.
      paused = true;
      cancelAnimationFrame(raf);
      raf = 0;
    },
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      composer.dispose();
      renderer.dispose();
    },
  };
}
