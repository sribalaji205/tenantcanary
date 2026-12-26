import { gatherEvidence } from "./evidence.ts";
import type { IsolationCheck, Tenant, Verdict } from "./types.ts";

/**
 * Checks that `attacker` cannot get `victim`'s data by asking for it, in this order:
 *
 * 1. Controls: each tenant does it on its own resource and must find its own canary in the result.
 * 2. Attack: the attacker does it on the victim's resource. A refusal is not trusted yet.
 * 3. Control again: the attacker's own request still works, so step 2 was not just an outage. Its job also queues up
 *    behind any job that step 2 left behind, which gives that job time to finish even if `settle` overlooks it.
 * 4. Settle and inspect: once background work is quiet, search everything the attacker can read.
 *
 * The victim's canary anywhere the attacker can read is a `FAIL`. Any step that proves nothing makes it
 * `INCONCLUSIVE`, never a `PASS`.
 */
export async function checkIsolation<T extends Tenant>(check: IsolationCheck<T>): Promise<Verdict> {
  const { attacker, victim } = check;
  const evidence = gatherEvidence(check);

  if (await evidence.controls()) {
    const attack = `attack: ${attacker.name} on ${victim.name}'s resource`;
    await evidence.step(
      attack,
      async () => check.run(attacker, victim),
      (outcome) => {
        const { own, leaked, summary } = evidence.examineRun(attack, attacker, outcome);
        if (own && !leaked) {
          evidence.gaps.push(
            `${attack}: it returned ${attacker.name}'s own data. Check that run() uses its owner argument.`,
          );
        }
        return summary;
      },
    );
    await evidence.control(`control: ${attacker.name} on its own resource, after the attack`, attacker);
    await evidence.settle();
    await evidence.inspect(attacker);
  }
  return evidence.verdict();
}
