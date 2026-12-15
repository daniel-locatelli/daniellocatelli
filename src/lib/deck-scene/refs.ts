import type { AnySceneState, DeckSceneDef, SceneDef, SceneState, SceneView } from "./types";
import { isGltfDef, isGltfState } from "./types";
import type { ClipExtras } from "./gltf-markers";

export function parseSceneAttr(raw: string | null | undefined): AnySceneState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || typeof v !== "object") return null;
    if (typeof v.view === "string") return v as unknown as SceneState;
    if (typeof v.clip === "string" && typeof v.to === "string") return v as unknown as AnySceneState;
    return null;
  } catch {
    return null;
  }
}

export function resolveState(
  def: SceneDef,
  state: SceneState,
): { view: SceneView | undefined; lit: Set<string>; links: Set<string> } {
  const lit =
    state.lit === "all"
      ? new Set(def.devices.map((d) => d.id))
      : new Set(state.lit ?? []);
  let links: Set<string>;
  if (state.links === "all") {
    links = new Set(def.links.map((l) => l.id));
  } else {
    const names = new Set(state.links ?? []);
    links = new Set(
      def.links
        .filter((l) => names.has(l.id) || (l.group !== undefined && names.has(l.group)))
        .map((l) => l.id),
    );
  }
  return { view: def.views[state.view], lit, links };
}

/**
 * Problems with a deck's scene and the slides that name its states. For a
 * glTF deck, pass the clips read from its .glb (`glbClips`); without them only
 * the pairing of slide shape and deck kind is checked.
 */
export function checkSceneRefs(
  def: DeckSceneDef,
  states: { slide: string; scene: AnySceneState }[],
  clips?: Record<string, ClipExtras>,
): string[] {
  const kind = isGltfDef(def) ? "glTF" : "device";
  const issues: string[] = [];
  for (const { slide, scene } of states) {
    if (isGltfState(scene) !== isGltfDef(def)) {
      issues.push(
        `${slide}: a ${isGltfState(scene) ? "glTF (clip, to)" : "device (view, lit, links)"} scene on a ${kind} deck`,
      );
    }
  }
  if (isGltfDef(def)) {
    if (!clips) return issues;
    for (const [name, c] of Object.entries(clips)) for (const e of c.errors) issues.push(`${def.src}: clip '${name}': ${e}`);
    for (const { slide, scene } of states) {
      if (!isGltfState(scene)) continue;
      const clip = clips[scene.clip];
      if (!clip) issues.push(`${slide}: unknown clip '${scene.clip}'`);
      else if (!(scene.to in clip.markers)) issues.push(`${slide}: unknown marker '${scene.to}' on clip '${scene.clip}'`);
    }
    return issues;
  }
  return issues.concat(checkDeviceRefs(def, states.filter((s) => !isGltfState(s.scene)) as { slide: string; scene: SceneState }[]));
}

function checkDeviceRefs(
  def: SceneDef,
  states: { slide: string; scene: SceneState }[],
): string[] {
  const issues: string[] = [];
  const deviceIds = new Set<string>();
  for (const d of def.devices) {
    if (deviceIds.has(d.id)) issues.push(`scene.ts: duplicate device id '${d.id}'`);
    deviceIds.add(d.id);
  }
  const linkNames = new Set<string>();
  const linkIds = new Set<string>();
  for (const l of def.links) {
    if (linkIds.has(l.id)) issues.push(`scene.ts: duplicate link id '${l.id}'`);
    linkIds.add(l.id);
    linkNames.add(l.id);
    if (l.group) linkNames.add(l.group);
    for (const end of [l.from, l.to]) {
      if (!deviceIds.has(end)) issues.push(`scene.ts: link '${l.id}' ends at unknown device '${end}'`);
    }
  }
  for (const c of def.cables ?? []) {
    for (const end of [c.from, c.to]) {
      if (!deviceIds.has(end)) issues.push(`scene.ts: cable '${c.from}-${c.to}' ends at unknown device '${end}'`);
    }
  }
  for (const { slide, scene } of states) {
    if (!def.views[scene.view]) issues.push(`${slide}: unknown view '${scene.view}'`);
    if (Array.isArray(scene.lit)) {
      for (const id of scene.lit) {
        if (!deviceIds.has(id)) issues.push(`${slide}: unknown device '${id}'`);
      }
    }
    if (Array.isArray(scene.links)) {
      for (const id of scene.links) {
        if (!linkNames.has(id)) issues.push(`${slide}: unknown link '${id}'`);
      }
    }
  }
  return issues;
}
