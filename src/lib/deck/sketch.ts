import * as B from "./blocks";
import { hasEmDash } from "./splice";

/** What a fresh sketch still lacks (spec B2): Style, a chapter, and on every slide an id and a draft prompt.
 *  Notes are Daniel's alone (he writes what he will say), so a sketch has none and none are required. */
export function sketchProblems(deck: B.Deck): string[] {
  const out: string[] = [];
  if (!B.styleOf(deck)) out.push("no Style: in the frontmatter (a past deck's slug, or new)");
  if (!B.chaptersOf(deck).some((c) => c.chapterId !== B.FRONT.chapterId)) out.push("no chapters: open at least one with chapter: and chapterId:");
  B.slideSegs(deck).forEach((seg, i) => {
    const n = i + 1;
    const prompt = B.getField(seg, "prompt");
    const notes = B.getNotes(seg);
    if (!B.getField(seg, "id")) out.push(`slide ${n} has no id`);
    if (B.opensChapter(seg) && !B.getField(seg, "chapterId")) out.push(`slide ${n} opens chapter '${B.getField(seg, "chapter") ?? ""}' without a chapterId`);
    if (!prompt) out.push(`slide ${n} has no prompt`);
    if (hasEmDash(`${prompt ?? ""}\n${notes ?? ""}`)) out.push(`slide ${n} has an em dash in its prompt or notes`);
  });
  return out;
}
