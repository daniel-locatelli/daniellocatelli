import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDocs,
  docsUrl,
  sidebarFor,
  prevNext,
  switchTarget,
  SENTINEL,
  type DocEntry,
} from "../../src/lib/hexaplan-docs";

const e = (id: string, order = 1, extra: Partial<DocEntry["data"]> = {}, body = SENTINEL): DocEntry => ({
  id,
  body,
  data: { title: id, description: "d", order, ...extra },
});

test("index entries are keyed by locale (glob collapses en/index.md to en)", () => {
  const { indexes, pages } = buildDocs([e("en"), e("pt/index")]);
  assert.deepEqual([...indexes.keys()].sort(), ["en", "pt"]);
  assert.equal(pages.length, 0);
});

test("a tree page maps to tree/section/page", () => {
  const { pages } = buildDocs([e("en/python/getting-started/quick-start")]);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].slug, "python/getting-started/quick-start");
  assert.equal(pages[0].shared, false);
  assert.equal(pages[0].canonical, true);
});

test("a shared concept page appears in both trees, canonical in grasshopper", () => {
  const { pages } = buildDocs([e("en/shared/concepts/curvature-regions")]);
  assert.deepEqual(pages.map((p) => [p.slug, p.canonical]).sort(), [
    ["grasshopper/concepts/curvature-regions", true],
    ["python/concepts/curvature-regions", false],
  ]);
});

test("validation reports every problem at once", () => {
  assert.throws(
    () =>
      buildDocs([
        e("en/ruby/guides/x"), // unknown tree
        e("en/python/recipes/x"), // unknown section
        e("en/python/guides"), // wrong depth
        e("en/shared/guides/x"), // shared outside concepts
        e("en/shared/concepts/dup"),
        e("en/python/concepts/dup"), // collides with the shared copy
        e("en/python/guides/a", 1, { counterpart: "guides/missing" }), // broken counterpart
        e("en/python/guides/b", 1, {}, "no sentinel"), // sentinel missing
      ]),
    (err: Error) => {
      for (const part of [
        "unknown tree",
        "unknown section",
        "wrong depth",
        "shared pages must be concepts",
        "duplicate URL",
        "counterpart",
        "sentinel",
      ])
        assert.match(err.message, new RegExp(part), part);
      return true;
    },
  );
});

test("docsUrl adds the locale prefix except for the default locale", () => {
  assert.equal(docsUrl("en"), "/hexaplan/docs/");
  assert.equal(docsUrl("en", "python/api/pipeline"), "/hexaplan/docs/python/api/pipeline/");
  assert.equal(docsUrl("de", "python/api/pipeline"), "/de/hexaplan/docs/python/api/pipeline/");
});

test("sidebar groups by section in table order, pages by order", () => {
  const { pages } = buildDocs([
    e("en/python/guides/b", 2),
    e("en/python/guides/a", 1),
    e("en/python/getting-started/install", 1),
    e("en/grasshopper/guides/z", 1),
  ]);
  const sb = sidebarFor(pages, "en", "python");
  assert.deepEqual(sb.map((s) => s.id), ["getting-started", "guides"]);
  assert.deepEqual(sb[1].items.map((p) => p.page), ["a", "b"]);
});

test("prev/next walk the tree in sidebar order", () => {
  const { pages } = buildDocs([e("en/python/getting-started/install", 1), e("en/python/guides/a", 1)]);
  const install = pages.find((p) => p.page === "install")!;
  const a = pages.find((p) => p.page === "a")!;
  assert.equal(prevNext(pages, install).next, a);
  assert.equal(prevNext(pages, a).prev, install);
  assert.equal(prevNext(pages, install).prev, undefined);
});

test("tab switch: shared page to its twin, counterpart, else first page", () => {
  const { pages } = buildDocs([
    e("en/shared/concepts/regions"),
    e("en/grasshopper/getting-started/install", 1),
    e("en/grasshopper/guides/sizing", 1, { counterpart: "guides/sizing-eta" }),
    e("en/python/getting-started/install", 1),
    e("en/python/guides/sizing-eta", 1),
    e("en/python/guides/ifc", 2),
  ]);
  const get = (slug: string) => pages.find((p) => p.slug === slug)!;
  assert.equal(switchTarget(pages, get("python/concepts/regions"))!.slug, "grasshopper/concepts/regions");
  assert.equal(switchTarget(pages, get("grasshopper/guides/sizing"))!.slug, "python/guides/sizing-eta");
  assert.equal(switchTarget(pages, get("python/guides/ifc"))!.slug, "grasshopper/getting-started/install");
});

test("prev/next find the current page by slug, not object identity", () => {
  const { pages } = buildDocs([e("en/python/getting-started/install", 1), e("en/python/guides/a", 1)]);
  const install = pages.find((p) => p.page === "install")!;
  const a = pages.find((p) => p.page === "a")!;
  assert.equal(prevNext(pages, { ...a }).prev, install);
  assert.equal(prevNext(pages, { ...install }).next, a);
});

test("a concepts section outside shared/ is rejected", () => {
  assert.throws(
    () => buildDocs([e("en/python/concepts/x")]),
    (err: Error) => /concepts.*shared/.test(err.message),
  );
});
