// How long a query of Claude may run, and how a running one is stopped. No Electron / DOM here, see test/claudeLimit.test.ts.

/** Seconds offered in Settings → Time limit for Claude's queries. */
export const CLAUDE_LIMITS = [15, 30, 60, 120, 300] as const;
export const DEFAULT_CLAUDE_LIMIT = 300;

export function cleanClaudeLimit(v: unknown, fallback: number = DEFAULT_CLAUDE_LIMIT): number {
  return (CLAUDE_LIMITS as readonly unknown[]).includes(v) ? (v as number) : fallback;
}

/** 75 → "1 min 15 s" */
export function limitText(seconds: number): string {
  const m = Math.floor(seconds / 60), s = seconds % 60;
  return [m ? `${m} min` : '', s || !m ? `${s} s` : ''].filter(Boolean).join(' ');
}

/** 42_000 → "0:42" */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export interface Limited<T> {
  /** Rejects as soon as the call is stopped, also when the database needs a moment to end the query. */
  result: Promise<T>;
  /** Settles when the work has really ended. */
  ended: Promise<void>;
  stop(reason: string): void;
}

/**
 * Runs `work` for at most `ms`. When it is stopped, `cancel` is called again every `retryMs` until the work has ended:
 * the first one is lost when the query had not reached the server yet.
 */
export function limited<T>(work: (stopped: () => boolean) => Promise<T>, ms: number, cancel: () => Promise<unknown>, retryMs = 1000): Limited<T> {
  let stopped = false, over = false;
  let fail!: (e: Error) => void;
  const inner = work(() => stopped);
  const halt = new Promise<never>((_, reject) => { fail = reject; });
  let cancelling: Promise<void> = Promise.resolve();
  const stop = (reason: string) => {
    if (stopped || over) return;
    stopped = true;
    fail(new Error(reason));
    cancelling = (async () => {
      while (!over) {
        await cancel().catch(() => {});
        if (!over) await new Promise((r) => setTimeout(r, retryMs));
      }
    })();
  };
  const timer = setTimeout(() => stop(`Stopped after ${limitText(ms / 1000)}, the time limit set in Rowlight. Use a more selective WHERE, a smaller date range or an indexed column.`), ms);
  const done = inner.then(() => {}, () => {}).then(() => { over = true; clearTimeout(timer); });
  return { result: Promise.race([inner, halt]), ended: done.then(() => cancelling), stop };
}
