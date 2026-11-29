import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((r) => {
    const t = setTimeout(r, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true });
  });
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

const readRaw = (path: string): string | null => {
  try { return readFileSync(path, "utf8"); } catch { return null; }
};

const tokenOf = (raw: string | null): string | null => {
  try { return (JSON.parse(raw ?? "") as { token?: string }).token ?? null; } catch { return null; }
};

/** True when the lock content `raw` (read from `path`) is old and its owner is dead. */
function isStale(path: string, raw: string, staleMs: number): boolean {
  try {
    const { pid, ts } = JSON.parse(raw) as { pid: number; ts: number };
    if (Date.now() - ts < staleMs) return false;
    return !alive(pid);
  } catch {
    try { return Date.now() - statSync(path).mtimeMs > staleMs; } catch { return true; }
  }
}

const transient = (e: unknown) => ["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "");

/**
 * Break the stale lock whose content we judged to be `raw`. The rename is atomic, so only one
 * waiter ever holds the renamed file; it re-reads it and deletes it only if it is still the
 * same content. Anything else is a live lock someone just took: put it back if the path is free.
 */
async function breakStale(path: string, raw: string): Promise<void> {
  const aside = `${path}.stale-${randomBytes(6).toString("hex")}`;
  try { renameSync(path, aside); }
  catch (e) { if (transient(e)) await sleep(20); return; } // gone (someone else broke it) or busy: retry the loop
  if (readRaw(aside) === raw) { try { unlinkSync(aside); } catch { /* best effort */ } return; }
  if (!existsSync(path)) { try { renameSync(aside, path); return; } catch { /* fall through */ } }
  try { unlinkSync(aside); } catch { /* best effort */ }
}

/** One writer per deck at a time, across processes (middleware and CLI). */
export async function withLock<T>(
  dir: string,
  fn: () => Promise<T> | T,
  opts: Partial<{ timeoutMs: number; staleMs: number }> = {},
): Promise<T> {
  const { timeoutMs, staleMs } = { timeoutMs: 15_000, staleMs: 10_000, ...opts };
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "lock");
  const token = `${process.pid}-${randomBytes(8).toString("hex")}`;
  const start = Date.now();
  for (;;) {
    try {
      writeFileSync(path, JSON.stringify({ pid: process.pid, ts: Date.now(), token }), { flag: "wx" });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" && !transient(e)) throw e;
      const raw = readRaw(path);
      if (raw !== null && isStale(path, raw, staleMs)) { await breakStale(path, raw); continue; }
      if (Date.now() - start > timeoutMs) throw new Error(`deck is locked (${path}); another write is in progress`);
      await sleep(50);
    }
  }
  try { return await fn(); }
  finally {
    // Release only our own lock; a differing token means it was broken and retaken meanwhile.
    if (tokenOf(readRaw(path)) === token) { try { unlinkSync(path); } catch { /* already gone */ } }
  }
}
