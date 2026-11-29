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
