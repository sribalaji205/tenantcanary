# TenantProof

Tests that one customer of your SaaS cannot get another customer's data, all the way from the API call through the
background job to the file it produces. A check that proves nothing does not pass.

**[See the leak happen, step by step](https://sribalaji205.github.io/tenantproof/)**

> **Status: early.** One check works end to end against the included lab app. Nothing is published to npm yet.

## The problem

Most isolation tests ask the API for another tenant's record and expect a 403 or 404. That misses two things:

- **The status code is not the outcome.** An API can answer 404 and still have queued the job that writes the other
  tenant's data into the caller's export. The lab contains exactly this bug.
- **A broken app looks safe.** If exports fail for everyone, the worker is down, or the file is a format the test
  cannot read, "no leaked data found" is true and means nothing.

## How it works

Plant a unique marker, a canary, in each tenant's private data. `checkIsolation` then runs these steps:

1. **Controls.** Each tenant uses the feature on its own data and must find its own canary in the result.
2. **Attack.** The attacker uses the feature on the victim's resource. A refusal is noted, not trusted.
3. **Settle and inspect.** Once background work is quiet, everything the attacker can read is searched.
4. **Control again.** The attacker's own request still works, so the refusal was not an outage.

| Verdict | Meaning |
|---|---|
| `PASS` | No leak was found, and the check proved it would have seen one. |
| `FAIL` | One tenant could read the other's data. The report says where. |
| `INCONCLUSIVE` | No leak was found, but the check could not have seen one. The report says why. |

`assertIsolated` throws for anything but `PASS`, so it works in any test runner.

## Example

You supply the parts only your app knows: how to create a tenant, start the work, and read the result.

```ts
import { test } from "node:test"; // or Vitest, Jest, Playwright
import { assertIsolated, checkIsolation, createCanary, waitFor } from "tenantproof";

test("a report never contains another tenant's data", async () => {
  // Create two tenants and store each canary in that tenant's private data.
  const acme = await createTestTenant("acme", createCanary());
  const globex = await createTestTenant("globex", createCanary());

  const verdict = await checkIsolation({
    name: "report export",
    attacker: acme,
    victim: globex,
    // As `actor`, export `owner`'s project, wait for the job, and return what came back.
    run: async (actor, owner) => {
      const response = await actor.requestReport(owner.projectId);
      if (response.status !== 202) {
        return {
          status: "refused",
          detail: `HTTP ${response.status}`,
          outputs: [{ name: "response", body: response.text }],
        };
      }
      const file = await waitFor(() => actor.downloadIfReady(response.reportId), {
        what: "The export",
        timeoutMs: 30_000,
      });
      return { status: "completed", outputs: [{ name: "report.csv", body: file }] };
    },
    // Resolve once no background job from this test is waiting or running.
    settle: () => queueIsQuiet(),
    // Everything `actor` can read now.
    inspect: (actor) => actor.downloadAllReports(),
  });

  assertIsolated(verdict);
});
```

Outputs can be bytes or text. Plain text in UTF-8 or UTF-16 is searched as it is. For PDF, Excel or zip files, extract
the text yourself and pass it as a string; otherwise the check reports `INCONCLUSIVE`, not `PASS`.

[lab/test/lab.ts](lab/test/lab.ts) is a complete working example.

## Try the lab

The lab is a small app with a real API process, a real worker process and S3-compatible storage, in six variants. Four
are broken on purpose. The same check runs against all of them. You need Node 22.18 or newer and Docker.

```sh
npm ci
docker compose up -d --wait
npm run test:lab
docker compose down
```

**The lab is deliberately vulnerable. Run it on your own machine only.**

## What it does not do yet

- It finds data one tenant can **read**. It does not detect one tenant changing or deleting another's data.
- It runs one request at a time, so it cannot find leaks that need overlapping requests or jobs.
- It has been tested with the lab's own SQLite-backed queue and SeaweedFS. It has not been tested with BullMQ,
  PostgreSQL, Redis or AWS S3, although nothing in the library depends on which one you use.

A `PASS` covers one feature and two test tenants. It is not proof that the whole application is secure.

Use it only on systems you own or are allowed to test, with made-up data.

## License

[MIT](LICENSE). The library has no dependencies.
