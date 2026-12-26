export { createCanary } from "./canary.ts";
export { checkIsolation } from "./check.ts";
export { checkOverlap } from "./overlap.ts";
export { assertIsolated, formatVerdict, LeakError, NotProvenError } from "./report.ts";
export type { Output } from "./scan.ts";
export type {
  Completed,
  IsolationCheck,
  Leak,
  Outcome,
  OverlapCheck,
  Refused,
  Status,
  Step,
  Tenant,
  Verdict,
  Worked,
} from "./types.ts";
export { type WaitOptions, waitFor } from "./wait.ts";
