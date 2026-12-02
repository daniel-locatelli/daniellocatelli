import { expect, test } from "@playwright/test";

test.skip(!!process.env.PW_BASE_URL, "dev server only");

test("the deck API answers in dev and refuses foreign origins", async ({ request, baseURL }) => {
  const ok = await request.get("/__deck/teaching/en/_demo");
  expect(ok.status()).toBe(200);
  expect((await ok.json()).state.chapters.length).toBeGreaterThan(0);

  const evil = await request.post("/__deck/teaching/en/_demo/undo", { data: {}, headers: { origin: "http://evil.example" } });
  expect(evil.status()).toBe(403);

  const big = await request.post("/__deck/teaching/en/_demo/message", {
    data: { kind: "deck", text: "x".repeat(600_000) }, headers: { origin: new URL(baseURL!).origin },
  });
  expect(big.status()).toBe(413);
});

test("no CORS headers on /__deck, not even for another local port or a preflight", async ({ request }) => {
  const get = await request.get("/__deck/teaching/en/_demo", { headers: { origin: "http://localhost:9999" } });
  expect(Object.keys(get.headers()).filter((h) => h.startsWith("access-control-"))).toEqual([]);

  const preflight = await request.fetch("/__deck/teaching/en/_demo/undo", {
    method: "OPTIONS", headers: { origin: "http://localhost:9999", "access-control-request-method": "POST" },
  });
  expect(preflight.headers()["access-control-allow-origin"]).toBeUndefined();
});
