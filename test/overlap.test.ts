import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { assertIsolated, checkOverlap, type Output, type OverlapCheck, type Tenant } from "../src/index.ts";
import { acme, globex } from "./fake-app.ts";

interface Behaviour {
  /** Which tenant's data a job writes. `mine` is the tenant it was started for, `latest` the one that started last. */
  readonly writes?: (mine: Tenant, latest: Tenant) => Tenant;
  /** Whose account the file is stored in as well. */
  readonly alsoStoredFor?: (mine: Tenant, latest: Tenant) => Tenant;
  readonly oneAtATime?: boolean;
}

/** An app whose worker takes a few milliseconds per job, and the check a user would write for it. */
function sideBySideApp(behaviour: Behaviour = {}, overrides: Partial<OverlapCheck<Tenant>> = {}) {
  const files = new Map<Tenant, Output[]>([
    [acme, []],
    [globex, []],
  ]);
  const started: string[] = [];
  let latest = acme;
  let queue: Promise<unknown> = Promise.resolve();

  const job = async (tenant: Tenant): Promise<{ outputs: Output[]; worked: { from: number; to: number } }> => {
    const from = performance.now();
    latest = tenant;
    await sleep(3);
    const output = { name: "report.csv", body: `note\n${(behaviour.writes?.(tenant, latest) ?? tenant).canary}` };
    files.get(tenant)?.push(output);
    if (behaviour.alsoStoredFor) files.get(behaviour.alsoStoredFor(tenant, latest))?.push(output);
    return { outputs: [output], worked: { from, to: performance.now() } };
  };
  const check: OverlapCheck<Tenant> = {
    name: "report export, side by side",
    attacker: acme,
    victim: globex,
    rounds: 5,
    run: async (tenant, owner) => {
      assert.equal(tenant, owner, "nobody attacks in this check");
      started.push(tenant.name);
      const work = behaviour.oneAtATime ? queue.then(() => job(tenant)) : job(tenant);
      queue = work;
      return { status: "completed", ...(await work) };
    },
    settle: async () => {},
    inspect: { exports: async (tenant) => files.get(tenant) ?? [] },
    ...overrides,
  };
  return { check, started };
}

describe("a safe app passes", () => {
  test("after the work overlapped as often as asked", async () => {
    const { check, started } = sideBySideApp();
    const verdict = await checkOverlap(check);
    assertIsolated(verdict);
    assert.deepEqual([verdict.leaks, verdict.gaps], [[], []]);
    assert.deepEqual(
      verdict.steps.map((step) => step.name.split(":")[0]),
      ["control", "control", "overlap", "settle", "inspect", "inspect"],
    );
    assert.equal(verdict.steps[2]?.result, "overlapped in 5 of 5 rounds");
    // One control each, then every round starts with the other tenant.
    assert.deepEqual(started.slice(2, 6), ["acme", "globex", "globex", "acme"]);
  });

  test("when some rounds miss each other", async () => {
    const { check } = sideBySideApp();
    let runs = 0;
    const verdict = await checkOverlap({
      ...check,
      run: async (tenant, owner) => {
        const outcome = await check.run(tenant, owner);
        const missed = ++runs % 4 === 0 && outcome.status === "completed";
        return missed ? { ...outcome, worked: { from: new Date(1), to: new Date(2) } } : outcome;
      },
    });
    assertIsolated(verdict);
    assert.match(verdict.steps[2]?.result ?? "", /^overlapped in 5 of (9|10) rounds$/);
  });
});

describe("a mix-up fails", () => {
  test("when jobs share a variable", async () => {
    const { check, started } = sideBySideApp({ writes: (_, latest) => latest });
    const verdict = await checkOverlap(check);
    assert.equal(verdict.status, "FAIL");
    assert.match(verdict.leaks[0]?.step ?? "", /^overlap: acme and globex at the same time, round 1$/);
    assert.deepEqual([verdict.leaks[0]?.reader, verdict.leaks[0]?.owner], ["acme", "globex"]);
    assert.equal(started.length, 4, "it stops after the first round with a leak");
  });

  test("when only the tenant that started first gets the wrong data", async () => {
    // Acme is safe here, so the mix-up shows only when globex goes first.
    const { check } = sideBySideApp({ writes: (mine, latest) => (mine === globex ? latest : mine) });
    const verdict = await checkOverlap(check);
    assert.deepEqual([verdict.leaks[0]?.reader, verdict.leaks[0]?.owner], ["globex", "acme"]);
    assert.match(verdict.leaks[0]?.step ?? "", /round 2$/);
  });

  test("when a cache gives the second tenant the first one's page", async () => {
    let cached: Awaited<ReturnType<OverlapCheck<Tenant>["run"]>> | undefined;
    const { check } = sideBySideApp();
    const run: typeof check.run = async (tenant) => {
      cached ??= await check.run(tenant, tenant);
      return cached;
    };
    const verdict = await checkOverlap({ ...check, run });
    assert.deepEqual([verdict.leaks.length, verdict.leaks[0]?.reader, verdict.leaks[0]?.owner], [1, "globex", "acme"]);
    assert.match(verdict.leaks[0]?.step ?? "", /^control: globex/);
    assert.deepEqual(verdict.gaps, [], "the missing own canary is explained by the leak");
  });

  for (const [reader, owner] of [
    ["acme", "globex"],
    ["globex", "acme"],
  ]) {
    test(`when a file lands in ${reader}'s account as well`, async () => {
      const alsoStoredFor = (mine: Tenant, latest: Tenant): Tenant =>
        mine.name === owner && latest.name === reader ? latest : mine;
      const verdict = await checkOverlap(sideBySideApp({ alsoStoredFor }).check);
      assert.equal(verdict.status, "FAIL");
      assert.deepEqual(
        new Set(verdict.leaks.map((leak) => leak.step)),
        new Set([`inspect: everything ${reader} can read in exports`]),
      );
    });
  }
});

describe("no proof, no pass", () => {
  const inconclusive = async (check: OverlapCheck<Tenant>, gap: RegExp): Promise<string> => {
    const verdict = await checkOverlap(check);
    assert.equal(verdict.status, "INCONCLUSIVE");
    assert.match(verdict.gaps.join("\n"), gap);
    return verdict.steps[2]?.result ?? "";
  };

  test("the worker takes one job at a time", async () => {
    const result = await inconclusive(sideBySideApp({ oneAtATime: true }).check, /overlapped 0 times instead of 5/);
    assert.equal(result, "overlapped in 0 of 15 rounds");
  });

  test("work that ends just as the other starts does not overlap", async () => {
    const { check } = sideBySideApp({}, { rounds: 1 });
    const run: typeof check.run = async (tenant, owner) => {
      const outcome = await check.run(tenant, owner);
      const worked = tenant === acme ? { from: 1, to: 2 } : { from: 2, to: 3 };
      return outcome.status === "completed" ? { ...outcome, worked } : outcome;
    };
    await inconclusive({ ...check, run }, /overlapped 0 times instead of 1/);
  });

  for (const [name, worked] of [
    ["is missing", undefined],
    ["is not a time", { from: new Date("soon"), to: new Date() }],
    ["ends before it starts", { from: 2, to: 1 }],
  ] as const) {
    test(`the working time ${name}`, async () => {
      const { check } = sideBySideApp();
      const run = async (tenant: Tenant, owner: Tenant) => ({ ...(await check.run(tenant, owner)), worked });
      await inconclusive({ ...check, run: run as typeof check.run }, /must return when the work started and ended/);
    });
  }

  test("a tenant is refused in one of the rounds, and no more rounds follow", async () => {
    const { check, started } = sideBySideApp();
    const run: typeof check.run = async (tenant, owner) =>
      started.length < 5 ? check.run(tenant, owner) : { status: "refused", detail: "HTTP 429", outputs: [] };
    const result = await inconclusive({ ...check, run }, /round 2: acme was refused its own resource/);
    assert.equal(result, "overlapped in 1 of 2 rounds");
  });

  test("a run fails, and the other one is waited for", async () => {
    const { check, started } = sideBySideApp();
    let finished = false;
    const run: typeof check.run = async (tenant, owner) => {
      if (started.length < 2) return check.run(tenant, owner);
      if (tenant === acme) throw new Error("socket hang up");
      await sleep(10);
      finished = true;
      return check.run(tenant, owner);
    };
    const settle = async (): Promise<void> => assert.ok(finished, "the other run was still going");
    const verdict = await checkOverlap({ ...check, run, settle });
    assert.deepEqual(verdict.gaps, ["overlap: acme and globex at the same time: socket hang up"]);
  });

  test("a control fails, so nothing else is tried", async () => {
    const { check, started } = sideBySideApp({ writes: (mine) => ({ ...mine, canary: "nothing" }) });
    await inconclusive(check, /acme's own canary is not in its own result/);
    assert.deepEqual(started, ["acme"]);
  });
});

test("the number of rounds must make sense", async () => {
  for (const rounds of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const { check, started } = sideBySideApp({}, { rounds });
    await assert.rejects(checkOverlap(check), RangeError);
    assert.deepEqual(started, []);
  }
});
