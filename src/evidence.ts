import { assertCanaries } from "./canary.ts";
import { redact } from "./redact.ts";
import { type Output, scan } from "./scan.ts";
import type { IsolationCheck, Leak, Outcome, Step, Tenant, Verdict } from "./types.ts";

interface Finding {
  /** The reader's own canary was there, so a leak would have been seen too. */
  readonly own: boolean;
  readonly leaked: boolean;
  readonly summary: string;
}

export type Evidence<T extends Tenant> = ReturnType<typeof gatherEvidence<T>>;

/** The steps that every check is made of, and what they prove: leaks, gaps in the proof, and a report line each. */
export function gatherEvidence<T extends Tenant>(check: IsolationCheck<T>) {
  const { attacker, victim } = check;
  assertCanaries(attacker.canary, victim.canary);
  const places = Object.entries(check.inspect);
  if (places.length === 0) throw new TypeError("inspect must name at least one place to look for a leak.");

  const leaks: Leak[] = [];
  const gaps: string[] = [];
  const steps: Step[] = [];

  /** The app's own words, made safe for the report. A canary is replaced by whose it is. */
  const quote = (text: string): string =>
    [attacker, victim].reduce(
      (words, { name, canary }) => words.replace(new RegExp(canary, "gi"), () => `[${name}'s canary]`),
      redact(text),
    );

  /** Runs one step, then judges its result. A step that throws proves nothing, so it becomes a gap. */
  async function step<R>(name: string, work: () => Promise<R>, judge: (result: R) => string): Promise<void> {
    const started = performance.now();
    let ms: number | undefined;
    const elapsed = (): number => Math.round(performance.now() - started);
    try {
      const result = await work();
      ms = elapsed();
      steps.push({ name, result: judge(result), ms });
    } catch (error) {
      const reason = quote(error instanceof Error ? error.message : String(error));
      steps.push({ name, result: reason, ms: ms ?? elapsed() });
      gaps.push(`${name}: ${reason}`);
    }
  }

  /** Searches what `reader` got for both canaries, recording leaks and anything that could not be searched. */
  function examine(name: string, reader: T, outputs: readonly Output[]): Finding {
    const other = reader === attacker ? victim : attacker;
    let [own, leaked, pictures] = [false, false, 0];
    for (const output of outputs) {
      const { found, unread, ...rest } = scan(output, [reader.canary, other.canary]);
      const label = quote(output.name);
      pictures += rest.pictures;
      if (found.has(reader.canary)) own = true;
      if (found.has(other.canary)) {
        leaked = true;
        leaks.push({ step: name, reader: reader.name, owner: other.name, output: label });
      } else if (unread.length > 0) {
        gaps.push(`${name}: ${label} was not searched completely: ${unread.join("; ")}. Pass its text instead.`);
      }
    }
    const count = `${outputs.length} output${outputs.length === 1 ? "" : "s"}`;
    const skipped = pictures === 0 ? "" : `, ${pictures} picture${pictures === 1 ? "" : "s"} not searched`;
    return { own, leaked, summary: count + skipped };
  }

  /** Searches everything that came back from a run. The reason for a refusal is often the app's own words. */
  function examineRun(name: string, tenant: T, outcome: Outcome): Finding {
    if (outcome.status === "completed") return examine(name, tenant, outcome.outputs);
    const reason = { name: "reason for the refusal", body: outcome.detail };
    const finding = examine(name, tenant, [...outcome.outputs, reason]);
    return { ...finding, summary: `refused (${quote(outcome.detail)})` };
  }

  /** Judges a run by a tenant on its own resource. It has to work, and the tenant's own canary has to be visible. */
  function examineOwn(name: string, tenant: T, outcome: Outcome): Finding {
    const finding = examineRun(name, tenant, outcome);
    if (outcome.status === "refused") {
      gaps.push(`${name}: ${tenant.name} was refused its own resource, so a refusal proves nothing here.`);
    } else if (!finding.own && !finding.leaked) {
      gaps.push(`${name}: ${tenant.name}'s own canary is not in its own result, so a leak would be missed too.`);
    }
    return finding;
  }

  async function control(name: string, tenant: T): Promise<boolean> {
    let proven = false;
    await step(
      name,
      () => check.run(tenant, tenant),
      (outcome) => {
        const finding = examineOwn(name, tenant, outcome);
        proven = finding.own;
        return finding.summary;
      },
    );
    return proven;
  }

  return {
    leaks,
    gaps,
    step,
    examineRun,
    examineOwn,
    control,
    /** Each tenant alone, one after the other. Without this, nothing that follows proves anything. */
    controls: async (): Promise<boolean> =>
      (await control(`control: ${attacker.name} on its own resource`, attacker)) &&
      (await control(`control: ${victim.name} on its own resource`, victim)),
    settle: (): Promise<void> =>
      step(
        "settle: background work",
        async () => check.settle(),
        () => "quiet",
      ),
    inspect: async (tenant: T): Promise<void> => {
      for (const [place, read] of places) {
        const name = `inspect: everything ${tenant.name} can read in ${place}`;
        await step(
          name,
          async () => read(tenant),
          (outputs) => {
            const { own, summary } = examine(name, tenant, outputs);
            if (!own)
              gaps.push(`${name}: ${tenant.name}'s own canary is not there, so a leak would be missed there too.`);
            return summary;
          },
        );
      }
    },
    /** A leak outranks everything, and one gap rules out a pass. */
    verdict: (): Verdict => ({
      check: check.name,
      status: leaks.length > 0 ? "FAIL" : gaps.length > 0 ? "INCONCLUSIVE" : "PASS",
      leaks,
      gaps,
      steps,
    }),
  };
}
