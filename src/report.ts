import type { Verdict } from "./check.ts";

/** The verdict as text: every leak, everything left unproven, and what each step did. */
export function formatVerdict(verdict: Verdict): string {
  return [
    `${verdict.status}: ${verdict.check}`,
    ...verdict.leaks.map(
      (leak) => `  leak: ${leak.reader} can read ${leak.owner}'s data in ${leak.output} (${leak.step})`,
    ),
    ...verdict.gaps.map((gap) => `  not proven: ${gap}`),
    ...verdict.steps.map((step) => `  ${step.name}: ${step.result}, ${step.ms} ms`),
  ].join("\n");
}

/** One tenant could read another's data. */
export class LeakError extends Error {
  override readonly name = "LeakError";
}

/** No leak was found, but the check could not have seen one. */
export class NotProvenError extends Error {
  override readonly name = "NotProvenError";
}

/** Fails the surrounding test, in any test runner, unless the verdict is `PASS`. */
export function assertIsolated(verdict: Verdict): void {
  if (verdict.status === "FAIL") throw new LeakError(formatVerdict(verdict));
  if (verdict.status === "INCONCLUSIVE") throw new NotProvenError(formatVerdict(verdict));
}
