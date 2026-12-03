import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PW_DECK_PORT) || 4377;

/** Browser tests of the dev-only deck editor. They write to one git-ignored deck, so they run one at a time. */
export default defineConfig({
  testDir: "./tests/deck-editor",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL: `http://localhost:${port}` },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 720 } } }],
  webServer: { command: `node tests/deck-editor/serve.mjs ${port}`, url: `http://localhost:${port}/teaching/_e2e-editor/deck/`, timeout: 120_000, reuseExistingServer: false },
});
