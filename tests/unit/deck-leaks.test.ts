import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isRoutedDeck, promptSlides } from "../../src/lib/deck/leaks";

const YAML = "---\nName: T\n---\n\n---\nid: s-0001\ntitle: A\nprompt: draft this\n---\n\n---\nid: s-0002\ntitle: B\n---\n\n---\ntitle: C\nprompt: and this\n---\n";
const JSX = '---\nName: T\n---\n\n<Slide id="s-0003" prompt="draft">\n  hi\n</Slide>\n\n<Slide id="s-0004">\n  ok\n</Slide>\n';

describe("prompt leak guard", () => {
  test("finds YAML and JSX slides with a prompt, by id or position", () => {
    assert.deepEqual(promptSlides(YAML), ["s-0001", "#3"]);
    assert.deepEqual(promptSlides(JSX), ["s-0003"]);
    assert.deepEqual(promptSlides(YAML.replace(/prompt: .*\n/g, "")), []);
  });
  test("finds non-literal JSX prompts", () => {
    const d = '---\nName: T\n---\n\n<Slide id="s-0005" prompt={draft}>\n  hi\n</Slide>\n\n<Slide id="s-0006" prompt={"a" + "b"}>\n  hi\n</Slide>\n';
    assert.deepEqual(promptSlides(d), ["s-0005", "s-0006"]);
  });
  test("a slide with unparsable YAML does not throw; a prompt line in it is still reported", () => {
    const d = "---\nName: T\n---\n\n---\nid: s-0007\ntitle: [unclosed\nprompt: x\n---\n\n---\nid: s-0008\ntitle: [unclosed\n---\n";
    assert.deepEqual(promptSlides(d), ["#1"]);
  });
  test("only routed decks (folder not starting with _) are guarded", () => {
    assert.equal(isRoutedDeck("src/content/teaching/en/talk/deck.mdx"), true);
    assert.equal(isRoutedDeck("C:\\x\\src\\content\\teaching\\en\\_draft\\deck.mdx"), false);
  });
});
