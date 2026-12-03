import type { AstroIntegration } from "astro";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, join, relative } from "node:path";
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

type Listener = (path: string) => void;
interface Watcher {
  prependListener(event: "change" | "add", listener: Listener): unknown;
  off(event: "change" | "add", listener: Listener): unknown;
  emit(event: "change", path: string): unknown;
}

/**
 * Vite's file watcher reports one change per file in 50 ms and drops the others, the last one too. Two quick writes of a
 * deck (an edit and an agent, say) then left the page at the first. So after each event the deck is read again, and an
 * event is sent only when its text is another one: each event reloads the page. Returns a function that ends it.
 */
export function announceMissedWrites(watcher: Watcher, content: string, delays = [100, 1000]): () => void {
  const timers = new Map<string, NodeJS.Timeout[]>();
  const read = (path: string) => { try { return readFileSync(path, "utf8"); } catch { return null; } }; // deleted, or held by another program
  const clear = (path: string) => { timers.get(path)?.forEach(clearTimeout); timers.delete(path); };
  const check: Listener = (path) => {
    if (basename(path) !== "deck.mdx" || relative(content, path).startsWith("..")) return;
    clear(path);
    const text = read(path);
    timers.set(path, delays.map((ms) => setTimeout(() => {
      const now = read(path);
      if (now !== null && now !== text) watcher.emit("change", path); // comes back here, and the checks start again
    }, ms).unref()));
  };
  // Ahead of Vite and Astro: what they read is then never older than `text`.
  watcher.prependListener("change", check);
  watcher.prependListener("add", check);
  return () => {
    watcher.off("change", check);
    watcher.off("add", check);
    for (const path of [...timers.keys()]) clear(path);
  };
}

/** Dev-only API of the deck editor (docs/slides/AUTHORING.md). Nothing here runs in a build. */
export default function deckEditor(): AstroIntegration {
  return {
    name: "deck-editor",
    hooks: {
      "astro:config:setup": ({ command, config, injectScript, updateConfig }) => {
        if (command !== "dev") return;
        injectScript("page", 'import "/src/lib/deck-editor/main.ts";');
        const root = process.env.DECK_ROOT ?? fileURLToPath(config.root);
        /** By the client environment of each server: in a restart the new server starts before the old one closes. */
        const stopChecks = new WeakMap<object, () => void>();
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
                stopChecks.set(server.environments.client, announceMissedWrites(server.watcher, join(fileURLToPath(config.srcDir), "content")));
              },
              // In dev, Vite calls this when the server closes.
              closeBundle() { stopChecks.get(this.environment)?.(); },
            }],
          },
        });
      },
    },
  };
}
