import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DeckError } from "./errors";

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

/** Runs `fn` again while another program holds the file (Windows): after 50, 100, ... 400 ms, about 3 s in total. */
export async function retryLocked<T>(fn: () => T): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return fn(); }
    catch (e) { if (attempt >= 10 || !transient(e)) throw e; }
    await sleep(Math.min(50 * (attempt + 1), 400));
  }
}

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
    // Breaker crashed holding the guard. Accepted residual race: two waiters can both see the old guard,
    // one unlinks it and takes a new one, and the other then unlinks that new guard, letting a second
    // breaker in. Each breaker still re-reads `lock` under its own guard and removes it only if it is
    // stale right now, so a live lock is at risk only in a microsecond window after a breaker crash.
    // The guard must stay: it is what keeps ordinary concurrent breakers from unlinking a fresh lock.
    if (Date.now() - statSync(guard).mtimeMs > staleMs) unlinkSync(guard);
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

/** One writer per deck at a time, across processes (middleware and CLI). `create` is a test seam. */
export async function withLock<T>(
  dir: string,
  fn: () => Promise<T> | T,
  opts: Partial<{ timeoutMs: number; staleMs: number; create: (path: string, content: string) => void }> = {},
): Promise<T> {
  const { timeoutMs, staleMs, create } = {
    timeoutMs: 15_000,
    staleMs: 10_000,
    create: (path: string, content: string) => writeFileSync(path, content, { flag: "wx" }),
    ...opts,
  };
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "lock");
  const token = `${process.pid}-${randomBytes(8).toString("hex")}`;
  const start = Date.now();
  for (;;) {
    try {
      create(path, JSON.stringify({ pid: process.pid, ts: Date.now(), token }));
      break;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && !transient(e)) throw e;
      if (Date.now() - start > timeoutMs) throw new DeckError("locked", `deck is locked (${path}); another write is in progress`);
      if (code !== "EEXIST") { await sleep(20); continue; } // EPERM/EBUSY/EACCES: back off, never spin
      const raw = readRaw(path);
      if (raw === null) continue; // EEXIST, then the file is gone: retry now (deadline checked above)
      if (isStale(path, raw, staleMs) && tryBreak(path, staleMs)) { await sleep(10); continue; }
      await sleep(50);
    }
  }
  try { return await fn(); }
  finally { releaseOwned(path, token); } // a differing token means it was broken and retaken meanwhile
}
