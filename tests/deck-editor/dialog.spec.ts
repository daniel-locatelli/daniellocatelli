import { expect, test, type Page } from "@playwright/test";
import { deckText, holdReloads, KEY, log, reloads, resetDeck, URL_PATH, writeDeck } from "./fixture";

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

/** Makes the first POST to `action` wait until the returned function is called. */
async function hold(page: Page, action: string, posts: string[]): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((ok) => { release = ok; });
  await page.route(`**/__deck/**/${action}`, async (r) => {
    posts.push(r.request().postDataJSON().text);
    if (posts.length === 1) await held;
    await r.continue();
  });
  return release;
}
const goLive = () => log({ type: "chapter-send", chapterId: "c-mmmm", chapter: "Method", msgs: [{ id: "s-0003", msgId: "m-aaaa", prompt: "x" }] });

test("a message being sent cannot be sent again from a reopened dialog", async ({ page }) => {
  goLive();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  const posts: string[] = [];
  const release = await hold(page, "message", posts);
  const send = page.locator(".de-dialog .de-send");
  await page.locator("#de-open").click();
  await page.locator(field("input")).fill("make it blue");
  await send.click();
  await expect.poll(() => posts).toEqual(["make it blue"]);
  await page.locator(".de-dialog .de-close").click();
  await page.locator("#de-open").click();
  await expect(page.locator(field("input"))).toHaveValue("make it blue");
  await expect(send).toBeDisabled();
  await page.locator(field("input")).press("Control+Enter");
  release();
  await expect(page.locator(".de-dialog .de-msg", { hasText: "make it blue" })).toHaveCount(1);
  await expect(page.locator(field("input"))).toHaveValue("");
  await expect(send).toBeEnabled();
  expect(posts).toEqual(["make it blue"]);
});

test("the dialog opens the slide the presenter window went to", async ({ page, context }) => {
  const presenter = await context.newPage();
  await presenter.goto(`${URL_PATH}?presenter=1`);
  await expect(presenter.locator('[data-slide-id="s-0001"]')).toHaveClass(/is-active/);
  await presenter.keyboard.press("End");
  await expect(page.locator('[data-slide-id="s-0004"]')).toHaveClass(/is-active/);
  await page.locator("#de-open").click();
  await expect(page.locator(".de-dialog .de-pos")).toHaveText("Slide 4 of 4");
});

test("keys do not reach the deck after the focus was lost in the open dialog", async ({ page }) => {
  goLive();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  await page.locator("#de-open").click();
  await page.locator(field("input")).fill("make it blue");
  await page.locator(".de-dialog .de-send").click();
  const row = page.locator(".de-dialog .de-msg", { hasText: "make it blue" });
  await row.getByRole("button", { name: "Cancel" }).click();
  await expect(row).toContainText("cancelled");
  for (const key of ["e", "f", "ArrowRight", "o"]) await page.keyboard.press(key);
  await page.waitForTimeout(600); // the deck changes slides after at most 400 ms
  await expect(page.locator("dialog.de-dialog")).toBeVisible();
  await expect(page).toHaveURL(/#2$/);
  await expect(page.locator("body")).toHaveClass(/de-on/);
  await expect(page.locator("body")).not.toHaveClass(/deck-overview/);
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog.de-dialog")).toBeHidden();
});

test("a focused button in the thread keeps the focus while nothing changes", async ({ page }) => {
  goLive();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  await page.locator("#de-open").click();
  await page.locator(field("input")).fill("make it blue");
  await page.locator(".de-dialog .de-send").click();
  const cancel = page.locator(".de-dialog .de-msg", { hasText: "make it blue" }).getByRole("button", { name: "Cancel" });
  await cancel.focus();
  await page.waitForResponse((r) => r.request().method() === "GET" && r.url().includes("/__deck/"));
  await page.waitForResponse((r) => r.request().method() === "GET" && r.url().includes("/__deck/")); // the first one's state is shown by now
  await expect(cancel).toBeFocused();
});

test("a save that fails while the dialog closes shows on the button, also after a reload, until it is saved", async ({ page }) => {
  const open = page.locator("#de-open");
  await open.click();
  await page.locator(field("notes")).fill("a \u2014 b");
  await page.locator(".de-dialog .de-close").click();
  await expect(open).toHaveClass(/de-unsaved/);
  await expect(open).toHaveAttribute("title", "Some text was not saved. Open the editor to save it again.");
  await open.click();
  await expect(page.locator(".de-dialog .de-error")).toContainText("em dash");
  await page.locator(".de-dialog .de-close").click();
  await page.reload();
  await expect(open).toHaveClass(/de-unsaved/);
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  await open.hover();
  await expect(open).toHaveAttribute("title", /not saved.*slide 1/);
  await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL(/#1$/);
  await open.click();
  await page.locator(field("notes")).fill("a, b");
  await reloads(page, () => page.locator(field("input")).focus());
  await expect.poll(deckText).toContain("notes: a, b");
  await expect(page.locator(field("notes"))).toHaveValue("a, b");
  await expect(open).not.toHaveClass(/de-unsaved/);
  await expect(open).toHaveAttribute("title", "Edit slide");
});

test("a save whose answer a reload cut off is no false alarm", async ({ page }) => {
  await page.evaluate((key) => {
    sessionStorage.setItem(`deck-editor:${key}`, "{}");
    addEventListener("pagehide", () => {
      const name = `deck-editor:${key}`;
      const data = JSON.parse(sessionStorage.getItem(name)!);
      sessionStorage.setItem(name, JSON.stringify({ ...data, drafts: { "notes:s-0002": { text: "old notes", base: "x", sent: true } } }));
    });
  }, KEY);
  const read = page.waitForResponse((r) => r.url().includes("/__deck/"));
  await page.reload();
  await read;
  await expect.poll(() => page.evaluate((key) => JSON.parse(sessionStorage.getItem(`deck-editor:${key}`)!).drafts, KEY)).toEqual({});
  await expect(page.locator("#de-open")).not.toHaveClass(/de-unsaved/);
});

test("notes that were just emptied stay empty when the chapter goes live under the cursor", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/#2$/);
  await page.locator("#de-open").click();
  await expect(page.locator(field("notes"))).toHaveValue("old notes");
  await page.locator(field("notes")).fill("");
  goLive();
  await expect(page.locator(".de-dialog .de-send")).toBeVisible();
  await page.locator(field("input")).focus();
  await expect.poll(deckText).not.toContain("old notes");
  await expect(page.locator(field("notes"))).toHaveValue("");
});

test("text typed for a slide that was deleted meanwhile stays readable", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("End");
  await expect(page).toHaveURL(/#4$/);
  await page.locator("#de-open").click();
  await page.locator(field("notes")).fill("precious");
  writeDeck(deckText().replace(/\n---\nid: s-0004[\s\S]*$/, ""));
  await expect(page.locator(".de-dialog")).toContainText("This slide is not in the deck any more.");
  const kept = page.locator(".de-dialog textarea");
  await expect(kept).toHaveValue("precious");
  await expect(kept).not.toBeEditable();
});

test("holding E down switches the editor once", async ({ page }) => {
  await page.keyboard.down("e");
  await page.keyboard.down("e"); // a repeat
  await page.keyboard.up("e");
  await expect(page.locator("body")).not.toHaveClass(/de-on/);
});

test("stepping through slides in the dialog shows each one behind it", async ({ page }) => {
  await page.locator("#de-open").click();
  await expect(page.locator(".de-dialog .de-pos")).toHaveText("Slide 1 of 4");
  await page.getByRole("button", { name: "Next slide" }).click();
  await expect(page.locator(".de-dialog .de-pos")).toHaveText("Slide 2 of 4");
  await expect(page).toHaveURL(/#2$/);
  await expect(page.locator('[data-slide-id="s-0002"]')).toHaveClass(/is-active/);
  await page.getByRole("button", { name: "Next slide" }).click();
  await page.getByRole("button", { name: "Previous slide" }).click();
  await page.getByRole("button", { name: "Previous slide" }).click();
  await expect(page).toHaveURL(/#1$/);
  await expect(page.locator('[data-slide-id="s-0001"]')).toHaveClass(/is-active/);
  await page.locator(".de-dialog .de-close").click();
  await page.keyboard.press("ArrowRight"); // the deck carries on from the slide the dialog showed
  await expect(page).toHaveURL(/#2$/);
});

test("a field's dragged height stays on the next slide and after a reload", async ({ page }) => {
  await page.locator("#de-open").click();
  const notes = page.locator(field("notes"));
  await notes.evaluate((a: HTMLTextAreaElement) => { a.style.height = "300px"; }); // what dragging the grip does
  await expect.poll(() => page.evaluate(() => localStorage.getItem("deck-editor:heights"))).toContain("300px");
  await page.getByRole("button", { name: "Next slide" }).click();
  await expect(page.locator(".de-dialog .de-pos")).toHaveText("Slide 2 of 4");
  await expect(notes).toHaveCSS("height", "300px");
  await page.reload();
  await expect(notes).toHaveCSS("height", "300px");
  await page.evaluate(() => localStorage.removeItem("deck-editor:heights"));
});

test("the dialog deletes a slide and goes on with the next one", async ({ page }) => {
  await page.keyboard.press("ArrowRight");
  await page.locator("#de-open").click();
  await expect(page.locator(".de-dialog .de-pos")).toHaveText("Slide 2 of 4");
  await reloads(page, () => page.locator(".de-dialog").getByRole("button", { name: "Delete slide" }).click(), "dialog.de-dialog[open] .de-pos");
  expect(deckText()).not.toContain("s-0002");
  await expect(page.locator(".de-dialog .de-pos")).toHaveText("Slide 2 of 3");
  await expect(page.locator('[data-slide-id="s-0003"]')).toHaveClass(/is-active/);
});

test("the dialog adds a chapter and opens its slide", async ({ page }) => {
  await page.locator("#de-open").click();
  await reloads(page, () => page.locator(".de-dialog").getByRole("button", { name: "New chapter" }).click(), "dialog.de-dialog[open] .de-pos");
  expect(deckText()).toContain("chapter: New chapter");
  await expect(page.locator(".de-dialog .de-pos")).toHaveText("Slide 5 of 5");
});

test("the dialog deletes the slide's chapter only after the warning", async ({ page }) => {
  await page.keyboard.press("ArrowRight");
  await page.locator("#de-open").click();
  await expect(page.locator(".de-dialog").getByRole("button", { name: "Delete chapter" })).toBeVisible();
  await page.locator(".de-dialog").getByRole("button", { name: "Delete chapter" }).click();
  const warning = page.getByRole("alertdialog");
  await warning.getByRole("button", { name: "Cancel" }).click();
  await expect(warning).toBeHidden();
  await expect(page.locator("dialog.de-dialog:not(.de-confirm)")).toBeVisible();
  expect(deckText()).toContain("s-0002");
  await page.locator(".de-dialog").getByRole("button", { name: "Delete chapter" }).click();
  await reloads(page, () => warning.getByRole("button", { name: "Delete chapter and 2 slides" }).click(), "dialog.de-dialog[open] .de-pos");
  expect(deckText()).not.toMatch(/s-0002|s-0003/);
  await expect(page.locator(".de-dialog .de-pos")).toHaveText("Slide 2 of 2"); // Results, the chapter behind it
});

test("the front slides have no Delete chapter in the dialog", async ({ page }) => {
  await page.locator("#de-open").click();
  await expect(page.locator(".de-dialog .de-pos")).toHaveText("Slide 1 of 4");
  await expect(page.locator(".de-dialog").getByRole("button", { name: "Delete chapter" })).toBeHidden();
});
