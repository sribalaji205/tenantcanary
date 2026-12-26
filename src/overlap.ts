import { gatherEvidence } from "./evidence.ts";
import type { Outcome, OverlapCheck, Tenant, Verdict } from "./types.ts";

/** Two short jobs can miss each other, so a round without an overlap is repeated, up to this many times on average. */
const TRIES_PER_ROUND = 3;

/**
 * Checks that two tenants who use the app side by side never get each other's data. Nobody attacks here: each tenant
 * only works on its own resource.
 *
 * 1. Controls: one tenant after the other. This finds a cache that both of them share.
 * 2. Overlap: both at the same time, until their work has overlapped `rounds` times. This finds a worker that mixes up
 *    the jobs it is working on.
 * 3. Settle and inspect: once background work is quiet, search everything each of them can read.
 *
 * It is `INCONCLUSIVE` when their work did not overlap often enough, for example because the worker takes one job at a
 * time.
 */
export async function checkOverlap<T extends Tenant>(check: OverlapCheck<T>): Promise<Verdict> {
  const { attacker, victim, rounds } = check;
  if (!Number.isSafeInteger(rounds) || rounds < 1) throw new RangeError("rounds must be a whole number, 1 or more.");
  const evidence = gatherEvidence(check);
  const { leaks, gaps } = evidence;

  if (await evidence.controls()) {
    const name = `overlap: ${attacker.name} and ${victim.name} at the same time`;
    let [tries, overlaps] = [0, 0];
    await evidence.step(
      name,
      async () => {
        while (overlaps < rounds && tries < rounds * TRIES_PER_ROUND && leaks.length === 0 && gaps.length === 0) {
          tries++;
          // They take turns to go first, because a mix-up may only happen to the one that started earlier.
          const pair = tries % 2 ? [attacker, victim] : [victim, attacker];
          const outcomes = await allOf(pair.map(async (tenant) => check.run(tenant, tenant)));
          for (const [i, outcome] of outcomes.entries()) {
            evidence.examineOwn(`${name}, round ${tries}`, pair[i] as T, outcome);
          }
          if (overlapped(outcomes)) overlaps++;
        }
      },
      () => `overlapped in ${overlaps} of ${tries} rounds`,
    );
    if (overlaps < rounds && leaks.length === 0 && gaps.length === 0) {
      gaps.push(
        `${name}: their work overlapped ${overlaps} times instead of ${rounds}. A worker that takes one job at a time cannot show a mix-up.`,
      );
    }
    await evidence.settle();
    await evidence.inspect(attacker);
    await evidence.inspect(victim);
  }
  return evidence.verdict();
}

/** Waits for all of them before it reports a failure, so nothing is still running when the next step starts. */
async function allOf<R>(work: Promise<R>[]): Promise<R[]> {
  await Promise.allSettled(work);
  return Promise.all(work);
}

function overlapped(outcomes: readonly Outcome[]): boolean {
  const times = outcomes.flatMap((outcome) => (outcome.status === "completed" ? [outcome.worked] : []));
  if (times.length < outcomes.length) return false;
  const [from, to] = [times.map((worked) => Number(worked?.from)), times.map((worked) => Number(worked?.to))];
  if (![...from, ...to].every(Number.isFinite) || from.some((start, i) => start > Number(to[i]))) {
    throw new TypeError("run() must return when the work started and ended, as `worked: { from, to }`.");
  }
  return Math.max(...from) < Math.min(...to);
}
