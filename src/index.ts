export { createCanary } from "./canary.ts";
export {
  checkIsolation,
  type IsolationCheck,
  type Leak,
  type Outcome,
  type Status,
  type Step,
  type Tenant,
  type Verdict,
} from "./check.ts";
export { assertIsolated, formatVerdict, LeakError, NotProvenError } from "./report.ts";
export type { Output } from "./scan.ts";
export { type WaitOptions, waitFor } from "./wait.ts";
