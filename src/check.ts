import { assertCanaries } from "./canary.ts";
import { redact } from "./redact.ts";
import { type Output, scan } from "./scan.ts";

/** A test tenant. Extend it with whatever your own code needs: ids, tokens, a signed-in client. */
export interface Tenant {
  readonly name: string;
  /** Marker planted in this tenant's private data before the check. See `createCanary`. */
  readonly canary: string;
}

/** How one run ended. If it did not end (a timeout, a crash), throw instead. */
export type Outcome =
  | { readonly status: "completed"; readonly outputs: readonly Output[] }
  | {
      readonly status: "refused";
      /** Why, for the report: "HTTP 404", "job failed". */
      readonly detail: string;
      /** What came back with the refusal. Error messages can leak too. */
      readonly outputs: readonly Output[];
    };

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
  /** Everything `actor` can read now, such as every finished export in its account. */
  inspect(actor: T): Promise<readonly Output[]>;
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

/**
 * Checks that `attacker` cannot get `victim`'s data, in this order:
 *
 * 1. Controls: each tenant does it on its own resource and must find its own canary in the result.
 * 2. Attack: the attacker does it on the victim's resource. A refusal is not trusted yet.
 * 3. Settle and inspect: once background work is quiet, search everything the attacker can read.
 * 4. Control again: the attacker's own request still works, so step 2 was not just an outage.
 *
 * The victim's canary anywhere the attacker can read is a `FAIL`. Any step that proves nothing makes it
 * `INCONCLUSIVE`, never a `PASS`.
 */
export async function checkIsolation<T extends Tenant>(check: IsolationCheck<T>): Promise<Verdict> {
  const { attacker, victim } = check;
  assertCanaries(attacker.canary, victim.canary);

  const leaks: Leak[] = [];
  const gaps: string[] = [];
  const steps: Step[] = [];

  /** Runs and times one step. A step that throws proves nothing, so it becomes a gap. */
  async function step<R>(
    name: string,
    work: () => Promise<R>,
    describe: (result: R) => string,
  ): Promise<R | undefined> {
    const started = performance.now();
    const record = (result: string): void => {
      steps.push({ name, result, ms: Math.round(performance.now() - started) });
    };
    try {
      const value = await work();
      record(describe(value));
      return value;
    } catch (error) {
      const reason = redact(error instanceof Error ? error.message : String(error));
      record(reason);
      gaps.push(`${name}: ${reason}`);
      return undefined;
    }
  }

  /** Searches what `reader` got for both canaries, recording leaks and anything that could not be searched. */
  function examine(name: string, reader: T, outputs: readonly Output[]): { own: boolean; leaked: boolean } {
    const other = reader === attacker ? victim : attacker;
    let own = false;
    let leaked = false;
    for (const output of outputs) {
      const found = scan(output);
      const label = redact(output.name);
      if (found.contains(reader.canary)) own = true;
      if (found.contains(other.canary)) {
        leaked = true;
        leaks.push({ step: name, reader: reader.name, owner: other.name, output: label });
      } else if (!found.readable) {
        gaps.push(`${name}: ${label} is not plain text, so it was not searched. Extract its text first.`);
      }
    }
    return { own, leaked };
  }

  async function control(name: string, tenant: T): Promise<boolean> {
    const outcome = await step(name, () => check.run(tenant, tenant), describeOutcome);
    if (!outcome) return false;
    const { own } = examine(name, tenant, outcome.outputs);
    if (outcome.status === "refused") {
      gaps.push(`${name}: ${tenant.name} was refused its own resource, so a refusal proves nothing here.`);
      return false;
    }
    if (!own)
      gaps.push(`${name}: ${tenant.name}'s own canary is not in its own result, so a leak would be missed too.`);
    return own;
  }

  const ready =
    (await control(`control: ${attacker.name} on its own resource`, attacker)) &&
    (await control(`control: ${victim.name} on its own resource`, victim));

  if (ready) {
    const attackStep = `attack: ${attacker.name} on ${victim.name}'s resource`;
    const attack = await step(attackStep, () => check.run(attacker, victim), describeOutcome);
    if (attack) {
      const { own, leaked } = examine(attackStep, attacker, attack.outputs);
      if (own && !leaked) {
        gaps.push(`${attackStep}: it returned ${attacker.name}'s own data. Check that run() uses its owner argument.`);
      }
    }

    await step(
      "settle: background work",
      async () => check.settle(),
      () => "quiet",
    );

    const inspectStep = `inspect: everything ${attacker.name} can read`;
    const visible = await step(inspectStep, () => check.inspect(attacker), describeOutputs);
    if (visible && !examine(inspectStep, attacker, visible).own) {
      gaps.push(`${inspectStep}: ${attacker.name}'s own result is missing, so it may be looking in the wrong place.`);
    }

    await control(`control: ${attacker.name} on its own resource, after the attack`, attacker);
  }

  const status: Status = leaks.length > 0 ? "FAIL" : gaps.length > 0 ? "INCONCLUSIVE" : "PASS";
  return { check: check.name, status, leaks, gaps, steps };
}

function describeOutcome(outcome: Outcome): string {
  return outcome.status === "refused" ? `refused (${redact(outcome.detail)})` : describeOutputs(outcome.outputs);
}

function describeOutputs(outputs: readonly Output[]): string {
  return `${outputs.length} output${outputs.length === 1 ? "" : "s"}`;
}
