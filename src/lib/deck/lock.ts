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

function isStale(path: string, staleMs: number): boolean {
  try {
    const { pid, ts } = JSON.parse(readFileSync(path, "utf8")) as { pid: number; ts: number };
    if (Date.now() - ts < staleMs) return false;
    return !alive(pid);
  } catch {
    try { return Date.now() - statSync(path).mtimeMs > staleMs; } catch { return true; }
  }
}

/** One writer per deck at a time, across processes (middleware and CLI). */
export async function withLock<T>(
  dir: string,
  fn: () => Promise<T> | T,
  opts: { timeoutMs: number; staleMs: number } = { timeoutMs: 15_000, staleMs: 10_000 },
): Promise<T> {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "lock");
  const start = Date.now();
  for (;;) {
    try {
      writeFileSync(path, JSON.stringify({ pid: process.pid, ts: Date.now() }), { flag: "wx" });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      if (isStale(path, opts.staleMs)) { try { unlinkSync(path); } catch { /* raced */ } continue; }
      if (Date.now() - start > opts.timeoutMs) throw new Error(`deck is locked (${path}); another write is in progress`);
      await sleep(50);
    }
  }
  try { return await fn(); } finally { try { unlinkSync(path); } catch { /* already gone */ } }
}
