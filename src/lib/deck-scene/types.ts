export type Vec3 = [number, number, number];

/** Stand-in shape, used until (or instead of) the device's model loads. */
/** `point` draws nothing: an open end for a link (its label, e.g. "…", marks where it goes). */
export type DeviceKind = "laptop" | "mini" | "drive" | "phone" | "cloud" | "point";

export interface SceneDevice {
  id: string;
  /** Generic on-screen name; never a hostname. Leave out for a device another one's label covers (the second drive). */
  label?: string;
  kind: DeviceKind;
  position: Vec3;
  /** Rotation about the vertical axis, radians. */
  rotationY?: number;
  /** URL of a GLB under /public; the stand-in shape is used if it fails to load. */
  model?: string;
  /** Longest dimension of the model in scene units (1 unit = 10 cm). */
  size?: number;
  /** Extra rotation applied to the model before fitting, radians (fixes exports
   *  that lie on their back or face away). */
  modelRotation?: Vec3;
  /** Put the label midway between this device and another one (a label shared by two drives). */
  labelBetween?: string;
  /** A logo drawn flat on the device's top, in its edge colour. */
  logo?: "apple";
}

export interface SceneLink {
  id: string;
  from: string;
  to: string;
  /** Slides may light a whole group by naming it in `links`. */
  group?: string;
  label?: string;
  /**
   * One packet bouncing between the two devices, out and back (a request and
   * its answer), in place of the stream of packets flowing from `from` to `to`.
   */
  pingPong?: boolean;
}

/**
 * A physical cable lying on the table between two devices, drawn from the
 * side of `from` nearest `to`. It lights when both its devices are lit.
 */
export interface SceneCable {
  from: string;
  to: string;
}

export interface SceneView {
  position: Vec3;
  target: Vec3;
}

/** A plain table: top surface at `position.y`, centred on `position`. */
export interface SceneTable {
  position: Vec3;
  width: number;
  depth: number;
  /** Leg length below the top; default 7.2 (72 cm at 1 unit = 10 cm). */
  height?: number;
}

export interface SceneDef {
  devices: SceneDevice[];
  links: SceneLink[];
  views: Record<string, SceneView>;
  tables?: SceneTable[];
  cables?: SceneCable[];
  /** Credit lines for third-party models (CC BY); show them on a scene slide. */
  credits?: string[];
}

export interface SceneState {
  view: string;
  lit?: string[] | "all";
  links?: string[] | "all";
}

/**
 * A deck whose scene is one baked .glb: slides name a marker on a clip
 * (`scene: { clip: main, to: folded }`). See
 * docs/superpowers/specs/2026-12-15-deck-gltf-scene-design.md.
 */
export interface GltfSceneDef {
  kind: "gltf";
  /** URL under /public, e.g. /presentations/<deck>/scene.glb. */
  src: string;
}

export interface GltfSceneState {
  clip: string;
  to: string;
}

/** What a deck's scene.ts exports. */
export type DeckSceneDef = SceneDef | GltfSceneDef;
/** What a slide's `scene:` holds, for either kind of deck. */
export type AnySceneState = SceneState | GltfSceneState;

export const isGltfDef = (d: DeckSceneDef): d is GltfSceneDef => (d as GltfSceneDef).kind === "gltf";
export const isGltfState = (s: AnySceneState): s is GltfSceneState =>
  typeof (s as GltfSceneState).clip === "string";
