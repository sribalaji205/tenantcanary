import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatVerdict } from "tenantproof";
import { startLab } from "./lab.ts";
import { run, SCENARIOS } from "./scenarios.ts";

describe("the lab app, from the API through the worker to the stored file", { concurrency: 4 }, () => {
  for (const scenario of SCENARIOS) {
    test(scenario.name, async (t) => {
      const lab = await startLab(scenario.app);
      t.after(() => lab.stop());
      const verdict = await run(lab, scenario);
      const report = formatVerdict(verdict);
      t.diagnostic(report);
      assert.equal(verdict.status, scenario.expect);
      for (const reason of scenario.because ?? []) assert.match(report, reason);
    });
  }
});
