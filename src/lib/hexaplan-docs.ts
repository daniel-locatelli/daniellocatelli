/**
 * Pure logic for the hexaplan documentation section (/hexaplan/docs/).
 * Spec: hexaplan repo, docs/superpowers/specs/2026-11-25-hexaplan-docs-design.md, section 4.
 * The folder path is the identifier: <locale>/<tree>/<section>/<page>, or
 * <locale>/shared/concepts/<page> for a page shown in both trees.
 */
import { siteConfig } from "@/config/site";

export const TREES = ["grasshopper", "python"] as const;
export type Tree = (typeof TREES)[number];
export const TREE_LABELS: Record<Tree, string> = { grasshopper: "Grasshopper", python: "Python" };
export const CANONICAL_TREE: Tree = "grasshopper";

export const SECTIONS = {
  "getting-started": { label: "Getting started", order: 1 },
  guides: { label: "Guides", order: 2 },
  examples: { label: "Examples", order: 3 },
  concepts: { label: "Concepts", order: 4 },
  components: { label: "Components", order: 5 },
  api: { label: "API reference", order: 6 },
  cli: { label: "CLI reference", order: 7 },
} as const;
export type SectionId = keyof typeof SECTIONS;

/** Every docs page body carries this, so the leak check can find docs text anywhere in dist/. */
export const SENTINEL = "<!-- hexaplan-docs -->";

export interface DocEntry {
  id: string;
  body?: string;
  data: { title: string; description: string; order: number; counterpart?: string };
}

export interface DocPage {
  locale: string;
  tree: Tree;
  section: SectionId;
  page: string;
  slug: string;
  shared: boolean;
  canonical: boolean;
  entry: DocEntry;
}

const isTree = (s: string): s is Tree => (TREES as readonly string[]).includes(s);
const isSection = (s: string): s is SectionId => Object.hasOwn(SECTIONS, s);

export function buildDocs(entries: DocEntry[]): { pages: DocPage[]; indexes: Map<string, DocEntry> } {
  const problems: string[] = [];
  const pages: DocPage[] = [];
  const indexes = new Map<string, DocEntry>();

  for (const entry of entries) {
    const [locale, ...rest] = entry.id.split("/");
    if (!entry.body?.includes(SENTINEL)) problems.push(`${entry.id}: sentinel ${SENTINEL} missing from the body`);
    if (rest.length === 0 || (rest.length === 1 && rest[0] === "index")) {
      indexes.set(locale, entry);
      continue;
    }
    if (rest.length !== 3) {
      problems.push(`${entry.id}: wrong depth (expected <tree>/<section>/<page> or shared/concepts/<page>)`);
      continue;
    }
    const [tree, section, page] = rest;
    if (tree === "shared") {
      if (section !== "concepts") {
        problems.push(`${entry.id}: shared pages must be concepts`);
        continue;
      }
      for (const t of TREES)
        pages.push({ locale, tree: t, section, page, slug: `${t}/${section}/${page}`, shared: true, canonical: t === CANONICAL_TREE, entry });
      continue;
    }
    if (!isTree(tree)) {
      problems.push(`${entry.id}: unknown tree "${tree}"`);
      continue;
    }
    if (!isSection(section)) {
      problems.push(`${entry.id}: unknown section "${section}"`);
      continue;
    }
    if (section === "concepts") problems.push(`${entry.id}: concepts are shared, put the page under ${locale}/shared/concepts/`);
    pages.push({ locale, tree, section, page, slug: `${tree}/${section}/${page}`, shared: false, canonical: true, entry });
  }

  const seen = new Map<string, string>();
  for (const p of pages) {
    const key = `${p.locale}/${p.slug}`;
    const prior = seen.get(key);
    if (prior && prior !== p.entry.id) problems.push(`duplicate URL ${key}: ${prior} and ${p.entry.id}`);
    else seen.set(key, p.entry.id);
  }
  for (const p of pages) {
    const c = p.entry.data.counterpart;
    if (!c || p.shared) continue;
    const other = otherTree(p.tree);
    if (!pages.some((q) => q.locale === p.locale && q.slug === `${other}/${c}`))
      problems.push(`${p.entry.id}: counterpart "${c}" does not exist in the ${other} tree`);
  }

  if (problems.length) throw new Error(`hexaplan docs:\n  ${problems.join("\n  ")}`);
  return { pages, indexes };
}

export const otherTree = (t: Tree): Tree => (t === "grasshopper" ? "python" : "grasshopper");

export function docsUrl(locale: string, slug?: string): string {
  const prefix = locale === siteConfig.defaultLocale ? "" : `/${locale}`;
  return `${prefix}/hexaplan/docs/${slug ? `${slug}/` : ""}`;
}

export function sidebarFor(pages: DocPage[], locale: string, tree: Tree) {
  const mine = pages.filter((p) => p.locale === locale && p.tree === tree);
  return (Object.keys(SECTIONS) as SectionId[])
    .sort((a, b) => SECTIONS[a].order - SECTIONS[b].order)
    .map((id) => ({
      id,
      label: SECTIONS[id].label,
      items: mine.filter((p) => p.section === id).sort((a, b) => a.entry.data.order - b.entry.data.order || a.page.localeCompare(b.page)),
    }))
    .filter((s) => s.items.length > 0);
}

const flat = (pages: DocPage[], locale: string, tree: Tree) => sidebarFor(pages, locale, tree).flatMap((s) => s.items);

export function prevNext(pages: DocPage[], current: DocPage): { prev?: DocPage; next?: DocPage } {
  const list = flat(pages, current.locale, current.tree);
  const i = list.findIndex((p) => p.slug === current.slug);
  return { prev: i > 0 ? list[i - 1] : undefined, next: i >= 0 && i < list.length - 1 ? list[i + 1] : undefined };
}

export function switchTarget(pages: DocPage[], current: DocPage): DocPage | undefined {
  const other = otherTree(current.tree);
  const inOther = pages.filter((p) => p.locale === current.locale && p.tree === other);
  const find = (slug: string) => inOther.find((p) => p.slug === slug);
  if (current.shared) return find(`${other}/${current.section}/${current.page}`);
  const c = current.entry.data.counterpart;
  return (c && find(`${other}/${c}`)) || flat(pages, current.locale, other)[0];
}
