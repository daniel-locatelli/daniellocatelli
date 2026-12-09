import type { SceneDef } from "@/lib/deck-scene/types";

// Daniel's setup for the GKR Prototyping Lab talk. Labels are generic on
// purpose: the brief rules out hostnames and network names on screen.
// 1 scene unit = 10 cm. Table tops are at y = 0.
const M = "/presentations/gkr-prototyping-lab-2026-12/models";

const scene: SceneDef = {
  devices: [
    // Scene 1, work desk (left)
    { id: "thinkpad", label: "work laptop", kind: "laptop", model: `${M}/thinkpad.glb`, size: 3.4, position: [-13.5, 0, 0.6], rotationY: 0.15 },
    { id: "macmini", label: "Mac mini", kind: "mini", model: `${M}/macmini.glb`, size: 2, position: [-7.5, 0, -0.4], rotationY: -0.1 },
    // Scene 2, home table (right); the phone lies on it too
    { id: "phone", label: "phone", kind: "phone", model: `${M}/iphone.glb`, size: 1.6, position: [6.4, 0, 1.4], rotationY: 0.25 },
    { id: "snake", label: "home laptop", kind: "laptop", model: `${M}/razer.glb`, size: 3.6, position: [10.5, 0, 0.6], rotationY: -0.15 },
    { id: "drive1", label: "backup 1", kind: "drive", model: `${M}/drive.glb`, size: 1.1, position: [14.4, 0, -1.1], rotationY: 0.1 },
    { id: "drive2", label: "backup 2", kind: "drive", model: `${M}/drive.glb`, size: 1.1, position: [17, 0, 1.7], rotationY: -0.1 },
    // Clouds, one row above and behind the tables
    { id: "web", label: "website", kind: "cloud", position: [-16, 7.5, -7] },
    { id: "github", label: "GitHub", kind: "cloud", position: [-8, 8.5, -8] },
    { id: "gitlab", label: "GitLab", kind: "cloud", position: [0, 9, -8.5] },
    { id: "zotero", label: "Zotero", kind: "cloud", position: [8, 8.5, -8] },
    { id: "claude", label: "Claude", kind: "cloud", position: [16, 7.5, -7] },
  ],
  links: [
    { id: "ts-phone", from: "macmini", to: "phone", group: "tailscale", label: "Tailscale" },
    { id: "ts-home", from: "macmini", to: "snake", group: "tailscale" },
    { id: "rc-phone", from: "thinkpad", to: "phone", group: "remote-control", label: "Remote Control" },
    { id: "git-work-github", from: "thinkpad", to: "github", group: "git" },
    { id: "git-work-gitlab", from: "thinkpad", to: "gitlab", group: "git" },
    { id: "git-home-github", from: "snake", to: "github", group: "git" },
    { id: "git-home-gitlab", from: "snake", to: "gitlab", group: "git" },
    { id: "zot-work", from: "thinkpad", to: "zotero", group: "zotero-sync", label: "Zotero sync" },
    { id: "zot-home", from: "snake", to: "zotero", group: "zotero-sync" },
    { id: "backup-1", from: "snake", to: "drive1", group: "backup" },
    { id: "backup-2", from: "snake", to: "drive2", group: "backup" },
    { id: "deploy", from: "github", to: "web", label: "deploy" },
    { id: "agent", from: "thinkpad", to: "claude", label: "Claude Code" },
  ],
  // USB cables on the home table.
  cables: [
    { from: "snake", to: "drive1" },
    { from: "snake", to: "drive2" },
  ],
  // Real proportions: 140 x 70 cm tables, 72 cm high.
  tables: [
    { position: [-11, 0, 0], width: 14, depth: 7 },
    { position: [11, 0, 0], width: 14, depth: 7 },
  ],
  views: {
    overview: { position: [0, 20, 46], target: [0, 3, -1.5] },
    desk: { position: [-3, 14, 33], target: [-2.5, 3.5, -2.5] },
    home: { position: [11.5, 10, 22], target: [11.5, 2.2, -0.5] },
    go: { position: [-1, 15, 36], target: [-1, 2.5, 0] },
    clouds: { position: [-4, 15, 36], target: [-4, 5, -4] },
  },
  credits: [
    '"Lenovo ThinkPad T460 low poly" by zaza, CC BY 4.0, https://sketchfab.com/3d-models/lenovo-thinkpad-t460-low-poly-97f19154d91941a3bcdbc0cf7126b11c',
    '"Apple Mac Mini M1" by DatSketch, CC BY 4.0, https://sketchfab.com/3d-models/apple-mac-mini-m1-79f1f864089d423fb06d220fe2085c71',
    '"Razer Blade 15 Laptop" by Htwest, CC BY 4.0, https://sketchfab.com/3d-models/razer-blade-15-laptop-2632f15a632c4e65b5e8338c27a6d2de',
    '"External hard drive 4k" by holykadylo, CC BY 4.0, https://sketchfab.com/3d-models/external-hard-drive-4k-f8de4975c0f54c1a97203c6a674f6a39',
    '"Iphone 14 Pro" by Tycho Magnetic Anomoly, CC BY 4.0, https://sketchfab.com/3d-models/iphone-14-pro-9eb757e57f8744748e286f4078367fec',
  ],
};

export default scene;
