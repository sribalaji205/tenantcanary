import type { Output } from "./scan.ts";

/** A test tenant. Extend it with whatever your own code needs: ids, tokens, a signed-in client. */
export interface Tenant {
  readonly name: string;
  /** Marker planted in this tenant's private data before the check. See `createCanary`. */
  readonly canary: string;
}

export interface Completed {
  readonly status: "completed";
  readonly outputs: readonly Output[];
  /** When the app did the work. Only `checkOverlap` needs it. */
  readonly worked?: Worked;
}

export interface Refused {
  readonly status: "refused";
  /** Why, for the report: "HTTP 404", "job failed". */
  readonly detail: string;
  /** What came back with the refusal. Error messages can leak too. */
  readonly outputs: readonly Output[];
}

/** How one run ended. If it did not end (a timeout, a crash), throw instead. */
export type Outcome = Completed | Refused;

/**
 * When the app worked on something: for a background job its start and end, without the time it waited in the queue.
 * Both tenants' times must come from the same clock.
 */
export interface Worked {
  readonly from: Date | number;
  readonly to: Date | number;
}

export interface IsolationCheck<T extends Tenant> {
  /** What is being checked, for the report. */
  readonly name: string;
  readonly attacker: T;
  readonly victim: T;
  /**
   * As `actor`, do the thing under test on `owner`'s resource, wait until it ends, and return everything `actor`
   * received. It must use `owner`: that is what makes the attack an attack.
   */
  run(actor: T, owner: T): Promise<Outcome>;
  /** Resolve once no work started by this check is still waiting or running. Throw if that takes too long. */
  settle(): Promise<void>;
  /**
   * The places where `actor` can read data now, by name: every finished export in its account, the search, the inbox.
   * Each one must show `actor`'s own canary, because a place that shows nothing would not show a leak either.
   */
  readonly inspect: Readonly<Record<string, (actor: T) => Promise<readonly Output[]>>>;
}

export interface OverlapCheck<T extends Tenant> extends IsolationCheck<T> {
  /** Called with the same tenant twice: each tenant only works on its own resource. Must say when the work was done. */
  run(actor: T, owner: T): Promise<(Completed & { readonly worked: Worked }) | Refused>;
  /** How often both tenants' work must have overlapped. More rounds find rarer races and take longer. */
  readonly rounds: number;
}

/**
 * - `PASS`: no leak was found, and the check proved it would have seen one.
 * - `FAIL`: one tenant could read the other's data.
 * - `INCONCLUSIVE`: no leak was found, but the check could not have seen one either.
 */
export type Status = "PASS" | "FAIL" | "INCONCLUSIVE";

export interface Leak {
  readonly step: string;
  /** Who could read the data. */
  readonly reader: string;
  /** Whose data it was. */
  readonly owner: string;
  readonly output: string;
}

export interface Step {
  readonly name: string;
  readonly result: string;
  readonly ms: number;
}

export interface Verdict {
  readonly check: string;
  readonly status: Status;
  readonly leaks: readonly Leak[];
  /** Why the check could not prove isolation. Empty when it passes. */
  readonly gaps: readonly string[];
  readonly steps: readonly Step[];
}
