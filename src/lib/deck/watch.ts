import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repair } from "./actions";
import { BROWSER_TYPES, isOpen, project, readLog, type LogEntry } from "./log";
import { sleep } from "./lock";
import type { DeckRef } from "./paths";

export interface WatchOpts { emit: (line: string) => void; intervalMs?: number; heartbeatMs?: number; signal?: AbortSignal }

function msgIdsOf(e: LogEntry): string[] {
  if (e.type === "chapter-send") return e.msgs.map((m) => m.msgId);
  if ("msgId" in e && e.msgId && BROWSER_TYPES.has(e.type) && e.type !== "cancel") return [e.msgId];
  return [];
}

export async function watchDeck(ref: DeckRef, opts: WatchOpts): Promise<void> {
  mkdirSync(ref.work, { recursive: true });
  await repair(ref).catch((e: unknown) => { process.stderr.write(`repair skipped: ${(e as Error)?.message ?? e}\n`); });
  const cursorFile = join(ref.work, "cursor");
  let cursor = existsSync(cursorFile) ? Number(readFileSync(cursorFile, "utf8")) || 0 : 0;

  const all = readLog(ref);
  const before = new Set(all.entries.filter((e) => e.end <= cursor).flatMap((e) => msgIdsOf(e.entry)));
  const p = project(all.entries.map((e) => e.entry));
  const open = [...p.messages.values()].filter((m) => isOpen(m.status) && before.has(m.msgId)).map((m) => m.msgId);
  if (open.length) opts.emit(JSON.stringify({ type: "resume", deck: ref.key, open }));

  let lastBeat = 0;
  while (!opts.signal?.aborted) {
    const now = Date.now();
    if (now - lastBeat >= (opts.heartbeatMs ?? 5000)) {
      lastBeat = now; // also on failure: one report per beat interval, not per tick
      try { writeFileSync(join(ref.work, "heartbeat"), String(now)); }
      catch (e) { process.stderr.write(`heartbeat: ${(e as Error)?.message ?? e}\n`); } // retried at the next beat
    }
    try {
      const r = readLog(ref, cursor);
      for (const { entry } of r.entries) if (BROWSER_TYPES.has(entry.type)) opts.emit(JSON.stringify(entry));
      if (r.end !== cursor) {
        cursor = r.end;
        writeFileSync(cursorFile, String(cursor));
      }
    } catch (e) {
      process.stderr.write(`watch: ${(e as Error)?.message ?? e}\n`); // transient fs error; retry next tick
    }
    await sleep(opts.intervalMs ?? 500, opts.signal);
  }
}
