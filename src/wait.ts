import { setTimeout as sleep } from "node:timers/promises";

export interface WaitOptions {
  /** What is being waited for, for the error message. */
  readonly what: string;
  readonly timeoutMs: number;
  /** Pause between attempts. Default 50 ms. */
  readonly intervalMs?: number;
}

/** Calls `probe` until it returns something other than undefined. Throws when the time is up. */
export async function waitFor<R>(probe: () => Promise<R | undefined>, options: WaitOptions): Promise<R> {
  const deadline = performance.now() + options.timeoutMs;
  for (;;) {
    const result = await probe();
    if (result !== undefined) return result;
    if (performance.now() >= deadline) throw new Error(`${options.what} did not finish within ${options.timeoutMs} ms`);
    await sleep(options.intervalMs ?? 50);
  }
}
