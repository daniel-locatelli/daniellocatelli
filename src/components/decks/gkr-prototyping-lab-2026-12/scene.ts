import type { SceneDef } from "@/lib/deck-scene/types";

// Daniel's setup for the GKR Prototyping Lab talk. Labels are generic on
// purpose: the brief rules out hostnames and network names on screen.
// 1 scene unit = 10 cm. Table tops are at y = 0.
const M = "/presentations/gkr-prototyping-lab-2026-12/models";

const scene: SceneDef = {
  devices: [
    // Scene 1, work desk (left)
    { id: "thinkpad", label: "work laptop", kind: "laptop", model: `${M}/thinkpad.glb`, size: 3.4, position: [-13.5, 0, 0.6], rotationY: 0.15 },
    { id: "macmini", label: "always-on server", logo: "apple", kind: "mini", model: `${M}/macmini.glb`, size: 2, position: [-7.5, 0, -0.4], rotationY: -0.1 },
    // Scene 2, home table (right); the phone lies on it too
    { id: "phone", label: "phone", kind: "phone", model: `${M}/iphone.glb`, size: 1.6, position: [6.4, 0, 1.4], rotationY: 0.25 },
    { id: "snake", label: "home laptop", kind: "laptop", model: `${M}/razer.glb`, size: 3.6, position: [10.5, 0, 0.6], rotationY: -0.15 },
    { id: "drive1", label: "backups", labelBetween: "drive2", kind: "drive", model: `${M}/drive.glb`, size: 1.1, position: [14.4, 0, -1.1], rotationY: 0.1 },
    { id: "drive2", kind: "drive", model: `${M}/drive.glb`, size: 1.1, position: [17, 0, 1.7], rotationY: -0.1 },
    // Clouds, one row above and behind the tables
    { id: "web", label: "website", kind: "cloud", position: [-16, 7.5, -7] },
    { id: "github", label: "GitHub", kind: "cloud", position: [-8, 8.5, -8] },
    { id: "gitlab", label: "GitLab", kind: "cloud", position: [0, 9, -8.5] },
    { id: "zotero", label: "Zotero", kind: "cloud", position: [8, 8.5, -8] },
    { id: "claude", label: "Claude", kind: "cloud", position: [16, 7.5, -7] },
    // The open web: no object, just a trail off the work desk to the left that ends in "…".
    { id: "internet", label: "…", kind: "point", position: [-18, 3.5, 2.5] },
  ],
  links: [
    { id: "ts-phone", from: "macmini", to: "phone", group: "tailscale" },
    { id: "ts-home", from: "macmini", to: "snake", group: "tailscale" },
    { id: "rc-phone", from: "thinkpad", to: "phone", group: "remote-control" },
    { id: "git-work-github", from: "thinkpad", to: "github", group: "git" },
    { id: "git-work-gitlab", from: "thinkpad", to: "gitlab", group: "git" },
    { id: "git-home-github", from: "snake", to: "github", group: "git" },
    { id: "git-home-gitlab", from: "snake", to: "gitlab", group: "git" },
    { id: "git-mini-github", from: "macmini", to: "github", group: "git" },
    { id: "git-mini-gitlab", from: "macmini", to: "gitlab", group: "git" },
    // The thoughts store pushes from the always-on server to GitLab (same path as git-mini-gitlab, its own group).
    { id: "thoughts-push", from: "macmini", to: "gitlab", group: "thoughts-push" },
    // Every device captures thoughts into the store on the always-on server.
    { id: "thoughts-work", from: "thinkpad", to: "macmini", group: "thoughts-in" },
    { id: "thoughts-home", from: "snake", to: "macmini", group: "thoughts-in" },
    { id: "thoughts-phone", from: "phone", to: "macmini", group: "thoughts-in" },
    { id: "zot-work", from: "thinkpad", to: "zotero", group: "zotero-sync" },
    { id: "zot-home", from: "snake", to: "zotero", group: "zotero-sync" },
    { id: "zot-phone", from: "zotero", to: "phone", group: "zotero-sync" },
    { id: "librarian", from: "macmini", to: "thinkpad", group: "librarian" },
    { id: "lit-search", from: "internet", to: "thinkpad", group: "literature" },
    { id: "backup-1", from: "snake", to: "drive1", group: "backup" },
    { id: "backup-2", from: "snake", to: "drive2", group: "backup" },
    // The website repo: both laptops push to GitHub, which deploys the site.
    { id: "site-work", from: "thinkpad", to: "github", group: "site" },
    { id: "site-home", from: "snake", to: "github", group: "site" },
    { id: "deploy", from: "github", to: "web" },
    // Laptop and Claude talk back and forth: one packet, out and back.
    { id: "agent", from: "thinkpad", to: "claude", pingPong: true },
  ],
  // USB cables on the home table.
  cables: [
    { from: "snake", to: "drive1" },
    { from: "snake", to: "drive2" },
  ],
  // Tables drawn larger than the 140 x 70 cm originals so the devices read as sitting on a big desk.
  tables: [
    { position: [-11, 0, 0.4], width: 17, depth: 9.5 },
    { position: [11, 0, 0.4], width: 17, depth: 9.5 },
  ],
  views: {
    overview: { position: [0, 20, 46], target: [0, 3, -1.5] },
    desk: { position: [-3, 15, 37], target: [-2.5, 4, -2.5] },
    home: { position: [11.5, 10, 22], target: [11.5, 2.2, -0.5] },
    go: { position: [-1, 16, 40], target: [-1, 3.5, 0] },
    clouds: { position: [-4, 15, 36], target: [-4, 5, -4] },
    // Cover: the overview's angle, pulled back and shifted so the setup sits small in the lower right
    // (x tuned so the right table stays in frame at 16:10 full screen).
    cover: { position: [-10.1, 33.1, 66.2], target: [-10.1, 8.2, -3.4] },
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
