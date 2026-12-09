import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { deckText, holdReloads, KEY, log, reloads, resetDeck, writeDeck } from "./fixture";

/** Slide ids in the order the grid shows them. */
const shown = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("#deck > .slide, #deck > .de-ghost"))
  .filter((e) => getComputedStyle(e).display !== "none")
  .sort((a, b) => Number(a.style.order) - Number(b.style.order)).map((e) => e.dataset.slideId ?? e.dataset.id));
const tile = (page: Page, id: string) => page.locator(`#deck > [data-slide-id="${id}"] .de-tile`);
const head = (page: Page, id: string) => page.locator(`.de-head[data-chapter="${id}"]`);

test.beforeEach(async ({ page }) => { await resetDeck(page); await page.keyboard.press("o"); await expect(head(page, "c-mmmm")).toBeVisible(); });

test("chapters, thumbnails of the old size, and the DOM order untouched", async ({ page }) => {
  const box = await page.locator('[data-slide-id="s-0001"]').boundingBox();
  expect([Math.round(box!.width), Math.round(box!.height)]).toEqual([320, 180]);
  await expect(page.locator(".de-head")).toHaveCount(3);
  await expect(head(page, "c-mmmm")).toContainText("1 draft");
  expect(await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("#deck [data-slide]")).map((e) => e.dataset.slideId))).toEqual(["s-0001", "s-0002", "s-0003", "s-0004"]);
});

test("add, delete and undo", async ({ page }) => {
  await reloads(page, () => page.locator('.de-add[data-chapter="c-mmmm"]').click(), "dialog.de-dialog[open] [data-de-field]");
  expect(deckText()).toContain("New slide");
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).toHaveClass(/deck-overview/);
  await expect.poll(async () => (await shown(page)).length).toBe(5);
  await reloads(page, () => tile(page, "s-0004").getByRole("button", { name: "Delete slide" }).click(), ".de-head");
  expect(deckText()).not.toContain("s-0004");
  await reloads(page, () => page.getByRole("button", { name: "Undo: delete slide" }).click(), ".de-head");
  expect(deckText()).toContain("s-0004");
  await expect(page.getByRole("button", { name: "Undo: add slide" })).toBeEnabled();
  await reloads(page, () => page.keyboard.press("Control+z"), ".de-head");
  expect(deckText()).not.toContain("New slide");
});

test("with the focus on an overview button, Ctrl+Z, E and Escape still work", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  await tile(page, "s-0004").getByRole("button", { name: "Delete slide" }).click();
  const undo = page.getByRole("button", { name: "Undo: delete slide" });
  await expect(undo).toBeEnabled();
  expect(deckText()).not.toContain("s-0004");
  await undo.focus();
  await page.keyboard.press("Control+z");
  await expect.poll(deckText).toContain("s-0004");
  await page.getByRole("button", { name: "New chapter" }).focus();
  await page.keyboard.press("e");
  await expect(page.locator(".de-bar")).toHaveCount(0);
  await page.keyboard.press("e");
  await page.getByRole("button", { name: "New chapter" }).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).not.toHaveClass(/deck-overview/);
});

test("Ctrl+Z with nothing to undo sends nothing", async ({ page }) => {
  let posts = 0;
  page.on("request", (r) => { if (r.url().endsWith("/undo")) posts++; });
  await page.keyboard.press("Control+z");
  await page.evaluate((k) => fetch(`/__deck/${k}`).then((r) => r.text()), KEY); // what the key sent would be out by now
  expect(posts).toBe(0);
});

test("an undo of an edit that is not the last one any more is refused", async ({ page, request, baseURL }) => {
  await holdReloads(page);
  const post = (data: object) => request.post(`/__deck/${KEY}/slides`, { data, headers: { origin: baseURL! } });
  expect((await post({ op: "notes", id: "s-0001", text: "mine" })).status()).toBe(200);
  const old = await (await request.get(`/__deck/${KEY}`)).json();
  await page.route(`**/__deck/${KEY}`, (r) => r.fulfill({ json: old })); // this tab does not hear of the next edit
  await page.keyboard.press("o");
  await expect(page.getByRole("button", { name: "Undo: edit notes" })).toBeEnabled();
  expect((await post({ op: "notes", id: "s-0003", text: "from another tab" })).status()).toBe(200);
  await page.getByRole("button", { name: "Undo: edit notes" }).click();
  await expect(page.locator(".de-bar .de-error")).toContainText("another edit is the last one");
  expect(deckText()).toContain("from another tab");
  expect(deckText()).toContain("mine");
});

test("setting up from the overview never shows a slide twice", async ({ page }) => {
  await resetDeck(page, "---\ntitle: A\n---\n\n---\ntitle: B\n---\n");
  await holdReloads(page);
  await page.keyboard.press("o");
  await page.getByRole("button", { name: "Set up for editing" }).click();
  await expect(page.locator(".de-bar")).toContainText("The ids are written");
  expect((await shown(page)).length).toBe(2);
});

test("a half-typed chapter title survives a reload and is saved on leaving", async ({ page }) => {
  const t = head(page, "c-rrrr").getByRole("textbox", { name: "Chapter title" });
  await t.fill("Half");
  await page.reload();
  await expect(t).toHaveValue("Half");
  await expect(t).toBeFocused();
  await t.blur();
  await expect.poll(deckText).toContain("chapter: Half");
});

test("an insert whose answer was lost to a reload still opens the new slide", async ({ page }) => {
  await page.route("**/__deck/**/slides", async (r) => { await r.fetch(); /* never answered */ });
  await reloads(page, () => page.locator('.de-add[data-chapter="c-mmmm"]').click(), "dialog.de-dialog[open] [data-de-field]");
  expect(deckText()).toContain("New slide");
});

test("drag a slide into another chapter, before a slide and onto a header", async ({ page }) => {
  // All of the grid is in view: `dragTo` scrolls to a target further down after it pressed the button, and then no drag starts.
  await page.setViewportSize({ width: 1920, height: 1000 });
  await reloads(page, () => page.locator('[data-slide-id="s-0001"] .de-grip').dragTo(page.locator('[data-slide-id="s-0003"]'), { targetPosition: { x: 20, y: 90 } }), ".de-head");
  await expect.poll(() => shown(page)).toEqual(["s-0002", "s-0001", "s-0003", "s-0004"]);
  await expect.poll(() => deckText().indexOf("s-0001") > deckText().indexOf("s-0002")).toBe(true);
  // Waits for the reload as the other writes do: a deck write during that reload can leave the dev server serving the
  // page without its injected scripts, the editor included (task-5-report.md, finding A).
  await reloads(page, () => page.locator('[data-slide-id="s-0001"] .de-grip').dragTo(head(page, "c-rrrr")), ".de-head");
  await expect.poll(() => shown(page)).toEqual(["s-0002", "s-0003", "s-0001", "s-0004"]);
});

test("rename, send chapter, progress, new chapter", async ({ page }) => {
  await head(page, "c-mmmm").getByRole("textbox", { name: "Chapter title" }).fill("Approach");
  await reloads(page, () => page.keyboard.press("Enter"), ".de-head");
  expect(deckText()).toContain("chapter: Approach");
  await reloads(page, () => head(page, "c-mmmm").getByRole("button", { name: /^Send chapter/ }).click(), ".de-head");
  expect(deckText()).not.toContain("draw the loop");
  await expect(head(page, "c-mmmm")).toContainText("1 queued");
  await expect(page.locator(".de-bar")).toContainText("No Claude is listening");
  await reloads(page, () => page.getByRole("button", { name: "New chapter" }).click(), ".de-head");
  expect(deckText()).toContain("chapter: New chapter");
});

test("typing in a header reaches the header, not the deck", async ({ page }) => {
  const t = head(page, "c-rrrr").getByRole("textbox", { name: "Chapter title" });
  await t.click();
  await t.fill("");
  await t.pressSequentially("o n p");
  await expect(page.locator("body")).toHaveClass(/deck-overview/);
  await expect(t).toHaveValue("o n p");
});

test("style pilot: other chapters wait until Approve style", async ({ page }) => {
  await resetDeck(page, "---\nid: s-0001\nchapter: A\nchapterId: c-aaaa\ntitle: A\nprompt: a\n---\n\n---\nid: s-0002\nchapter: B\nchapterId: c-bbbb\nprompt: b\n---\n");
  writeDeck(deckText().replace("Event: test", "Event: test\nStyle: new"));
  log({ type: "chapter-send", chapterId: "c-aaaa", chapter: "A", msgs: [{ id: "s-0001", msgId: "m-aaaa", prompt: "old" }] });
  await page.reload();
  await page.keyboard.press("o");
  const send = head(page, "c-bbbb").getByRole("button", { name: /^Send chapter/ });
  await expect(send).toBeDisabled();
  await page.getByRole("button", { name: "Approve style" }).click();
  await expect(send).toBeEnabled();
});

test("leaving the overview or pressing E removes every trace", async ({ page }) => {
  const traces = () => page.evaluate(() => document.querySelectorAll("#deck .deck-editor-ui").length + Array.from(document.querySelectorAll<HTMLElement>(".slide")).filter((e) => e.style.order).length);
  expect(await traces()).toBeGreaterThan(0);
  await page.keyboard.press("e");
  await expect.poll(traces).toBe(0);
  await page.keyboard.press("e");
  await expect(head(page, "c-mmmm")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(traces).toBe(0);
});

const added = (after = "") => [...deckText().matchAll(/^id: (s-\S+)$/gm)].map((m) => m[1]).find((id) => !/^s-000\d$/.test(id) && id !== after);

test("an undo that the server refuses shows why, and the slide stays", async ({ page }) => {
  await reloads(page, () => page.locator('.de-add[data-chapter="c-mmmm"]').click(), "dialog.de-dialog[open] [data-de-field]");
  const id = added()!;
  log({ type: "slide-message", chapterId: "c-mmmm", id, msgId: "m-bbbb", text: "fill it" });
  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByRole("button", { name: "Undo: add slide" }).click();
  await expect(page.locator(".de-bar .de-error")).toContainText("which a message is about");
  expect(deckText()).toContain(id);
});

test("the editor switched off before an insert is answered leaves the page usable", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  let release!: () => void;
  const held = new Promise<void>((ok) => { release = ok; });
  await page.route("**/__deck/**/slides", async (r) => { await held; await r.continue(); });
  await page.locator('.de-add[data-chapter="c-mmmm"]').click();
  await page.keyboard.press("e");
  await expect(page.locator(".de-bar")).toHaveCount(0);
  const answered = page.waitForResponse((r) => r.url().endsWith("/slides"));
  release();
  await (await answered).finished();
  await page.waitForTimeout(300); // time for the dialog that must not open
  expect(await page.evaluate(() => document.querySelector<HTMLDialogElement>(".de-dialog")!.open)).toBe(false);
  await page.locator('[data-slide-id="s-0003"]').click();
  await expect(page).toHaveURL(/#3$/);
  await expect(page.locator("body")).not.toHaveClass(/deck-overview/);
});

test("the editor switched off before the reload of an insert: no dialog then, nor at a later reload", async ({ page }) => {
  const dialogOpen = () => page.evaluate(() => document.querySelector<HTMLDialogElement>(".de-dialog")!.open);
  await page.route("**/__deck/**/slides", async (r) => { await new Promise((ok) => setTimeout(ok, 300)); await r.fetch(); /* never answered */ });
  await reloads(page, async () => {
    await page.locator('.de-add[data-chapter="c-mmmm"]').click();
    await page.keyboard.press("e");
  }, "#de-open");
  expect(deckText()).toContain("New slide");
  await page.keyboard.press("e");
  await expect(head(page, "c-mmmm")).toBeVisible();
  expect(await dialogOpen()).toBe(false);
  await page.reload();
  await expect(head(page, "c-mmmm")).toBeVisible();
  await page.waitForTimeout(300); // time for the dialog that must not open
  expect(await dialogOpen()).toBe(false);
});

test("an insert that landed though its answer got lost opens the new slide", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  await page.route("**/__deck/**/slides", async (r) => { await r.fetch(); await r.abort(); });
  await page.locator('.de-add[data-chapter="c-mmmm"]').click();
  await expect(page.locator(".de-dialog [data-de-field^='notes:']")).toHaveAttribute("data-de-field", /^notes:s-/);
  expect(await page.locator(".de-dialog [data-de-field^='notes:']").getAttribute("data-de-field")).toBe(`notes:${added()}`);
});

test("an insert of which nothing is known is still looked for after a reload", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  await expect(head(page, "c-mmmm")).toBeVisible();
  await page.route("**/__deck/**", async (r) => { if (r.request().method() === "POST") await r.fetch(); await r.abort(); });
  await page.locator('.de-add[data-chapter="c-mmmm"]').click();
  await expect(page.locator(".de-bar .de-error")).toContainText("no answer");
  await page.unroute("**/__deck/**");
  await page.reload();
  await expect(page.locator(".de-dialog [data-de-field^='notes:']")).toHaveAttribute("data-de-field", `notes:${added()}`);
});

const live = () => log({ type: "chapter-send", chapterId: "c-mmmm", chapter: "Method", msgs: [{ id: "s-0003", msgId: "m-aaaa", prompt: "make it blue" }] });

test("a chapter draft stays though a slide message has the same text", async ({ page }) => {
  live();
  await page.reload();
  const box = head(page, "c-mmmm").getByPlaceholder("Message about this chapter");
  await page.route("**/__deck/**/message", (r) => r.abort());
  await box.fill("make it blue");
  await box.press("Control+Enter");
  await expect(page.locator(".de-bar .de-error")).toContainText("no answer");
  // A slide message that comes after the chapter's draft went out
  log({ type: "slide-message", chapterId: "c-mmmm", id: "s-0002", msgId: "m-cccc", text: "make it blue" });
  await page.reload();
  await expect(box).toHaveValue("make it blue");
});

test("messages about the deck and a chapter are sent, shown, and keep a focused button", async ({ page }) => {
  live();
  await page.reload();
  const send = async (root: ReturnType<typeof head>, placeholder: RegExp, text: string) => {
    await root.getByPlaceholder(placeholder).fill(text);
    await root.locator(".de-sendbox .de-send").click();
    await expect(root.locator(".de-msg", { hasText: text })).toContainText("queued");
    await expect(root.getByPlaceholder(placeholder)).toHaveValue("");
    return root.locator(".de-msg", { hasText: text }).getByRole("button", { name: "Cancel" });
  };
  for (const cancel of [await send(page.locator(".de-bar"), /whole deck/, "all green"), await send(head(page, "c-mmmm"), /this chapter/, "more air")]) {
    await cancel.focus();
    for (let k = 0; k < 2; k++) await page.waitForResponse((r) => r.request().method() === "GET" && r.url().includes("/__deck/"));
    await expect(cancel).toBeFocused();
  }
});

test("the old chapter title typed again while the new one is being saved ends up in the deck", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  let release!: () => void;
  const held = new Promise<void>((ok) => { release = ok; });
  const posts: string[] = [];
  await page.route("**/__deck/**/slides", async (r) => {
    posts.push(r.request().postDataJSON().title);
    if (posts.length === 1) await held;
    await r.continue();
  });
  const t = head(page, "c-rrrr").getByRole("textbox", { name: "Chapter title" });
  await t.fill("New");
  await t.press("Enter");
  await expect.poll(() => posts).toEqual(["New"]);
  await t.fill("Results");
  await t.press("Enter");
  release();
  await expect.poll(() => posts).toEqual(["New", "Results"]);
  await expect.poll(deckText).toContain("chapter: Results");
  await expect(t).toHaveValue("Results");
});

test("a refused chapter title stays, and the button says where it is until it is saved", async ({ page }) => {
  const open = page.locator("#de-open");
  const t = head(page, "c-rrrr").getByRole("textbox", { name: "Chapter title" });
  await t.fill("a \u2014 b");
  await t.press("Enter");
  await expect(page.locator(".de-bar .de-error")).toContainText("em dash");
  await expect(t).toHaveValue("a \u2014 b");
  await expect(open).toHaveClass(/de-unsaved/);
  await expect(open).toHaveAttribute("title", /not saved.*in the overview/);
  await page.locator("#de-open").click(); // the error was seen in the bar
  await expect(page.locator(".de-dialog .de-error")).toBeHidden();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(open).toHaveClass(/de-unsaved/);
  await expect(t).toHaveValue("a \u2014 b");
  await t.fill("a, b");
  await reloads(page, () => t.press("Enter"), ".de-head");
  await expect.poll(deckText).toContain("chapter: a, b");
  await expect(open).not.toHaveClass(/de-unsaved/);
});

test("holding Ctrl+Z undoes once", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  await tile(page, "s-0003").getByRole("button", { name: "Delete slide" }).click();
  await expect.poll(deckText).not.toContain("s-0003");
  await tile(page, "s-0004").getByRole("button", { name: "Delete slide" }).click();
  await expect.poll(deckText).not.toContain("s-0004");
  await expect(page.getByRole("button", { name: "Undo: delete slide" })).toBeEnabled();
  await page.keyboard.down("Control");
  await page.keyboard.down("z");
  await expect.poll(deckText).toContain("s-0004");
  await page.waitForResponse((r) => r.request().method() === "GET" && r.url().includes("/__deck/")); // the undo was answered
  await page.keyboard.down("z"); // a repeat
  await page.keyboard.up("z");
  await page.keyboard.up("Control");
  await page.evaluate((k) => fetch(`/__deck/${k}`).then((r) => r.text()), KEY);
  expect(deckText()).not.toContain("s-0003");
});

test("a mark from a state older than the save goes away by itself", async ({ page }) => {
  await page.keyboard.press("o");
  const old = await (await page.request.get(`/__deck/${KEY}`)).json();
  await page.evaluate((key) => {
    addEventListener("pagehide", () => {
      const name = `deck-editor:${key}`;
      const data = JSON.parse(sessionStorage.getItem(name)!);
      sessionStorage.setItem(name, JSON.stringify({ ...data, drafts: { "notes:s-0002": { text: "just saved", base: "old notes", sent: true } } }));
    });
  }, KEY);
  let reads = 0;
  await page.route(`**/__deck/${KEY}`, async (r) => {
    if (++reads === 1) return r.fulfill({ json: old });
    const now = await (await r.fetch()).json();
    now.state.chapters.flatMap((c: { slides: { id: string; notes?: string }[] }) => c.slides).find((s: { id: string }) => s.id === "s-0002").notes = "just saved";
    await r.fulfill({ json: now });
  });
  await page.reload();
  const open = page.locator("#de-open");
  await expect(open).toHaveClass(/de-unsaved/);
  await expect(open).not.toHaveClass(/de-unsaved/);
  expect(reads).toBe(2);
  expect(await page.evaluate((key) => JSON.parse(sessionStorage.getItem(`deck-editor:${key}`)!).drafts, KEY)).toEqual({});
});

/** Holds every POST to `action` until the returned function is called; `posts` counts them. */
async function holdPosts(page: Page, action: string): Promise<{ posts: () => number; release: () => void }> {
  let n = 0;
  let release!: () => void;
  const held = new Promise<void>((ok) => { release = ok; });
  await page.route(`**/__deck/**/${action}`, async (r) => { n++; await held; await r.continue(); });
  return { posts: () => n, release };
}

test("a double click on + inserts one slide and opens it", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  const { posts, release } = await holdPosts(page, "slides");
  await page.locator('.de-add[data-chapter="c-mmmm"]').dblclick();
  release(); // requests go out one at a time, so a second post would only leave now
  await expect.poll(deckText).toContain("New slide");
  await expect(page.locator(".de-dialog [data-de-field^='notes:']")).toHaveAttribute("data-de-field", `notes:${added()}`);
  await page.evaluate((k) => fetch(`/__deck/${k}`).then((r) => r.text()), KEY); // behind a second post, if there was one
  expect(posts()).toBe(1);
  expect(deckText().match(/New slide/g)).toHaveLength(1);
});

test("a double click on New chapter adds one chapter", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  const { posts, release } = await holdPosts(page, "slides");
  await page.getByRole("button", { name: "New chapter" }).dblclick();
  release();
  await expect.poll(deckText).toContain("chapter: New chapter");
  await expect(page.locator(".de-head")).toHaveCount(4);
  await page.evaluate((k) => fetch(`/__deck/${k}`).then((r) => r.text()), KEY);
  expect(posts()).toBe(1);
  expect(deckText().match(/chapter: New chapter/g)).toHaveLength(1);
});

test("a double click on Delete deletes once and shows no error", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  const { posts, release } = await holdPosts(page, "slides");
  await tile(page, "s-0004").getByRole("button", { name: "Delete slide" }).dblclick();
  release();
  await expect.poll(deckText).not.toContain("s-0004");
  await expect(page.getByRole("button", { name: "Undo: delete slide" })).toBeEnabled();
  await page.evaluate((k) => fetch(`/__deck/${k}`).then((r) => r.text()), KEY);
  expect(posts()).toBe(1);
  await expect(page.locator(".de-bar .de-error")).toBeHidden();
});

test("a double click on Revert reverts once and shows no error", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  // A finished message whose change is stored: the deck before and after are the same text, so taking it back is accepted.
  const dir = `.deck-work/${KEY}/changes`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/c-0001.before.mdx`, deckText());
  writeFileSync(`${dir}/c-0001.after.mdx`, deckText());
  log({ type: "chapter-send", chapterId: "c-mmmm", chapter: "Method", msgs: [{ id: "s-0003", msgId: "m-rrrr", prompt: "x" }] });
  log({ type: "spliced", msgId: "m-rrrr", id: "s-0003", previous: "", changeId: "c-0001" });
  log({ type: "status", msgId: "m-rrrr", status: "done" });
  await page.reload();
  await expect(head(page, "c-mmmm")).toBeVisible(); // the overview stays open over a reload
  await tile(page, "s-0003").getByRole("button", { name: "Edit slide" }).click();
  const { posts, release } = await holdPosts(page, "revert");
  await page.locator(".de-dialog").getByRole("button", { name: "Revert" }).dblclick();
  release();
  await expect(page.locator(".de-dialog .de-chip[data-status='reverted']")).toBeVisible();
  await page.evaluate((k) => fetch(`/__deck/${k}`).then((r) => r.text()), KEY);
  expect(posts()).toBe(1);
  await expect(page.locator(".de-dialog .de-error")).toBeHidden();
});

test("a double click on Send chapter sends once and shows no error", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  const { posts, release } = await holdPosts(page, "send-chapter");
  await head(page, "c-mmmm").getByRole("button", { name: /^Send chapter/ }).dblclick();
  release();
  await expect(head(page, "c-mmmm")).toContainText("1 queued");
  await page.evaluate((k) => fetch(`/__deck/${k}`).then((r) => r.text()), KEY);
  expect(posts()).toBe(1);
  await expect(page.locator(".de-bar .de-error")).toBeHidden();
});

test("Ctrl+Z does nothing while the slide dialog is open over the overview", async ({ page }) => {
  await holdReloads(page);
  await page.keyboard.press("o");
  await tile(page, "s-0004").getByRole("button", { name: "Delete slide" }).click();
  await expect(page.getByRole("button", { name: "Undo: delete slide" })).toBeEnabled();
  let undos = 0;
  page.on("request", (r) => { if (r.url().endsWith("/undo")) undos++; });
  await tile(page, "s-0002").getByRole("button", { name: "Edit slide" }).click();
  await expect(page.locator("dialog.de-dialog")).toBeVisible();
  for (const focus of [() => page.locator(".de-dialog .de-close").focus(), () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())]) {
    await focus();
    await page.keyboard.press("Control+z");
  }
  await page.evaluate((k) => fetch(`/__deck/${k}`).then((r) => r.text()), KEY); // what the keys sent would be out by now
  expect(undos).toBe(0);
  expect(deckText()).not.toContain("s-0004");
});

test("deleting a chapter warns how many slides go with it; Cancel keeps it, Delete removes them all", async ({ page }) => {
  await head(page, "c-mmmm").getByRole("button", { name: "Delete chapter" }).click();
  const warning = page.getByRole("alertdialog");
  await expect(warning).toContainText('Delete the chapter "Method" and its 2 slides?');
  await expect(warning.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(warning).toBeHidden();
  await expect(page.locator("body")).toHaveClass(/deck-overview/); // Esc closed only the warning
  expect(deckText()).toContain("s-0003");
  await head(page, "c-mmmm").getByRole("button", { name: "Delete chapter" }).click();
  await reloads(page, () => warning.getByRole("button", { name: "Delete chapter and 2 slides" }).click(), ".de-head");
  expect(deckText()).not.toMatch(/s-0002|s-0003|c-mmmm/);
  await expect(head(page, "c-front").getByRole("button", { name: "Delete chapter" })).toBeHidden();
  await reloads(page, () => page.getByRole("button", { name: "Undo: delete chapter" }).click(), ".de-head");
  expect(deckText()).toContain("s-0003");
});
