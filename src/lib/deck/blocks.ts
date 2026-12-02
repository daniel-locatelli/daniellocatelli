import { createHash, randomBytes } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { DeckError, DeckParseError } from "./errors";

// One parser for deck.mdx files. A deck is a list of segments whose texts,
// concatenated, are exactly the file: a header (frontmatter, imports and
// anything before the first slide), slides (a YAML fence or a top-level
// <Slide>…</Slide>, each with the blank and single-line {/* */} comment lines
// directly above it as `leading`), and fixed "other" text between slides
// (e.g. <style> blocks). See docs/slides/AUTHORING.md.

export type SlideSyntax = "yaml" | "jsx";
export interface SlideSeg { kind: "slide"; leading: string; body: string; syntax: SlideSyntax }
export interface TextSeg { kind: "header" | "other"; text: string }
export type Segment = SlideSeg | TextSeg;
export interface Deck { segments: Segment[]; eol: string }

const SLIDE_OPEN = /^<Slide(?=[\s>/]|$)/;
const LEADING_LINE = /^\s*(\{\/\*.*\*\/\}\s*)?$/;

export function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

export const bare = (line: string): string => line.replace(/\r?\n$/, "");

/** `p` is at `{`; returns the index just past the matching `}`. */
export function skipBraces(s: string, p: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (; p < s.length; p++) {
    const c = s[p];
    if (quote) {
      if (c === "\\") { p++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return p + 1;
  }
  return s.length;
}

/** `start` is at `<`; returns the index just past the closing `>` of that tag. */
export function tagEnd(text: string, start: number): { end: number; selfClosing: boolean } | null {
  let p = start + 1;
  while (p < text.length) {
    const c = text[p];
    if (c === '"' || c === "'") {
      const q = text.indexOf(c, p + 1);
      if (q < 0) return null;
      p = q + 1;
      continue;
    }
    if (c === "{") { p = skipBraces(text, p); continue; }
    if (c === ">") {
      let q = p - 1;
      while (q > start && /\s/.test(text[q])) q--;
      return { end: p + 1, selfClosing: text[q] === "/" };
    }
    p++;
  }
  return null;
}

function jsxSlideEnd(text: string, start: number): number {
  const open = tagEnd(text, start);
  if (!open) return -1;
  if (open.selfClosing) return open.end;
  const re = /<Slide(?=[\s>/])|<\/Slide\s*>/g;
  re.lastIndex = open.end;
  let depth = 1;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0].startsWith("</")) {
      if (--depth === 0) return m.index + m[0].length;
    } else {
      const t = tagEnd(text, m.index);
      if (!t) return -1;
      if (!t.selfClosing) depth++;
      re.lastIndex = t.end;
    }
  }
  return -1;
}

export function parseDeck(text: string, opts: { frontmatter?: boolean } = {}): Deck {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = splitLines(text);
  const starts: number[] = [];
  let off = 0;
  for (const l of lines) { starts.push(off); off += l.length; }
  const lineAt = (charIdx: number): number => {
    let i = 0;
    while (i + 1 < starts.length && starts[i + 1] <= charIdx) i++;
    return i;
  };

  let i = 0;
  if (opts.frontmatter !== false && lines.length > 0 && bare(lines[0]) === "---") {
    let j = 1;
    while (j < lines.length && bare(lines[j]) !== "---") j++;
    i = Math.min(j + 1, lines.length);
  }
  const bodyStart = i;

  const found: { start: number; end: number; syntax: SlideSyntax }[] = [];
  while (i < lines.length) {
    const l = bare(lines[i]);
    if (l === "---") {
      let j = i + 1;
      while (j < lines.length && bare(lines[j]) !== "---") j++;
      if (j >= lines.length) break;
      found.push({ start: i, end: j + 1, syntax: "yaml" });
      i = j + 1;
    } else if (SLIDE_OPEN.test(l)) {
      const endChar = jsxSlideEnd(text, starts[i]);
      if (endChar < 0) break;
      const j = lineAt(endChar - 1);
      found.push({ start: i, end: j + 1, syntax: "jsx" });
      i = j + 1;
    } else {
      i++;
    }
  }

  const join = (a: number, b: number) => lines.slice(a, b).join("");
  const segments: Segment[] = [];
  let prev = 0;
  found.forEach((s, k) => {
    const floor = k === 0 ? bodyStart : prev;
    let lead = s.start;
    while (lead > floor && LEADING_LINE.test(bare(lines[lead - 1]))) lead--;
    if (k === 0) segments.push({ kind: "header", text: join(0, lead) });
    else if (lead > prev) segments.push({ kind: "other", text: join(prev, lead) });
    segments.push({ kind: "slide", leading: join(lead, s.start), body: join(s.start, s.end), syntax: s.syntax });
    prev = s.end;
  });
  if (found.length === 0) segments.push({ kind: "header", text });
  else if (prev < lines.length) segments.push({ kind: "other", text: join(prev, lines.length) });
  return { segments, eol };
}

export function serializeDeck(deck: Deck): string {
  return deck.segments.map((s) => (s.kind === "slide" ? s.leading + s.body : s.text)).join("");
}

/** The blank and comment lines at the end of a text, which would be the `leading` of a slide put behind it. */
export function trailingLead(text: string): string {
  const lines = splitLines(text);
  let k = lines.length;
  while (k > 0 && LEADING_LINE.test(bare(lines[k - 1]))) k--;
  return lines.slice(k).join("");
}

export function slideSegs(deck: Deck): SlideSeg[] {
  return deck.segments.filter((s): s is SlideSeg => s.kind === "slide");
}

/** A worker's output file: exactly one slide, nothing else but blank lines. */
export function parseSingleSlide(text: string): SlideSeg {
  const d = parseDeck(text, { frontmatter: false });
  const slides = slideSegs(d);
  const stray = d.segments.some((s) => s.kind !== "slide" && s.text.trim() !== "");
  const strayLead = slides.some((s) => s.leading.trim() !== "");
  if (slides.length !== 1 || stray || strayLead) {
    throw new Error("the file must contain exactly one slide (a YAML fence or one <Slide>…</Slide>) and nothing else");
  }
  return { ...slides[0], leading: "" };
}

// --- Fields ---------------------------------------------------------------

export type Field = "id" | "chapter" | "chapterId" | "prompt";
const META_ORDER: Field[] = ["id", "chapter", "chapterId", "prompt"];
export const FRONT = { chapterId: "c-front", title: "Front" } as const;

function yamlParts(body: string) {
  const lines = splitLines(body);
  return { open: lines[0], inner: lines.slice(1, -1), close: lines[lines.length - 1] };
}

function yamlObject(body: string): Record<string, unknown> {
  let v: unknown;
  try {
    v = parseYaml(yamlParts(body).inner.join(""));
  } catch (e) {
    const first = bare(splitLines(body)[1] ?? "").slice(0, 40);
    throw new DeckParseError(`slide YAML does not parse (near "${first}"): ${(e as Error).message.split("\n")[0]}`);
  }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

const jsonExpr = (v: string): string => JSON.stringify(v).replace(/</g, "\\u003c");

/** Whether the field is written on the slide at all, whatever its value; never parses the YAML, so never throws on it. */
export function hasField(seg: SlideSeg, f: Field): boolean {
  return hasRaw(seg, f);
}

function hasRaw(seg: SlideSeg, f: Field): boolean {
  if (seg.syntax === "yaml") return keyExtent(yamlParts(seg.body).inner, f) !== null;
  return attrs(openTag(seg.body).tag).some((x) => x.name === f);
}

/** Whether the field is written with a value; `chapter:`, `chapter: ~` and `chapter={null}` have none. */
function hasValue(seg: SlideSeg, f: Field): boolean {
  if (seg.syntax === "yaml") return yamlObject(seg.body)[f] != null;
  return hasRaw(seg, f) && !/^\{\s*(null|undefined)\s*\}$/.test(rawOf(seg, f)!);
}

/** Whether a chapter starts at this slide; its title need not be plain text. */
export const opensChapter = (seg: SlideSeg): boolean => hasValue(seg, "chapter") || hasValue(seg, "chapterId");

function keyExtent(inner: string[], key: string): [number, number] | null {
  const re = new RegExp(`^${key}:(\\s|$)`);
  const s = inner.findIndex((l) => re.test(l));
  if (s < 0) return null;
  let e = s + 1;
  while (e < inner.length && /^\s/.test(inner[e])) e++;
  while (e > s + 1 && /^\r?\n$/.test(inner[e - 1])) e--;
  return [s, e];
}

const YAML_WORDS = /^(y|n|yes|no|on|off|true|false|null)$/i;

/** Safe as an unquoted YAML scalar: plain characters only, and it parses back to the same string. */
function isPlain(v: string): boolean {
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.,/()-]*$/u.test(v) || v.endsWith(" ") || YAML_WORDS.test(v)) return false;
  try { return parseYaml(v) === v; } catch { return false; }
}

function yamlLines(key: string, value: string, eol: string): string[] {
  if (value.includes("\n") && !/^\s/.test(value) && !value.endsWith("\n")) {
    return [`${key}: |-${eol}`, ...value.split("\n").map((l) => (l.length ? `  ${l.replace(/\r$/, "")}` : "") + eol)];
  }
  return [`${key}: ${isPlain(value) ? value : JSON.stringify(value)}${eol}`];
}

function setYaml(body: string, key: string, value: string | undefined, eol: string, at: "meta" | "end"): string {
  const { open, inner, close } = yamlParts(body);
  const ext = keyExtent(inner, key);
  const out = ext ? [...inner.slice(0, ext[0]), ...inner.slice(ext[1])] : [...inner];
  if (value !== undefined) {
    let pos: number;
    if (ext) pos = ext[0];
    else if (at === "end") pos = out.length;
    else {
      pos = 0;
      for (const k of META_ORDER.slice(0, META_ORDER.indexOf(key as Field))) {
        const e2 = keyExtent(out, k);
        if (e2) pos = Math.max(pos, e2[1]);
      }
    }
    out.splice(pos, 0, ...yamlLines(key, value, eol));
  }
  return open + out.join("") + close;
}

interface Attr { name: string; start: number; end: number; raw: string }

function openTag(body: string) {
  const t = tagEnd(body, 0);
  if (!t) throw new DeckParseError("unterminated <Slide> tag");
  return { tag: body.slice(0, t.end), rest: body.slice(t.end), selfClosing: t.selfClosing };
}

function attrs(tag: string): Attr[] {
  const out: Attr[] = [];
  let p = "<Slide".length;
  while (p < tag.length) {
    while (p < tag.length && /\s/.test(tag[p])) p++;
    if (tag[p] === "/" || tag[p] === ">" || p >= tag.length) break;
    if (tag[p] === "{") { p = skipBraces(tag, p); continue; }
    const s = p;
    while (p < tag.length && /[\w:.-]/.test(tag[p])) p++;
    if (p === s) { p++; continue; }
    const name = tag.slice(s, p);
    let raw = "";
    if (tag[p] === "=") {
      p++;
      const vs = p;
      if (tag[p] === '"' || tag[p] === "'") p = tag.indexOf(tag[p], p + 1) + 1;
      else if (tag[p] === "{") p = skipBraces(tag, p);
      raw = tag.slice(vs, p);
    }
    out.push({ name, start: s, end: p, raw });
  }
  return out;
}

function attrValue(raw: string): string | undefined {
  if (raw.startsWith('"') || raw.startsWith("'")) return raw.slice(1, -1);
  if (raw.startsWith("{")) {
    const expr = raw.slice(1, -1).trim();
    if (expr.startsWith('"')) { try { return JSON.parse(expr); } catch { return undefined; } }
    if (/^'[^'\\]*'$/.test(expr) || /^`[^`$\\]*`$/.test(expr)) return expr.slice(1, -1);
  }
  return undefined;
}

const jsxValue = (value: string): string => /^[^"\n\r{}<>&\\]*$/.test(value) ? `"${value}"` : `{${jsonExpr(value)}}`;

function setJsxAttr(body: string, name: string, value: string | undefined): string {
  const { tag, rest } = openTag(body);
  let t = tag;
  const a = attrs(t).find((x) => x.name === name);
  if (a && value !== undefined) return t.slice(0, a.start) + `${name}=${jsxValue(value)}` + t.slice(a.end) + rest;
  if (a) {
    let s = a.start;
    while (s > 0 && /[ \t]/.test(t[s - 1])) s--;
    let e = a.end;
    // Alone on its line: take the line break too.
    if (t[s - 1] === "\n" && /^[ \t]*\r?\n/.test(t.slice(e))) e += t.slice(e).match(/^[ \t]*\r?\n/)![0].length;
    t = t.slice(0, s) + t.slice(e);
  }
  if (value !== undefined) {
    const v = jsxValue(value);
    let pos = "<Slide".length;
    for (const k of META_ORDER.slice(0, META_ORDER.indexOf(name as Field))) {
      const b = attrs(t).find((x) => x.name === k);
      if (b) pos = Math.max(pos, b.end);
    }
    t = t.slice(0, pos) + ` ${name}=${v}` + t.slice(pos);
  }
  return t + rest;
}

export function getField(seg: SlideSeg, f: Field): string | undefined {
  if (seg.syntax === "yaml") {
    const v = yamlObject(seg.body)[f];
    return typeof v === "string" ? v : undefined;
  }
  const a = attrs(openTag(seg.body).tag).find((x) => x.name === f);
  return a ? attrValue(a.raw) : undefined;
}

export function setField(seg: SlideSeg, f: Field, v: string | undefined, eol = "\n"): SlideSeg {
  if (v === undefined ? !hasRaw(seg, f) : sameValue(() => getField(seg, f), v)) return seg;
  const body = seg.syntax === "yaml" ? setYaml(seg.body, f, v, eol, "meta") : setJsxAttr(seg.body, f, v);
  return { ...seg, body };
}

/** Unparsable YAML never counts as "the same": the write goes ahead and the compile check reports it. */
function sameValue(read: () => string | undefined, v: string): boolean {
  try { return read() === v; } catch { return false; }
}

// --- Notes ----------------------------------------------------------------

const NOTES_RE = /<SlideNotes(\s[^>]*)?>([\s\S]*?)<\/SlideNotes>/;

export function getNotes(seg: SlideSeg): string | undefined {
  if (seg.syntax === "yaml") {
    const v = yamlObject(seg.body).notes;
    return typeof v === "string" ? v : undefined;
  }
  const m = seg.body.match(NOTES_RE);
  if (!m) return undefined;
  const text = m[2].trim();
  const expr = text.match(/^\{\s*("(?:[^"\\]|\\.)*")\s*\}$/s);
  if (expr) { try { return JSON.parse(expr[1]); } catch { return text; } }
  return text;
}

export function setNotes(seg: SlideSeg, v: string | undefined, eol = "\n"): SlideSeg {
  if (v !== undefined && sameValue(() => getNotes(seg), v)) return seg;
  if (seg.syntax === "yaml") return { ...seg, body: setYaml(seg.body, "notes", v, eol, "end") };
  const body = seg.body;
  const el = v === undefined ? "" : `<SlideNotes>{${jsonExpr(v)}}</SlideNotes>`;
  const m = body.match(NOTES_RE);
  if (m) {
    if (v !== undefined) {
      // Plain text stays plain only where MDX cannot read markup or typography into it.
      const keep = v === v.trim() && !m[2].trim().startsWith("{") && /^[\p{L}\p{N}][\p{L}\p{N} ,;?!().%-]*$/u.test(v) && !/\.\.|--|www\./i.test(v);
      const inner = keep ? v : `{${jsonExpr(v)}}`;
      return { ...seg, body: body.replace(NOTES_RE, () => `<SlideNotes${m[1] ?? ""}>${inner}</SlideNotes>`) };
    }
    const s = m.index!;
    const e = s + m[0].length;
    const ls = body.lastIndexOf("\n", s - 1) + 1;
    const le = body.indexOf("\n", e);
    if (body.slice(ls, s).trim() === "" && le >= 0 && body.slice(e, le).trim() === "") {
      return { ...seg, body: body.slice(0, ls) + body.slice(le + 1) };
    }
    return { ...seg, body: body.slice(0, s) + body.slice(e) };
  }
  if (!el) return seg;
  const { tag, rest, selfClosing } = openTag(body);
  if (selfClosing) {
    return { ...seg, body: tag.replace(/\s*\/>$/, ">") + eol + "  " + el + eol + "</Slide>" + rest };
  }
  const close = body.lastIndexOf("</Slide");
  const ls = body.lastIndexOf("\n", close - 1) + 1;
  if (ls <= tag.length) return { ...seg, body: body.slice(0, close) + el + body.slice(close) };
  return { ...seg, body: body.slice(0, ls) + "  " + el + eol + body.slice(ls) };
}

/** `to` with the <SlideNotes> element of `from`, source and all; both slides are JSX. */
export function copyJsxNotes(to: SlideSeg, from: SlideSeg, eol = "\n"): SlideSeg {
  const raw = rawOf(from, "notes");
  const out = setNotes(to, raw === undefined ? undefined : "x", eol);
  return raw === undefined ? out : { ...out, body: out.body.replace(NOTES_RE, () => raw) };
}

/** The source of a field or of the notes, or undefined when the slide has none; never parses the YAML. */
export function rawOf(seg: SlideSeg, k: Field | "notes"): string | undefined {
  if (seg.syntax === "yaml") {
    const { inner } = yamlParts(seg.body);
    const ext = keyExtent(inner, k);
    return ext ? inner.slice(...ext).join("") : undefined;
  }
  if (k === "notes") return seg.body.match(NOTES_RE)?.[0];
  return attrs(openTag(seg.body).tag).find((x) => x.name === k)?.raw;
}

/** `seg` with the field written as `raw`, the source `rawOf` gives for a slide of the same syntax. */
function setRaw(seg: SlideSeg, f: Field, raw: string, eol: string): SlideSeg {
  const s = setField(seg, f, "x", eol);
  if (s.syntax === "yaml") {
    const { open, inner, close } = yamlParts(s.body);
    const [from, to] = keyExtent(inner, f)!;
    return { ...s, body: open + [...inner.slice(0, from), raw, ...inner.slice(to)].join("") + close };
  }
  const { tag, rest } = openTag(s.body);
  const a = attrs(tag).find((x) => x.name === f)!;
  return { ...s, body: tag.slice(0, a.start) + (raw ? `${f}=${raw}` : f) + tag.slice(a.end) + rest };
}

/**
 * `to` with exactly the chapter fields of `from`, in the place of its own: as they are written when both slides have the
 * same syntax, else as text. Refuses a title that only means the same as source (a number, an expression, JSX entities).
 */
export function copyOpener(to: SlideSeg, from: SlideSeg, eol = "\n"): SlideSeg {
  let out = to;
  for (const f of ["chapter", "chapterId"] as const) {
    const raw = rawOf(from, f);
    const text = getField(from, f);
    if (raw !== undefined && to.syntax === from.syntax) out = setRaw(out, f, raw, eol);
    else if (!hasValue(from, f)) out = setField(out, f, undefined, eol);
    else if (text !== undefined && !(from.syntax === "jsx" && /^["'][^]*(&#?\w+;|\n)/.test(raw ?? ""))) {
      // By way of "x": a value that reads the same can mean something else in the other syntax.
      out = setField(setField(out, f, "x", eol), f, text, eol);
    } else {
      const [a, b] = [getField(from, "id"), getField(to, "id")];
      const kind = from.syntax === "jsx" ? "a <Slide> element" : "a YAML fence";
      throw new DeckError("conflict", a === b
        ? `the ${f} of slide ${a} is not plain text and only works in the syntax it is written in; keep the slide ${kind}, or rename the chapter to plain text first`
        : `the ${f} of slide ${a} is not plain text and cannot go to slide ${b}; write it there in the file first`);
    }
  }
  return out;
}

// --- Identity, chapters, edits --------------------------------------------

export function hashBody(body: string): string {
  return createHash("sha256").update(body.replace(/\r\n/g, "\n")).digest("hex").slice(0, 16);
}

function rand4(): string {
  return (randomBytes(4).readUInt32BE() % 36 ** 4).toString(36).padStart(4, "0");
}

function usedIds(deck: Deck): Set<string> {
  const ids = new Set<string>();
  for (const s of slideSegs(deck)) {
    for (const f of ["id", "chapterId"] as const) {
      const v = getField(s, f);
      if (v) ids.add(v);
    }
  }
  return ids;
}

export function newSlideId(deck: Deck): string {
  const used = usedIds(deck);
  for (;;) { const id = `s-${rand4()}`; if (!used.has(id)) return id; }
}

export function newChapterId(deck: Deck): string {
  const used = usedIds(deck);
  for (;;) { const id = `c-${rand4()}`; if (!used.has(id) && id !== FRONT.chapterId) return id; }
}

export function slideIndex(deck: Deck, id: string): number {
  return deck.segments.findIndex((s) => s.kind === "slide" && getField(s, "id") === id);
}

export function chaptersOf(deck: Deck): { chapterId: string; title: string; segIndexes: number[] }[] {
  const out: { chapterId: string; title: string; segIndexes: number[] }[] = [];
  let cur = { chapterId: FRONT.chapterId as string, title: FRONT.title as string, segIndexes: [] as number[] };
  deck.segments.forEach((s, i) => {
    if (s.kind !== "slide") return;
    if (opensChapter(s)) {
      const title = getField(s, "chapter");
      const chapterId = getField(s, "chapterId");
      if (cur.segIndexes.length) out.push(cur);
      cur = { chapterId: chapterId ?? "", title: title ?? chapterId ?? "", segIndexes: [] };
    }
    cur.segIndexes.push(i);
  });
  if (cur.segIndexes.length) out.push(cur);
  return out;
}

function assertSlideIndex(deck: Deck, i: number): void {
  if (deck.segments[i]?.kind !== "slide") throw new Error(`segment ${i} is not a slide`);
}

export function replaceSlideAt(deck: Deck, i: number, seg: SlideSeg): Deck {
  assertSlideIndex(deck, i);
  const segments = [...deck.segments];
  segments[i] = seg;
  return { ...deck, segments };
}

export function ensureIds(deck: Deck): { deck: Deck; changed: boolean } {
  let d = deck;
  let changed = false;
  d.segments.forEach((s, i) => {
    if (s.kind !== "slide") return;
    let seg = d.segments[i] as SlideSeg;
    try {
      for (const f of ["id", "chapterId"] as const) {
        if (hasRaw(seg, f) && !getField(seg, f)) throw new DeckParseError(`${f} is present but not a non-empty string`);
      }
    } catch (e) {
      if (!(e instanceof DeckParseError)) throw e;
      throw new DeckParseError(`segment ${i}: ${e.message}`);
    }
    if (!getField(seg, "id")) { seg = setField(seg, "id", newSlideId(d), d.eol); changed = true; }
    if (hasValue(seg, "chapter") && !getField(seg, "chapterId")) { // also a title that is not a string
      seg = setField(seg, "chapterId", newChapterId(d), d.eol);
      changed = true;
    }
    d = replaceSlideAt(d, i, seg);
  });
  return { deck: d, changed };
}

export function insertSlideAfter(deck: Deck, i: number, seg: SlideSeg): Deck {
  const k = deck.segments[i]?.kind;
  if (k !== "slide" && k !== "header") throw new Error(`index ${i} is not a slide or header segment`);
  const segments = [...deck.segments];
  segments.splice(i + 1, 0, seg);
  return { ...deck, segments };
}

/**
 * The deck without one segment, a slide. Where the text above it would touch what comes below and become one paragraph
 * with it, that text gets a blank line; not the closing fence of the frontmatter.
 */
export function takeOut(deck: Deck, i: number): Deck {
  const segments = deck.segments.filter((_, k) => k !== i);
  const [above, below] = [segments[i - 1], segments[i]];
  if (above && above.kind !== "slide" && below) {
    const last = bare(splitLines(above.text).at(-1) ?? "").trim();
    const next = bare(splitLines(below.kind === "slide" ? below.leading + below.body : below.text)[0] ?? "").trim();
    if (last && last !== "---" && next) segments[i - 1] = { ...above, text: above.text + deck.eol };
  }
  return { ...deck, segments };
}

/** Deletes a slide; a chapter opener hands chapter/chapterId to the chapter's next slide. */
export function deleteSlideAt(deck: Deck, i: number): Deck {
  assertSlideIndex(deck, i);
  const seg = deck.segments[i] as SlideSeg;
  let d = deck;
  if (opensChapter(seg)) {
    const next = d.segments.findIndex((s, k) => k > i && s.kind === "slide");
    if (next >= 0) {
      const n = d.segments[next] as SlideSeg;
      if (!opensChapter(n)) d = replaceSlideAt(d, next, copyOpener(n, seg, d.eol));
    }
  }
  return takeOut(d, i);
}

export const IMPORT_LINE = /^import\s.+\sfrom\s+["'][^"']+["'];?$/;

/** The header's single-line imports, the only kind `mergeImports` adds. */
export function importLines(deck: Deck): string[] {
  const h = deck.segments[0];
  return h?.kind === "header" ? splitLines(h.text).map((l) => l.trim()).filter((l) => IMPORT_LINE.test(l)) : [];
}

export function mergeImports(deck: Deck, lines: string[]): Deck {
  const header = deck.segments[0];
  if (!header || header.kind !== "header") throw new Error("deck has no header segment");
  const hl = splitLines(header.text);
  const existing = new Set(hl.map((l) => bare(l).trim()));
  const add: string[] = [];
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    if (!IMPORT_LINE.test(l)) throw new Error(`not an import line: ${l}`);
    if (!existing.has(l) && !add.includes(l)) add.push(l);
  }
  if (!add.length) return deck;
  let at = -1;
  for (let k = 0; k < hl.length; k++) {
    if (!/^import[\s{*"']/.test(hl[k])) continue;
    // An import can span lines; stop at the quoted source (a trailing comment is fine), never past a blank line, a fence or the next import.
    while (k + 1 < hl.length && !/["'][^"']+["']\s*;?\s*(\/\/.*|\/\*.*\*\/\s*)?$/.test(bare(hl[k])) && bare(hl[k + 1]).trim() !== "" && bare(hl[k + 1]) !== "---" && !/^import[\s{*"']/.test(hl[k + 1])) k++;
    at = k;
  }
  if (at < 0) {
    at = 0;
    if (bare(hl[0] ?? "") === "---") { at = 1; while (at < hl.length && bare(hl[at]) !== "---") at++; }
  }
  hl.splice(at + 1, 0, ...add.map((l) => l + deck.eol));
  const segments = [...deck.segments];
  segments[0] = { kind: "header", text: hl.join("") };
  return { ...deck, segments };
}

const STYLE_LINE = /^Style:(.*?)([ \t]+#.*)?$/;

/** The header's lines and the index of the frontmatter's closing fence, or null when there is none. */
function frontmatter(deck: Deck): { lines: string[]; end: number } | null {
  const h = deck.segments[0];
  if (h?.kind !== "header") return null;
  const lines = splitLines(h.text);
  if (bare(lines[0] ?? "") !== "---") return null;
  const end = lines.findIndex((l, k) => k > 0 && bare(l) === "---");
  return end < 0 ? null : { lines, end };
}

/** The deck frontmatter's `Style:`, see docs/slides/AUTHORING.md. */
export function styleOf(deck: Deck): string | undefined {
  const fm = frontmatter(deck);
  for (const l of fm?.lines.slice(1, fm.end) ?? []) {
    const m = bare(l).match(STYLE_LINE);
    if (m) return m[1].trim().replace(/^(["'])(.*)\1$/, "$2") || undefined;
  }
  return undefined;
}

export function setStyle(deck: Deck, v: string): Deck {
  const fm = frontmatter(deck);
  if (!fm) throw new Error("deck has no frontmatter");
  const at = fm.lines.findIndex((l, k) => k > 0 && k < fm.end && STYLE_LINE.test(bare(l)));
  if (at >= 0) fm.lines[at] = `Style: ${v}${bare(fm.lines[at]).match(STYLE_LINE)![2] ?? ""}${deck.eol}`;
  else fm.lines.splice(fm.end, 0, `Style: ${v}${deck.eol}`);
  return { ...deck, segments: [{ kind: "header", text: fm.lines.join("") }, ...deck.segments.slice(1)] };
}
