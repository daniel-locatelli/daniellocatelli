// Child process for the cross-process lock test (not a *.test.ts file).
// Usage: node --import tsx deck-lock-worker.ts <lock dir> <shared log file>
import { appendFileSync } from "node:fs";
import { withLock } from "../../src/lib/deck/lock";

const [dir, out] = process.argv.slice(2);
await withLock(dir, async () => {
  appendFileSync(out, `enter ${process.pid} ${performance.timeOrigin + performance.now()}\n`);
  await new Promise((r) => setTimeout(r, 30));
  appendFileSync(out, `exit ${process.pid} ${performance.timeOrigin + performance.now()}\n`);
}, { timeoutMs: 8_000 });
