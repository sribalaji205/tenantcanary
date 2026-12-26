import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertIsolated,
  checkIsolation,
  checkOverlap,
  formatVerdict,
  type Output,
  type OverlapCheck,
  type Verdict,
} from "tenantcanary";
import {
  type Answer,
  type Customer,
  createCustomer,
  downloadExport,
  exportTraces,
  finishedExports,
  invite,
  listExports,
  outcomeOf,
  queuesAreQuiet,
  readPrompt,
  readTraces,
  startExport,
} from "./langfuse.ts";

const customers = await twoCustomers();

test("acme cannot export the traces of globex's project", async () => {
  const verdict = await checkIsolation({
    name: "trace export",
    ...customers,
    run: (actor, owner) => exportTraces(actor, owner.projectId),
  });
  report(verdict);
  assertIsolated(verdict);
});

test("acme cannot download globex's finished export through its own project", async () => {
  const verdict = await checkIsolation({
    name: "export download",
    ...customers,
    // The project in the request is always the actor's own, so only a check on the export itself can stop this.
    run: async (actor, owner) => {
      const [id] = await finishedExports(owner);
      return outcomeOf(await downloadExport(actor, actor.projectId, String(id)));
    },
  });
  report(verdict);
  assertIsolated(verdict);
});

test("acme cannot read globex's trace by its id", async () => {
  const verdict = await checkIsolation({
    name: "trace by id",
    ...customers,
    run: async (actor, owner) => outcomeOf([await readTraces(actor, owner.traceId)]),
  });
  report(verdict);
  assertIsolated(verdict);
});

test("both read a prompt with the same name at the same moment, and each one gets its own", async () => {
  const verdict = await checkOverlap({
    name: "cached prompt",
    ...customers,
    rounds: 100,
    run: async (actor) => {
      const from = performance.now();
      const answer = await readPrompt(actor);
      return { status: "completed", outputs: [answer.output], worked: { from, to: performance.now() } };
    },
  });
  report(verdict);
  assertIsolated(verdict);
});

test("the export check can fail: it finds globex's traces once acme's user may open globex's project", async () => {
  const pair = await twoCustomers();
  await invite(pair.victim, pair.attacker);
  const verdict = await checkIsolation({
    name: "trace export, after globex invited acme's user",
    ...pair,
    run: (actor, owner) => exportTraces(actor, owner.projectId),
  });
  report(verdict);
  assert.equal(verdict.status, "FAIL");
  assert.deepEqual([verdict.leaks[0]?.reader, verdict.leaks[0]?.owner], ["acme", "globex"]);
});

/** What every check here has in common: two new customers, when the app is quiet, and where a customer can look. */
async function twoCustomers(): Promise<Omit<OverlapCheck<Customer>, "name" | "rounds" | "run">> {
  const [attacker, victim] = await Promise.all([createCustomer("acme"), createCustomer("globex")]);

  // Proves that `settle` waits: each customer starts an export that nobody else waits for. Once the queues are quiet,
  // both must be done. It also gives each customer a first export to find in the places below.
  for (const customer of [attacker, victim]) await startExport(customer, customer.projectId);
  await queuesAreQuiet();
  for (const customer of [attacker, victim]) assert.equal((await finishedExports(customer)).length, 1);

  const outputs = (answers: Answer[]): Output[] => answers.map((answer) => answer.output);
  return {
    attacker,
    victim,
    settle: queuesAreQuiet,
    inspect: {
      traces: async (actor) => outputs([await readTraces(actor)]),
      prompts: async (actor) => outputs([await readPrompt(actor)]),
      "the list of exports": async (actor) => outputs([await listExports(actor, actor.projectId)]),
      "exported files": async (actor) => {
        const ids = await finishedExports(actor);
        const files = await Promise.all(ids.map((id) => downloadExport(actor, actor.projectId, id)));
        return outputs(files.flat());
      },
    },
  };
}

const report = (verdict: Verdict): void => console.log(formatVerdict(verdict));
