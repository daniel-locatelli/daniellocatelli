import type { AstroIntegration } from "astro";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { handleDeck, type DeckResponse } from "../lib/deck/handler";

/** Room for 64 KB of text after JSON escaping. */
const MAX_BODY = 512 * 1024;

/** The body, or null when it is too large (the rest is drained, not kept). */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
    req.on("end", () => resolve(size > MAX_BODY ? null : Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
    req.on("close", () => reject(new Error("request aborted"))); // after "end" this changes nothing
  });
}

/** Dev-only API of the deck editor (docs/slides/AUTHORING.md). Nothing here runs in a build. */
export default function deckEditor(): AstroIntegration {
  return {
    name: "deck-editor",
    hooks: {
      "astro:config:setup": ({ command, config, updateConfig }) => {
        if (command !== "dev") return;
        const root = process.env.DECK_ROOT ?? fileURLToPath(config.root);
        updateConfig({
          vite: {
            // The edit log, snapshots and lock live in .deck-work; a write there is no reason to reload the page.
            // Vite adds CORS headers (and answers preflights) for localhost origins before any plugin runs; the editor wants none.
            server: { cors: false, watch: { ignored: ["**/.deck-work/**"] } },
            plugins: [{
              name: "deck-editor-api",
              apply: "serve",
              enforce: "pre", // Astro answers every path (with its 404 page) from its own middleware, so ours must be added first.
              configureServer(server) {
                server.middlewares.use("/__deck", async (req: IncomingMessage, res: ServerResponse) => {
                  let out: DeckResponse;
                  try {
                    const body = await readBody(req);
                    out = body === null
                      ? { status: 413, json: { error: { code: "too-large", message: "request too large" } } }
                      : await handleDeck(root, { method: req.method ?? "GET", path: req.url ?? "/", headers: req.headers, remote: req.socket.remoteAddress, body });
                  } catch (e) {
                    out = { status: 500, json: { error: { code: "internal", message: (e as Error).message } } };
                  }
                  res.statusCode = out.status;
                  res.setHeader("content-type", "application/json");
                  res.setHeader("cache-control", "no-store");
                  res.setHeader("x-content-type-options", "nosniff");
                  res.end(JSON.stringify(out.json));
                });
              },
            }],
          },
        });
      },
    },
  };
}
