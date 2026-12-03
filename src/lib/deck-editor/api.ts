import type { DeckState } from "../deck/actions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = Record<string, any>;
export interface Hooks { onState: (s: DeckState) => void; onError: (message: string) => void }

/** Requests go out one at a time, so a slow GET can never put an older state over a newer one. */
export class Api {
  state: DeckState | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  constructor(private key: string, private hooks: Hooks, private fetcher: typeof fetch = (u, i) => fetch(u, i), private timeoutMs = 60000) {}

  /** Skipped while something else is under way: its answer carries the state. */
  async poll(): Promise<void> { if (!this.waiting) await this.refresh(); }
  refresh(): Promise<void> { return this.queue(() => this.read()); }

  /** The answer, or null when the action was refused or nothing is known about it. Never resends. */
  post(action: string, body: object): Promise<Answer | null> {
    return this.queue(async () => {
      const r = await this.send(action, body);
      if (r.error) {
        this.hooks.onError(r.error);
        if (!r.done) await this.read(false);
      }
      if (r.json?.state) this.take(r.json.state as DeckState);
      return r.done ? r.json! : null;
    });
  }

  private async send(action: string, body?: object): Promise<{ done: boolean; json?: Answer; error?: string }> {
    try {
      const res = await this.fetcher(`/__deck/${this.key}${action && `/${action}`}`, {
        signal: AbortSignal.timeout(this.timeoutMs),
        ...(body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
      const json = (await res.json()) as Answer;
      return { done: res.ok, json, error: json.error && `${json.error.message}` };
    } catch {
      return { done: false, error: body ? "no answer from the dev server; check the deck before trying again" : "no answer from the dev server" };
    }
  }
  /** `report` false: an error was reported already and must stay the message shown. */
  private async read(report = true): Promise<void> {
    const r = await this.send("");
    if (r.error && report) this.hooks.onError(r.error);
    if (r.json?.state) this.take(r.json.state as DeckState);
  }
  private take(s: DeckState): void {
    this.state = s;
    try { this.hooks.onState(s); } catch (e) {
      this.hooks.onError(`the editor could not show the deck: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  private queue<T>(fn: () => Promise<T>): Promise<T> {
    this.waiting++;
    const run = this.tail.then(fn).finally(() => { this.waiting--; });
    this.tail = run.catch(() => {});
    return run;
  }
}
