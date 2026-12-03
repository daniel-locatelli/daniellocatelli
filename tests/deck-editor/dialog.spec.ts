import { expect, test } from "@playwright/test";
import { deckText, holdReloads, log, reloads, resetDeck, URL_PATH, writeDeck } from "./fixture";

test.beforeEach(async ({ page }) => { await resetDeck(page); });
const field = (name: string) => `[data-de-field^="${name}:"]`;

test("notes are saved on blur and survive the reload with the dialog open", async ({ page }) => {
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  await page.locator("#de-open").click();
  await expect(page.locator(field("notes"))).toHaveValue("old notes");
  await page.locator(field("notes")).fill("new notes");
  await reloads(page, async () => {
    await page.locator(field("input")).focus();
    await expect.poll(deckText).toContain("notes: new notes");
  });
  await expect(page.locator("dialog.de-dialog")).toBeVisible();
  await expect(page.locator(field("notes"))).toHaveValue("new notes");
});

test("a draft chapter edits the prompt; a live one sends messages", async ({ page }) => {
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  await page.locator("#de-open").click();
  await expect(page.locator(field("input"))).toHaveValue("draw the loop");
  await page.locator(field("input")).fill("draw the new loop");
  await reloads(page, async () => {
    await page.locator(field("notes")).focus();
    await expect.poll(deckText).toContain("prompt: draw the new loop");
  });
  log({ type: "chapter-send", chapterId: "c-mmmm", chapter: "Method", msgs: [{ id: "s-0003", msgId: "m-aaaa", prompt: "x" }] });
  await page.reload();
  await expect(page.locator(".de-dialog .de-send")).toBeVisible();
  await page.locator(field("input")).fill("make it blue");
  await page.locator(".de-dialog .de-send").click();
  const row = page.locator(".de-dialog .de-msg", { hasText: "make it blue" });
  await expect(row).toContainText("queued");
  await expect(page.locator(field("input"))).toHaveValue("");
  await row.getByRole("button", { name: "Cancel" }).click();
  await expect(row).toContainText("cancelled");
});

test("unsent text and the focus survive a reload; shortcuts do not fire while typing", async ({ page }) => {
  await page.locator("#de-open").click();
  await page.locator(field("input")).pressSequentially("foo open");
  await page.reload();
  await expect(page.locator(field("input"))).toHaveValue("foo open");
  await expect(page.locator(field("input"))).toBeFocused();
  await expect(page.locator("body")).not.toHaveClass(/deck-overview/);
});

test("the current slide is found again by id when a slide is inserted above", async ({ page }) => {
  await page.keyboard.press("End");
  await expect(page).toHaveURL(/#4$/);
  writeDeck(deckText().replace("---\nid: s-0001", "---\nid: s-0009\ntitle: Zero\n---\n\n---\nid: s-0001"));
  await expect(page).toHaveURL(/#5$/, { timeout: 30_000 });
  await expect(page.locator('[data-slide-id="s-0004"]')).toHaveClass(/is-active/);
});

test("E switches the editor off and on; the presenter window has none", async ({ page }) => {
  await page.keyboard.press("e");
  await expect(page.locator("#de-open")).toBeHidden();
  await page.reload();
  await expect(page.locator("#de-open")).toBeAttached();
  await expect(page.locator("#de-open")).toBeHidden();
  await page.keyboard.press("e");
  await expect(page.locator("#de-open")).toBeVisible();
  await page.goto(`${URL_PATH}?presenter=1`);
  await expect(page.locator("body")).toHaveClass(/is-presenter/); // `goto` waits for load, and module scripts ran before it
  await expect(page.locator("#de-open")).toHaveCount(0);
});

test("a focused field that nobody typed in follows the deck and is never saved", async ({ page }) => {
  await holdReloads(page);
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/__deck/")) posts.push(r.postData() ?? ""); });
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  await page.locator("#de-open").click();
  await page.locator(field("notes")).focus();
  writeDeck(deckText().replace("old notes", "worker notes"));
  await expect(page.locator(field("notes"))).toHaveValue("worker notes");
  await page.locator(field("input")).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog.de-dialog")).toBeHidden();
  expect(posts).toEqual([]);
  expect(deckText()).toContain("notes: worker notes");
});

test("a save without an answer is not repeated by closing, and the text is kept", async ({ page }) => {
  await holdReloads(page);
  let posts = 0;
  await page.route("**/__deck/**/slides", (r) => { posts++; return r.abort(); });
  await page.locator("#de-open").click();
  await page.locator(field("notes")).fill("precious");
  await page.locator(field("input")).focus();
  await expect(page.locator(".de-dialog .de-error")).toContainText("no answer");
  await page.locator(".de-dialog .de-close").click();
  await page.locator("#de-open").click();
  await expect(page.locator(field("notes"))).toHaveValue("precious");
  expect(posts).toBe(1);
  await page.unroute("**/__deck/**/slides");
  await page.getByRole("button", { name: "Save again" }).click();
  await expect.poll(deckText).toContain("notes: precious");
});

test("the old text typed again while the new one is being saved ends up in the deck", async ({ page }) => {
  await holdReloads(page);
  let release!: () => void;
  const held = new Promise<void>((ok) => { release = ok; });
  const posts: string[] = [];
  await page.route("**/__deck/**/slides", async (r) => {
    posts.push(r.request().postDataJSON().text);
    if (posts.length === 1) await held;
    await r.continue();
  });
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  await page.locator("#de-open").click();
  await expect(page.locator(field("notes"))).toHaveValue("old notes");
  await page.locator(field("notes")).fill("new");
  await page.locator(field("input")).focus();
  await expect.poll(() => posts).toEqual(["new"]);
  await page.locator(field("notes")).fill("old notes");
  await page.locator(field("input")).focus();
  release();
  await expect.poll(() => posts).toEqual(["new", "old notes"]); // the second goes out only after the first was answered
  await expect.poll(deckText).toContain("notes: old notes");
  await expect(page.locator(field("notes"))).toHaveValue("old notes");
});

test("text typed after closing and reopening during a save is not lost when the save is answered", async ({ page }) => {
  await holdReloads(page);
  let release!: () => void;
  const held = new Promise<void>((ok) => { release = ok; });
  const posts: string[] = [];
  await page.route("**/__deck/**/slides", async (r) => {
    posts.push(r.request().postDataJSON().text);
    if (posts.length === 1) await held;
    await r.continue();
  });
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  await page.locator("#de-open").click();
  await page.locator(field("notes")).fill("new");
  await page.locator(".de-dialog .de-close").click();
  await expect.poll(() => posts).toEqual(["new"]);
  await page.locator("#de-open").click();
  await page.locator(field("notes")).fill("old notes");
  const answered = page.waitForResponse((r) => r.url().endsWith("/slides"));
  release();
  await (await answered).finished();
  await expect.poll(deckText).toContain("notes: new");
  await page.locator(field("input")).focus();
  await expect.poll(() => posts).toEqual(["new", "old notes"]);
  await expect.poll(deckText).toContain("notes: old notes");
});

test("the deck's keys still work when the HUD button has the focus", async ({ page }) => {
  await page.locator("#de-open").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
});

test("an em dash in the notes is refused with a message and the text stays", async ({ page }) => {
  await page.locator("#de-open").click();
  await page.locator(field("notes")).fill("a \u2014 b");
  await page.locator(field("input")).focus();
  await expect(page.locator(".de-dialog .de-error")).toContainText("em dash");
  await expect(page.locator(field("notes"))).toHaveValue("a \u2014 b");
});

test("a deck without ids is only written after Set up for editing", async ({ page }) => {
  await resetDeck(page, "---\ntitle: A\n---\n\n---\ntitle: B\n---\n");
  const before = deckText();
  await page.locator("#de-open").click();
  await expect(page.getByRole("button", { name: "Set up for editing" })).toBeVisible();
  expect(deckText()).toBe(before);
  await page.getByRole("button", { name: "Set up for editing" }).click();
  await expect.poll(deckText).toMatch(/id: s-[0-9a-z]{4}/);
  await expect(page.locator(field("notes"))).toBeVisible();
});
