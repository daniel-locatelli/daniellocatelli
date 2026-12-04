/**
 * Deck CLI for agents and for hand-testing. Run from the site root:
 *   node --import tsx src/scripts/deck.ts <command> <deck key> ...   (pnpm deck ... is humans only: pnpm adds lines to stdout)
 * DECK_ROOT overrides the site root (tests, the agent-loop slice).
 * See docs/slides/AUTHORING.md and the creating-presentations skill.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { cancelMessage, chapterDump, deckState, postMessage, repair, saveNotes, sendChapter, stampDeck } from "../lib/deck/actions";
import { adoptDeck, proposeChapters, type AdoptPlan } from "../lib/deck/adopt";
import { appendLog, project, readLog, type NewEntry } from "../lib/deck/log";
import { CHAPTER_ID, MSG_ID, repoRoot, resolveDeck, SLIDE_ID } from "../lib/deck/paths";
import { EXIT, getSlide, insertAfter, putSlide, readDeck, removeSlide, SpliceError } from "../lib/deck/splice";
import { sketchProblems } from "../lib/deck/sketch";
import { watchDeck } from "../lib/deck/watch";

type LogReply = Extract<NewEntry, { type: "reply" }>;

class CliError extends Error { constructor(public exit: number, message: string) { super(message); } }

const USAGE = `usage: deck <command> <deck key> ...
  watch | get | put | insert-after | delete | log | status | state | chapter |
  send-chapter | message | notes | cancel | repair | stamp | adopt | sketch-check   (see the plan's CLI table)
stamp writes the missing slide and chapter ids and prints {"changed":true|false}; run it first on a deck without ids.
adopt <key> stamps missing ids and prints chapter proposals; adopt <key> --apply <plan.json> ({"chapters":[{"id","title"}],"style"}) opens those chapters and sets Style:, refusing any other change.
sketch-check <key> prints {"problems":[...]}; exit 11 when the sketch is incomplete.
exit codes beyond the table: 9 = already-spliced (get on a message that already put this slide: do not apply it again); 10 = locked, try again (also message); 1 = uncoded error (message on stderr); 2 = bad or missing args, or an unknown message.
Agents and scripts run 'node --import tsx src/scripts/deck.ts' directly: 'pnpm deck' adds its own lines to stdout.`;

function need(v: string | undefined, re: RegExp, what: string): string {
  if (!v || !re.test(v)) throw new CliError(2, `bad or missing ${what}: '${v ?? ""}'`);
  return v;
}
const print = (v: unknown) => process.stdout.write((typeof v === "string" ? v : JSON.stringify(v)) + "\n");
const importsFrom = (file?: string) => (file ? readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l.trim()) : undefined);

async function main(): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
    allowPositionals: true,
    options: {
      msg: { type: "string" }, imports: { type: "string" }, status: { type: "string" }, reason: { type: "string" },
      reply: { type: "string" }, chapter: { type: "string" }, slide: { type: "string" }, deck: { type: "boolean" },
      history: { type: "boolean" }, clear: { type: "boolean" }, interval: { type: "string" }, apply: { type: "string" },
    },
    });
  } catch (e) { throw new CliError(2, (e as Error).message); }
  const { values, positionals } = parsed;
  const [cmd, key, arg, arg2] = positionals;
  if (!cmd || !key) throw new CliError(2, USAGE);
  let ref;
  try { ref = resolveDeck(repoRoot(), key); } catch (e) { throw new CliError(2, (e as Error).message); }

  switch (cmd) {
    case "watch":
      await watchDeck(ref, { emit: (l) => process.stdout.write(l + "\n"), intervalMs: Number(values.interval) > 0 ? Number(values.interval) : 500 });
      return;
    case "get":
      process.stdout.write((await getSlide(ref, need(arg, SLIDE_ID, "slide id"), need(values.msg, MSG_ID, "--msg"))).body);
      return;
    case "put":
      print(await putSlide(ref, need(arg, SLIDE_ID, "slide id"), need(values.msg, MSG_ID, "--msg"), { imports: importsFrom(values.imports) }));
      return;
    case "insert-after":
      print({ id: await insertAfter(ref, need(arg, SLIDE_ID, "slide id"), need(values.msg, MSG_ID, "--msg"), { imports: importsFrom(values.imports) }) });
      return;
    case "delete":
      await removeSlide(ref, need(arg, SLIDE_ID, "slide id"), need(values.msg, MSG_ID, "--msg"));
      print({ ok: true });
      return;
    case "log": {
      if (values.reply === undefined && !values.status) throw new CliError(2, "log needs --status or --reply");
      // Validate everything before appending anything, so a refused status leaves no stray reply.
      let status: { msgId: string; st: "working" | "done" | "failed" } | undefined;
      if (values.status) {
        const msgId = need(arg, MSG_ID, "message id");
        const st = values.status;
        if (st !== "working" && st !== "done" && st !== "failed") throw new CliError(2, `bad --status '${st}'`);
        const m = project(readLog(ref).entries.map((e) => e.entry)).messages.get(msgId);
        if (!m) throw new CliError(2, `unknown message ${msgId}`);
        if (m.status === "cancelled") throw new CliError(7, `cancelled: Daniel cancelled ${msgId}; skip it`);
        if (st === "working" && (m.status === "done" || m.status === "failed")) {
          throw new CliError(8, `already-finished: ${msgId} is ${m.status}; skip it`);
        }
        status = { msgId, st };
      }
      let reply: LogReply | undefined;
      if (values.reply !== undefined) {
        reply = values.chapter
          ? { type: "reply", chapterId: need(values.chapter, CHAPTER_ID, "--chapter"), text: values.reply }
          : { type: "reply", msgId: need(arg, MSG_ID, "message id"), text: values.reply };
      }
      if (reply) appendLog(ref, reply);
      if (status) appendLog(ref, { type: "status", msgId: status.msgId, status: status.st, reason: values.reason });
      print({ ok: true });
      return;
    }
    case "status": {
      const m = project(readLog(ref).entries.map((e) => e.entry)).messages.get(need(arg, MSG_ID, "message id"));
      print(m?.status ?? "unknown");
      return;
    }
    case "state":
      print(deckState(ref));
      return;
    case "chapter":
      print(chapterDump(ref, need(arg, CHAPTER_ID, "chapter id"), !!values.history));
      return;
    case "send-chapter":
      print(await sendChapter(ref, need(arg, CHAPTER_ID, "chapter id")));
      return;
    case "message": {
      if (!arg) throw new CliError(2, "missing message text");
      const input = values.slide
        ? { kind: "slide" as const, id: need(values.slide, SLIDE_ID, "--slide"), text: arg }
        : values.chapter
          ? { kind: "chapter" as const, chapterId: need(values.chapter, CHAPTER_ID, "--chapter"), text: arg }
          : values.deck
            ? { kind: "deck" as const, text: arg }
            : null;
      if (!input) throw new CliError(2, "message needs --slide, --chapter or --deck");
      print({ msgId: await postMessage(ref, input) });
      return;
    }
    case "notes": {
      const slide = need(arg, SLIDE_ID, "slide id");
      if (values.clear) {
        if (arg2 !== undefined) throw new CliError(2, "notes: give text or --clear, not both");
        await saveNotes(ref, slide, undefined);
      } else {
        if (arg2 === undefined) throw new CliError(2, "notes needs text (use --clear to remove the notes)");
        await saveNotes(ref, slide, arg2);
      }
      print({ ok: true });
      return;
    }
    case "cancel":
      await cancelMessage(ref, need(arg, MSG_ID, "message id"));
      print({ ok: true });
      return;
    case "repair":
      print({ removed: await repair(ref) });
      return;
    case "stamp":
      print({ changed: await stampDeck(ref) });
      return;
    case "adopt": {
      if (values.apply !== undefined) {
        if (!values.apply) throw new CliError(2, "--apply: needs a plan file path");
        let plan: AdoptPlan;
        try { plan = JSON.parse(readFileSync(values.apply, "utf8")) as AdoptPlan; }
        catch (e) { throw new CliError(2, `--apply: ${(e as Error).message}`); }
        if (!Array.isArray(plan?.chapters)) throw new CliError(2, "--apply: the file needs a 'chapters' array");
        print(await adoptDeck(ref, plan));
        return;
      }
      await stampDeck(ref);
      print(proposeChapters(readDeck(ref)));
      return;
    }
    case "sketch-check": {
      const problems = sketchProblems(readDeck(ref));
      print({ problems });
      if (problems.length) process.exitCode = 11;
      return;
    }
    default:
      throw new CliError(2, USAGE);
  }
}

main().catch((e: unknown) => {
  if (e instanceof SpliceError) { process.stderr.write(`${e.code}: ${e.message}\n`); process.exitCode = EXIT[e.code]; return; }
  if (e instanceof CliError) { process.stderr.write(`${e.message}\n`); process.exitCode = e.exit; return; }
  process.stderr.write(`${(e as Error)?.message ?? e}\n`);
  process.exitCode = 1;
});
