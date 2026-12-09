export type Vec3 = [number, number, number];

/** Stand-in shape, used until (or instead of) the device's model loads. */
export type DeviceKind = "laptop" | "mini" | "drive" | "phone" | "cloud";

export interface SceneDevice {
  id: string;
  /** Generic on-screen name; never a hostname. */
  label: string;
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
}

export interface SceneLink {
  id: string;
  from: string;
  to: string;
  /** Slides may light a whole group by naming it in `links`. */
  group?: string;
  label?: string;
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
