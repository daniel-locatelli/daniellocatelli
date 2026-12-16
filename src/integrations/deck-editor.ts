import type { AstroIntegration } from "astro";
import type { Plugin } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { handleDeck, refuseCaller, type DeckResponse } from "../lib/deck/handler";

/** Room for 64 KB of text after JSON escaping. */
const MAX_BODY = 512 * 1024;
/** A body over MAX_BODY is read (not kept) so the client can see the 413, but never past this. */
const MAX_DRAIN = 4 * 1024 * 1024;

/** The body, or null when it is over MAX_BODY. Rejects when the client leaves or sends more than MAX_DRAIN (then the request is destroyed). */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
      else if (size > MAX_DRAIN) { req.destroy(); reject(new Error("request too large")); }
    });
    req.on("end", () => resolve(size > MAX_BODY ? null : Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
    req.on("close", () => reject(new Error("request aborted"))); // after "end" this changes nothing
  });
}

const tooLarge: DeckResponse = { status: 413, json: { error: { code: "too-large", message: "request too large" } } };

/** The `/__deck` middleware: the adapter between node's http and `handleDeck`. `req.url` is the path behind `/__deck`. */
export function deckMiddleware(root: string) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const request = { method: req.method ?? "GET", path: req.url ?? "/", headers: req.headers, remote: req.socket.remoteAddress };
    // A caller refused on its address or headers is answered without reading what it sends.
    let out = refuseCaller(request);
    let close = out !== null;
    if (!out) {
      try {
        const body = await readBody(req);
        close = body === null;
        out = body === null ? tooLarge : await handleDeck(root, { ...request, body });
      } catch (e) {
        close = true;
        out = { status: 500, json: { error: { code: "internal", message: (e as Error).message } } };
      }
    }
    res.statusCode = out.status;
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    if (close) res.setHeader("connection", "close"); // the connection may hold an unread body: end it after the answer
    res.end(JSON.stringify(out.json));
  };
}

/**
 * Vite serves every file of the site root, so also the log and the deck copies in .deck-work, to whoever reaches the dev
 * server. Refuses any URL that names the folder, in the query too (`/_image?href=`). Not done with `server.fs.deny`:
 * setting that replaces Vite's own list.
 */
export function refuseWorkFiles(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  let url = req.url ?? "/";
  // Decoded until nothing changes; escapes that are not ASCII cannot be part of the name.
  for (let was = ""; was !== url;) {
    was = url;
    url = url.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  if (!/\.deck-work/i.test(url)) return next();
  res.statusCode = 403;
  res.end();
}

/** Writer plugins already stripped (the config may be resolved more than once, by this or another plugin instance). */
const handled = new WeakSet<object>();

/**
 * For a build that holds draft decks (`pnpm deck:present`). Every build points `wrangler deploy` at its own output
 * (.wrangler/deploy/config.json); this one must never be what gets deployed, so the hook that writes the pointer goes.
 * Limit: `vite-plugin-cloudflare:config` also writes a pointer, in `buildApp`, when the build is assets-only
 * (`output: "static"`). This does not stop that one; the check after the build in deck-present.ts does.
 */
export function noDeployPointer(): Plugin {
  return {
    name: "deck-present-no-deploy-pointer",
    apply: "build",
    configResolved(config) {
      const writer = config.plugins.find((p) => p.name === "vite-plugin-cloudflare:output-config");
      if (writer && handled.has(writer)) return; // the same config resolved again
      if (!writer || typeof (writer as { writeBundle?: unknown }).writeBundle !== "function") {
        throw new Error("deck:present: cannot find the hook that writes the deploy pointer; a build with drafts is not safe");
      }
      delete (writer as { writeBundle?: unknown }).writeBundle;
      handled.add(writer);
    },
  };
}

/** Drafts may only be built into dist-present at the project root. The error text, or null when the build is fine. */
export function presentBuildProblem(command: string, includeDrafts: string | undefined, outDir: URL, root: URL): string | null {
  if (command !== "build" || includeDrafts !== "1") return null;
  const want = new URL("dist-present/", root).href;
  const got = outDir.href.endsWith("/") ? outDir.href : `${outDir.href}/`;
  return got === want ? null : `DECK_INCLUDE_DRAFTS=1 builds drafts and may only go into dist-present/ at the project root, not ${outDir.href}`;
}

/** Dev-only API of the deck editor (docs/slides/AUTHORING.md). The API does not run in a build; a present build only drops the deploy pointer. */
export default function deckEditor(): AstroIntegration {
  return {
    name: "deck-editor",
    hooks: {
      "astro:config:setup": ({ command, config, updateConfig }) => {
        const problem = presentBuildProblem(command, process.env.DECK_INCLUDE_DRAFTS, config.outDir, config.root);
        if (problem) throw new Error(problem);
        if (command === "build" && process.env.DECK_INCLUDE_DRAFTS === "1") updateConfig({ vite: { plugins: [noDeployPointer()] } });
        if (command !== "dev") return;
        // The editor UI is imported by src/layouts/Slides.astro in dev (not injectScript("page"), which dev reloads dropped).
        const root = process.env.DECK_ROOT ?? fileURLToPath(config.root);
        updateConfig({
          vite: {
            // Vite adds CORS headers (and answers preflights) for localhost origins before any plugin runs, and the
            // editor wants none. The only switch is this one, so it applies to the whole dev server.
            // The edit log, snapshots and lock live in .deck-work; a write there is no reason to reload the page.
            server: { cors: false, watch: { ignored: ["**/.deck-work/**"] } },
            plugins: [{
              name: "deck-editor-api",
              apply: "serve",
              // Observed: without this, /__deck answered with Astro's 404 page, so Astro's own dev middleware ran before ours.
              enforce: "pre",
              configureServer(server) {
                server.middlewares.use(refuseWorkFiles);
                server.middlewares.use("/__deck", deckMiddleware(root));
              },
            }],
          },
        });
      },
    },
  };
}
