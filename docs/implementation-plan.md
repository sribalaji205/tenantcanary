# Plan and status

| Step | Scope | Status |
|---|---|---|
| 1 | Ask SaaS developers whether a worker, cache or export has ever leaked data, and how they test for it | Not started |
| 2 | First real test: API, worker and stored file, with planted defects | **Done**, results below |
| 3 | Overlapping jobs, shared caches, Excel and PDF files, and 200 runs without a false failure | Not started |
| 4 | Use it on an open-source app written by someone else | Not started |
| 5 | Decide whether to publish v0.1. Check that the name is free first | Not started |

`"private": true` in `package.json` blocks an accidental `npm publish` until step 5.

## Step 2 result (26 Dec 2026)

Run on macOS (Apple silicon) from a clean copy of the committed files, with SeaweedFS 4.59 as storage.

| Check | Result |
|---|---|
| Types (TypeScript 7.1.2, strict) and lint (Biome 2.6.12) | No errors |
| Unit tests | 45 passed on Node 24.19.0 and on Node 22.18.0, the oldest supported version |
| Lab | 9 scenarios behaved as expected on both versions: 3 safe setups pass, 3 leaks are found, 3 setups that prove nothing are inconclusive |
| Repeated lab runs | 43 rounds in 50 seconds, 387 scenario runs, no wrong result |
| Deliberate breaks | 25 rules in the library changed one at a time. A unit test failed every time |
| Package check | 36 development packages, all MIT except the TypeScript compiler. 17 files to publish, no dependencies |

Not checked yet: Linux, Windows, CI, large files, and any app other than the lab. What the library itself does not cover
is listed in the [README](../README.md#what-it-does-not-do-yet).

## Website (26 Dec 2026)

The landing page is in `site/`. `.github/workflows/pages.yml` publishes it to
<https://sribalaji205.github.io/tenantproof/> when a push to `main` changes it. It is plain HTML, CSS and JavaScript in
one file, and it loads nothing from other sites.

GitHub Pages has to be turned on once: repository Settings → Pages → Source → "GitHub Actions".

The page repeats facts from this repository, so update it when one of them changes: the lab apps and their verdicts, the
sample report, the 387 repeated runs, the limits, the roadmap and the code example.

## Decisions made in step 2

- Development packages must be MIT. This ruled out BullMQ, Vitest, Express and the AWS SDK, which either are not MIT or
  install packages that are not. Node's own test runner, HTTP server and SQLite replace three of them, and `aws4fetch`
  replaces the AWS SDK.
- The lab's queue is therefore a table in SQLite. Trying the library with real BullMQ jobs is left to step 4, in an app
  that already uses it.
