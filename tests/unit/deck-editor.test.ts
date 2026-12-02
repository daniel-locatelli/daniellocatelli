import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tempDeck } from "./deck-helpers";
import { deckMiddleware, refuseWorkFiles } from "../../src/integrations/deck-editor";

// The LAN-address rule is tested where it lives, in deck-handler.test.ts ("non-loopback address").
const DECK = "---\nName: T\n---\n\n---\nid: s-0001\nchapter: M\nchapterId: c-mmmm\ntitle: A\n---\n";

let server: Server;
let origin: string;
let port: number;
const ref = tempDeck(DECK);
const text = () => readFileSync(ref.file, "utf8");

before(async () => {
  const mw = deckMiddleware(ref.root);
  // As connect does for `use("/__deck", ...)`: the handler sees the path behind the prefix.
  server = createServer((req, res) => { req.url = req.url!.replace(/^\/__deck/, ""); void mw(req, res); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const url = (p: string) => `${origin}/__deck/teaching/en/t${p}`;
const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url(p), { method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

describe("the /__deck adapter over HTTP", () => {
  test("insert then undo restores the file; the answers carry no-store and nosniff but no CORS", async () => {
    const before = text();
    const ins = await post("/slides", { op: "insert", chapterId: "c-mmmm" });
    assert.equal(ins.status, 200);
    assert.notEqual(text(), before);
    assert.equal(ins.headers.get("cache-control"), "no-store");
    assert.equal(ins.headers.get("x-content-type-options"), "nosniff");
    assert.equal(ins.headers.get("content-type"), "application/json");
    const undo = await post("/undo", {});
    assert.equal(undo.status, 200);
    assert.equal(text(), before);
    for (const r of [ins, undo, await fetch(url(""), { headers: { origin } })]) {
      assert.deepEqual([...r.headers.keys()].filter((k) => k.startsWith("access-control-")), []);
    }
  });

  test("a body over 512 KB gets 413 and the connection is closed", async () => {
    const r = await post("/message", { kind: "deck", text: "x".repeat(600_000) });
    assert.equal(r.status, 413);
    assert.equal(r.headers.get("connection"), "close");
    await r.arrayBuffer();
  });

  test("a refused caller is answered before its body has been sent", async () => {
    const status = await new Promise<number>((ok, fail) => {
      const req = httpRequest(url("/undo"), {
        method: "POST", headers: { origin: "http://evil.example", "content-type": "application/json", "content-length": "1000000" },
      }, (res) => { ok(res.statusCode!); res.resume(); req.destroy(); });
      req.on("error", () => { /* the server closes the connection after answering */ });
      req.write("{"); // the rest never comes
      setTimeout(() => fail(new Error("no answer while the body was unfinished")), 3000).unref();
    });
    assert.equal(status, 403);
  });

  test("a request that is aborted half-way does not stop the server", async () => {
    await new Promise<void>((ok) => {
      const s = connect(port, "127.0.0.1", () => {
        s.write(`POST /__deck/teaching/en/t/undo HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\norigin: ${origin}\r\ncontent-type: application/json\r\ncontent-length: 1000\r\n\r\n{"a"`);
        setTimeout(() => { s.destroy(); ok(); }, 50);
      });
    });
    await new Promise((r) => setTimeout(r, 100));
    const r = await fetch(url(""), { headers: { origin } });
    assert.equal(r.status, 200);
    await r.arrayBuffer();
  });
});

test("a body over 4 MB ends the connection without an answer, and the server goes on", async () => {
  const size = 6 * 1024 * 1024;
  const { answer, sent } = await new Promise<{ answer: string; sent: number }>((ok, fail) => {
    let [answer, sent] = ["", 0];
    const late = setTimeout(() => { s.destroy(); fail(new Error("the connection stayed open")); }, 5000);
    const s = connect(port, "127.0.0.1", () => {
      s.write(`POST /__deck/teaching/en/t/message HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\norigin: ${origin}\r\ncontent-type: application/json\r\ncontent-length: ${size}\r\n\r\n`);
      const chunk = Buffer.alloc(64 * 1024, "x");
      // Never the whole body: without the limit the server would go on waiting for the rest.
      const next = () => { if (sent < size - chunk.length && !s.destroyed) { sent += chunk.length; s.write(chunk, next); } };
      next();
    });
    s.on("data", (d) => { answer += d.toString(); });
    s.on("error", () => { /* reset by the server */ });
    s.on("close", () => { clearTimeout(late); ok({ answer, sent }); });
  });
  assert.equal(answer, "");
  assert.ok(sent > 4 * 1024 * 1024);
  const r = await fetch(url(""), { headers: { origin } });
  assert.equal(r.status, 200);
  await r.arrayBuffer();
});

describe("the runtime folder is not served as files", () => {
  const status = (url: string) => {
    let passed = false;
    const res = { statusCode: 200, end: () => undefined };
    refuseWorkFiles({ url } as IncomingMessage, res as unknown as ServerResponse, () => { passed = true; });
    return passed ? "passed on" : res.statusCode;
  };
  for (const url of [
    "/.deck-work/teaching/en/t/log.jsonl", "/.deck-work", "/.DECK-Work/x", "/%2edeck-work/x", "/.deck%2Dwork/x", "/%252edeck-work/x", "/a/../.deck-work/x",
    "/.deck-work%5Cx", "/@fs/C:/repo/.deck-work/x?raw", "/@fs/C:/repo/.Deck%2dWork/x", "/_image?href=%2F%40fs%2FC%3A%2Frepo%2F.deck-work%2Fx", "/%zz/.deck-work/x",
  ]) test(`403: ${url}`, () => assert.equal(status(url), 403));
  for (const url of ["/", "/__deck/teaching/en/t", "/src/lib/deck/log.ts", "/en/deck-work/", "/%zz"]) {
    test(`passed on: ${url}`, () => assert.equal(status(url), "passed on"));
  }
});
