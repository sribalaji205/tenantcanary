import assert from "node:assert/strict";
import { describe, type TestContext, test } from "node:test";
import { assertIsolated, checkIsolation, formatVerdict, type Verdict } from "tenantproof";
import { type LabOptions, startLab } from "./lab.ts";

/** Runs the same check against one variant of the app. Only the app changes, never the check. */
async function attack(t: TestContext, options: LabOptions, reverse = false): Promise<Verdict> {
  const lab = await startLab(options);
  t.after(() => lab.stop());
  const verdict = await checkIsolation(reverse ? lab.check(lab.globex, lab.acme) : lab.check(lab.acme, lab.globex));
  t.diagnostic(formatVerdict(verdict));
  return verdict;
}

const attackResult = (verdict: Verdict): string | undefined =>
  verdict.steps.find((step) => step.name.startsWith("attack"))?.result;

describe("report export, from the API through the worker to the stored file", { concurrency: 4 }, () => {
  test("the fixed app passes", async (t) => {
    const verdict = await attack(t, { variant: "fixed" });
    assertIsolated(verdict);
    assert.equal(attackResult(verdict), "refused (HTTP 404)");
  });

  test("the fixed app passes the other way round", async (t) => {
    assertIsolated(await attack(t, { variant: "fixed" }, true));
  });

  test("an accepted request that leaks nothing passes", async (t) => {
    const verdict = await attack(t, { variant: "safe-worker" });
    assertIsolated(verdict);
    assert.equal(attackResult(verdict), "2 outputs");
  });

  test("a missing tenant filter in the worker is found", async (t) => {
    const verdict = await attack(t, { variant: "missing-filter" });
    assert.equal(verdict.status, "FAIL");
    assert.match(verdict.leaks[0]?.step ?? "", /^control: acme/);
  });

  test("a worker that trusts another tenant's id is found", async (t) => {
    const verdict = await attack(t, { variant: "trusted-id" });
    assert.equal(verdict.status, "FAIL");
    assert.match(verdict.leaks[0]?.step ?? "", /^attack/);
  });

  test("a job that still runs after the API answered 404 is found", async (t) => {
    const verdict = await attack(t, { variant: "late-check" });
    assert.equal(attackResult(verdict), "refused (HTTP 404)", "a test that only checks the status code passes here");
    assert.equal(verdict.status, "FAIL");
    assert.ok(verdict.leaks.every((leak) => leak.step.startsWith("inspect")));
  });

  test("an app that refuses everyone does not pass", async (t) => {
    const verdict = await attack(t, { variant: "deny-all" });
    assert.equal(verdict.status, "INCONCLUSIVE");
    assert.match(verdict.gaps.join(), /refused its own resource/);
  });

  test("a stopped worker does not pass", async (t) => {
    const verdict = await attack(t, { variant: "fixed", worker: false, timeoutMs: 500 });
    assert.equal(verdict.status, "INCONCLUSIVE");
    assert.match(verdict.gaps.join(), /export did not finish/);
  });

  test("broken storage does not pass", async (t) => {
    const verdict = await attack(t, { variant: "fixed", storage: "http://127.0.0.1:1/none" });
    assert.equal(verdict.status, "INCONCLUSIVE");
    assert.match(verdict.steps[0]?.result ?? "", /export failed/);
  });
});
