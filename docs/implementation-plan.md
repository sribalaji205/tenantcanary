# Plan and status

| Step | Scope | Status |
|---|---|---|
| 1 | Ask SaaS developers whether a worker, cache or export has ever leaked data, and how they test for it | Not started |
| 2 | First real test: API, worker and stored file, with planted defects | **Done**, results below |
| 3 | Overlapping jobs, shared caches, Excel and PDF files, and 200 runs without a false failure | **Done**, results below |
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

## Step 3 result (26 Dec 2026)

New in the library: `checkOverlap`, and readers for zip, gzip, Excel, Word, OpenDocument and PDF files. New in the lab:
two defects (a shared cache, a variable shared between jobs), and exports as Excel and PDF.

| Check | Result |
|---|---|
| Unit tests | 164 passed on macOS with Node 24.19.0 and 22.18.0, and on Linux (arm64) with Node 22.18.0 |
| Unit tests, repeated | 200 runs, no failure |
| Lab | 21 scenarios behaved as expected on the same three systems: 8 safe setups pass, 8 leaks are found, 4 setups that prove nothing are inconclusive, and one shows a mix-up that `checkIsolation` cannot see |
| Lab, repeated | The 17 scenarios that pass or fail, 200 times each: 3,400 runs in 2 minutes, no wrong result |
| Files from other programs | 34 files from 14 programs and libraries: 31 read, and 3 correctly reported as unread (an encrypted PDF, `.xls`, `.xlsb`) |
| Damaged files | 1.7 million files with a changed byte or a missing end. None was taken for a file without a leak |
| Very large files | A 1 GB CSV file takes 11 seconds, a 300 MB Excel sheet 7 seconds. A small file that unpacks to more than 1 GB is refused after 0.3 seconds |
| Deliberate breaks | 166 rules in the library changed one at a time. A unit test failed for 163. Of the other three, two are the 1 GB limits, checked by hand, and one makes no difference |

What went wrong on the way, so that it does not happen again:

- A unit test failed in one run out of six. It hid a random canary with Brotli, which sometimes leaves a short text
  readable. The library was right to report a leak. Tests now use a format that hides the text every time.
- 44 of the rules had no test at first. Some were not needed and are gone. The others have one now.
- The reason for a refusal was not searched. An app that names the other tenant's data in its error message could have
  passed.

Not covered: one kind of damage cannot be noticed by any reader. If a digit changes in the table that says which letters
a PDF font shows, and the table is not compressed, the file is still valid and simply shows another letter.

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

## Decisions made in step 3

- Own readers instead of packages, for the reasons in [ARCHITECTURE.md](../ARCHITECTURE.md#decisions).
- `rounds` has no default. How many rounds are enough depends on the app, and a hidden number would look like a promise.
- Scanning pictures for text is out of scope. It would need a large package, and it is never certain.
