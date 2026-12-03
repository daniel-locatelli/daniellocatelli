import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { announceMissedWrites } from "../../src/integrations/deck-editor";

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
let root: string, content: string, file: string, watcher: EventEmitter, events: string[], stop: () => void;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "deck-missed-"));
  content = join(root, "content");
  file = join(content, "teaching", "en", "t", "deck.mdx");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "one");
  watcher = new EventEmitter();
  events = [];
  watcher.on("change", (p: string) => events.push(p));
  stop = announceMissedWrites(watcher, content, [30, 150]);
});
afterEach(() => { stop(); rmSync(root, { recursive: true, force: true }); });

describe("deck writes the file watcher dropped", () => {
  test("a second write right after an event gives exactly one more event", async () => {
    watcher.emit("change", file);
    writeFileSync(file, "two");
    await sleep(500);
    assert.deepEqual(events, [file, file]);
  });
  test("a write after the first check is seen by the second", async () => {
    watcher.emit("change", file);
    await sleep(70);
    writeFileSync(file, "two");
    await sleep(500);
    assert.deepEqual(events, [file, file]);
  });
  test("an added deck is watched the same way", async () => {
    watcher.emit("add", file);
    writeFileSync(file, "two");
    await sleep(500);
    assert.deepEqual(events, [file]);
  });
  test("the text is read before the other listeners run", async () => {
    stop();
    watcher.once("change", () => writeFileSync(file, "two")); // registered first, as Vite's and Astro's can be
    stop = announceMissedWrites(watcher, content, [30, 150]);
    watcher.emit("change", file);
    await sleep(500);
    assert.deepEqual(events, [file, file]);
  });
  test("an unchanged file gives none", async () => {
    watcher.emit("change", file);
    writeFileSync(file, "one");
    await sleep(400);
    assert.deepEqual(events, [file]);
  });
  test("a deleted file gives none and no throw", async () => {
    watcher.emit("change", file);
    rmSync(file);
    await sleep(400);
    assert.deepEqual(events, [file]);
  });
  test("other files, and a deck.mdx outside the content folder, are left alone", async () => {
    const others = [join(content, "page.mdx"), join(root, "deck.mdx")];
    for (const f of others) { writeFileSync(f, "one"); watcher.emit("change", f); writeFileSync(f, "two"); }
    await sleep(400);
    assert.deepEqual(events, others);
  });
  test("nothing comes after stop", async () => {
    watcher.emit("change", file);
    writeFileSync(file, "two");
    stop();
    await sleep(400);
    assert.deepEqual(events, [file]);
    assert.equal(watcher.listenerCount("change"), 1);
  });
});
