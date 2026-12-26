# TenantCanary

Tests that one customer of your SaaS cannot get another customer's data, all the way from the API call through the
background job to the file it produces. A check that proves nothing does not pass.

**[See the leak happen, step by step](https://sribalaji205.github.io/tenantcanary/)** ·
**[Guide: how to test tenant isolation](https://sribalaji205.github.io/tenantcanary/how-to-test-tenant-isolation/)**

> **Status: early.** Two checks work end to end against the included lab app, and against
> [an open-source app written by someone else](examples/langfuse/). Nothing is published to npm yet.

## The problem

Most isolation tests ask the API for another tenant's record and expect a 403 or 404. That misses three things:

- **The status code is not the outcome.** An API can answer 404 and still have queued the job that writes the other
  tenant's data into the caller's export. The lab contains exactly this bug.
- **A broken app looks safe.** If exports fail for everyone, the worker is down, or the file is a format the test
  cannot read, "no leaked data found" is true and means nothing.
- **Real customers use the app at the same time.** A cache or a variable that two of them share only leaks when their
  work overlaps, and a test that sends one request at a time never sees it.

## How it works

Plant a unique marker, a canary, in each tenant's private data. Then run one check or both.

**`checkIsolation`: one tenant tries to get the other's data.**

1. **Controls.** Each tenant uses the feature on its own data and must find its own canary in the result.
2. **Attack.** The attacker uses the feature on the victim's resource. A refusal is noted, not trusted.
3. **Control again.** The attacker's own request still works, so the refusal was not an outage.
4. **Settle and inspect.** Once background work is quiet, every place where the attacker can read data is searched.

**`checkOverlap`: both tenants only use their own data, side by side.**

1. **Controls.** One tenant after the other. This finds a cache that both of them share.
2. **Overlap.** Both at the same moment, until their work has overlapped as often as you ask. This finds a worker that
   mixes up the jobs it is working on.
3. **Settle and inspect.** Every place where one of them can read data is searched.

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
import { assertIsolated, checkIsolation, checkOverlap, createCanary, waitFor } from "tenantcanary";
import type { OverlapCheck } from "tenantcanary";

test("a report never contains another tenant's data", async () => {
  // Create two tenants and store each canary in that tenant's private data.
  const acme = await createTestTenant("acme", createCanary());
  const globex = await createTestTenant("globex", createCanary());

  const check: OverlapCheck<TestTenant> = {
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
      const report = await waitFor(() => actor.finishedReport(response.reportId), {
        what: "The export",
        timeoutMs: 30_000,
      });
      return {
        status: "completed",
        outputs: [{ name: "report.xlsx", body: await actor.download(report) }],
        worked: { from: report.startedAt, to: report.finishedAt }, // for checkOverlap
      };
    },
    // Resolve once no background job from this test is waiting or running.
    settle: () => queueIsQuiet(),
    // Every place where `actor` can read data now. Each one must show `actor`'s own canary.
    inspect: {
      reports: (actor) => actor.downloadAllReports(),
      search: (actor) => actor.searchForEverything(),
    },
    // For checkOverlap: how often both tenants' work must have overlapped.
    rounds: 20,
  };

  assertIsolated(await checkIsolation(check));
  assertIsolated(await checkOverlap(check));
});
```

`checkIsolation` alone needs neither `worked` nor `rounds`; its type is `IsolationCheck`.
[lab/test/lab.ts](lab/test/lab.ts) is a complete working example of both.

**Test your `settle` once.** It is the one function the check has to trust. Start a job without waiting for it, call
`settle`, and make sure that the job is done. A `settle` that watches the wrong queue returns at once, and a leak that
arrives a moment later can be missed.

## Files it can search

Pass a file as it is. What cannot be read completely makes the check `INCONCLUSIVE`, never `PASS`.

| Read | Not read: extract the text yourself and pass it as a string |
|---|---|
| Text, CSV, JSON, HTML and XML, in UTF-8 or UTF-16 | Encrypted files |
| Excel (`.xlsx`), Word (`.docx`) and OpenDocument (`.ods`, `.odt`) | Older Excel files (`.xls`) and binary ones (`.xlsb`) |
| PDF | PDFs with a font that does not say which letters it shows |
| zip and gzip, also inside each other | Anything else that is not text, such as Parquet or Brotli |

Words that are split by formatting are found, for example when half of a cell is bold. **Text inside a picture is never
found.** Pictures in a document do not stop a `PASS`, because most reports have a logo, but the report says how many
were not searched.

## Try the lab

The lab is a small app with a real API process, a real worker process and S3-compatible storage, in eight variants. Six
are broken on purpose: a missing filter, a trusted id, a job that runs after a 404, a shared cache, a variable shared
between jobs, and an API that refuses everyone. The same checks run against all of them. You need Node 22.18 or newer
and Docker.

```sh
npm ci
docker compose up -d --wait
npm run test:lab
docker compose down
```

**The lab is deliberately vulnerable. Run it on your own machine only.**

## Tried on a real app

[examples/langfuse](examples/langfuse/) runs the checks against Langfuse 4.105.0, an open-source app with a web server,
a BullMQ worker, PostgreSQL, ClickHouse, Redis and file storage. Two new customers, acme and globex:

| What happens | Answer | Verdict |
|---|---|---|
| Acme exports the traces of globex's project | 401 | `PASS` |
| Acme downloads globex's finished export through its own project | 404 | `PASS` |
| Acme reads globex's trace by its id | 200, with an empty list | `PASS` |
| Both read a cached prompt with the same name, 100 times at the same moment | Each gets its own | `PASS` |
| Globex invites acme's user, who then exports globex's traces | The file | `FAIL`, as it should |

The last row shows that the check can see globex's data in a real export. We also removed one condition from a local
copy of the app, twice: the project in the cache key, and the owner check of the download. The same checks found both.
This is a test of TenantCanary, not a security review of Langfuse.

## What it does not do yet

- It finds data one tenant can **read**. It does not detect one tenant changing or deleting another's data.
- It looks for the data of the two test tenants you give it. Data of a third one goes unnoticed.
- `checkOverlap` proves that the work overlapped, not that it hit the one moment that matters. A rare mix-up can still
  be missed. More rounds find rarer ones.
- `checkOverlap` has to know when a job started and ended. Not every app stores that. Langfuse, for example, only
  stores when an export ended.
- It has been used with two apps, the lab and Langfuse, and with SeaweedFS as storage. Nothing in the library depends on
  which queue, database or storage you use.

A `PASS` covers one feature and two test tenants. It is not proof that the whole application is secure.

Use it only on systems you own or are allowed to test, with made-up data.

## License

[MIT](LICENSE). The library has no dependencies.
