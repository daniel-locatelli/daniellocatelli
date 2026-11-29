import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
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

/** Unlink `path` only if it still holds `token`. */
function releaseOwned(path: string, token: string): void {
  if (tokenOf(readRaw(path)) === token) { try { unlinkSync(path); } catch { /* already gone */ } }
}

/**
 * Try to break a stale `lock`. Only the process that creates `lock.break` with wx may unlink
 * `lock`, and it re-reads `lock` under that guard. Returns false when the guard is taken
 * (treat as busy); never waits on it. Nothing renames `lock`.
 */
function tryBreak(path: string, staleMs: number): boolean {
  const guard = `${path}.break`;
  try {
    if (Date.now() - statSync(guard).mtimeMs > staleMs) unlinkSync(guard); // breaker crashed holding it
  } catch { /* no guard, or someone else removed it */ }
  const token = `${process.pid}-${randomBytes(8).toString("hex")}`;
  try { writeFileSync(guard, JSON.stringify({ pid: process.pid, ts: Date.now(), token }), { flag: "wx" }); }
  catch { return false; }
  try {
    const raw = readRaw(path);
    if (raw !== null && isStale(path, raw, staleMs)) { try { unlinkSync(path); } catch { /* gone */ } }
  } finally { releaseOwned(guard, token); }
  return true;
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
      if (raw === null) continue; // released between create and read: retry now
      if (isStale(path, raw, staleMs) && tryBreak(path, staleMs)) continue;
      if (Date.now() - start > timeoutMs) throw new Error(`deck is locked (${path}); another write is in progress`);
      await sleep(50);
    }
  }
  try { return await fn(); }
  finally { releaseOwned(path, token); } // a differing token means it was broken and retaken meanwhile
}
