import { expect, type Page } from "@playwright/test";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

export const KEY = "teaching/en/_e2e-editor";
export const URL_PATH = "/teaching/_e2e-editor/deck/";
const FILE = `src/content/${KEY}/deck.mdx`;
const WORK = `.deck-work/${KEY}`;
export const deckText = () => readFileSync(FILE, "utf8");
/** A hand edit of the file. */
export const writeDeck = (text: string) => writeFileSync(FILE, text);

const head = (name: string) => `---\nName: ${name}\nDescription: test\nDateStart: "2026-12-03"\nEvent: test\nLanguage: English\n---\n\nimport Slide from "@/components/slides/Slide.astro";\nimport SlideNotes from "@/components/slides/SlideNotes.astro";\n\n`;
export const SLIDES = [
  "---\nid: s-0001\ntitle: Cover\n---\n",
  "---\nid: s-0002\nchapter: Method\nchapterId: c-mmmm\ntitle: Two\nprompt: draw the loop\nnotes: old notes\n---\n",
  "---\nid: s-0003\ntitle: Three\n---\n",
  "---\nid: s-0004\nchapter: Results\nchapterId: c-rrrr\ntitle: Four\n---\n",
].join("\n");
let n = 0;

/** Writes the deck, waits until the server renders it, and opens it with a clean session. */
export async function resetDeck(page: Page, slides = SLIDES): Promise<void> {
  if (!/^title: /m.test(slides)) throw new Error("resetDeck: the slides need a `title:` line, the wait below looks for it");
  const name = `E2E ${process.pid}-${++n}`;
  await page.goto("about:blank"); // an open deck would reload by itself and interrupt the navigation below
  rmSync(WORK, { recursive: true, force: true });
  // The name is in the first slide too, and that is what the wait looks at: after two quick writes Astro sometimes keeps
  // serving the older frontmatter (the page's <title>), though the slides are the new ones.
  writeDeck(head(name) + slides.replace(/^title: .*$/m, `$& ${name}`));
  await expect.poll(async () => (await (await page.request.get(URL_PATH)).text()).split('id="deck"')[1], { timeout: 30_000 }).toContain(name);
  // With no page connected, Vite keeps the reload for the next one that connects, right behind "connected".
  // Another tab takes it, else the test would begin in the middle of a reload.
  const tab = await page.context().newPage();
  const connected = tab.waitForEvent("websocket").then((ws) => ws.waitForEvent("framereceived", (f) => String(f.payload).includes('"connected"')));
  await Promise.all([connected, tab.goto(URL_PATH, { waitUntil: "commit" })]);
  await tab.close();
  await page.goto("/robots.txt"); // same origin, but no editor that writes its record again and no reload by Vite
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(URL_PATH);
  await expect(page.locator("#de-open")).toBeVisible();
}

/** Runs `act`, which writes the deck file, and waits until the page has reloaded and shows `ready` again. */
export async function reloads(page: Page, act: () => Promise<unknown>, ready = "#de-open"): Promise<void> {
  await page.evaluate(() => { document.documentElement.dataset.old = "1"; });
  await act();
  await page.waitForFunction((sel) => !document.documentElement.dataset.old && !!document.querySelector(sel), ready, { timeout: 30_000 });
}

/** Opens the deck again without Vite's reloads, to test what happens before one. */
export async function holdReloads(page: Page): Promise<void> {
  await page.routeWebSocket(/.*/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => { if (!String(m).includes("full-reload")) ws.send(m); });
  });
  await page.goto("about:blank");
  await page.goto(URL_PATH);
  await expect(page.locator("#de-open")).toBeVisible();
}

/** A log line as the CLI writes it. */
export function log(entry: object): void {
  mkdirSync(WORK, { recursive: true });
  appendFileSync(`${WORK}/log.jsonl`, JSON.stringify({ ...entry, deck: KEY, ts: new Date().toISOString() }) + "\n");
}
