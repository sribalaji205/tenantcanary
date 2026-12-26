# Plan and status

| Step | Scope | Status |
|---|---|---|
| 1 | Ask SaaS developers whether a worker, cache or export has ever leaked data, and how they test for it | Not started |
| 2 | First real test: API, worker and stored file, with planted defects | **Done**, results below |
| 3 | Overlapping jobs, shared caches, Excel and PDF files, and 200 runs without a false failure | **Done**, results below |
| 4 | Use it on an open-source app written by someone else | **Done**, results below |
| 5 | Decide whether to publish v0.1. Check that the name is free first | Name checked: it is taken. **The decision is open**, see below |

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

## Step 4 result (26 Dec 2026)

[examples/langfuse](../examples/langfuse/) runs both checks against Langfuse 4.105.0, unchanged, in Docker: a web server,
a BullMQ worker, PostgreSQL, ClickHouse, Redis and SeaweedFS.

| Check | Result |
|---|---|
| Langfuse keeps two customers apart | 4 of 4 checks pass: trace export, export download, trace by id, and a cached prompt read 100 times side by side |
| The checks can fail there | Yes, three ways. Globex invites acme's user, and the export check finds globex's traces in the file. In a local copy without the project in the cache key, and in one without the owner check of the download, the same checks find the leak |
| Repeated | 4 full runs, the same verdicts every time, 52 to 55 seconds each |
| Code a user has to write | 210 lines for the app (sign-up, export, download, queues) and 120 for five checks |

What the trial changed in the library:

- **`inspect` names its places, and each one has to show the reader's own canary.** Our own first version searched an
  empty list of traces, because of a wrong parameter. One list for everything hid that, so the check could have passed
  without having looked.
- **The second control comes before `settle` and `inspect`.** With a `settle` that never waits, the lab's `late-check`
  app passed 25 times out of 25. In the new order the same mistake no longer hides the leak: it failed 25 times out of 25.

After these changes: 166 unit tests pass on macOS (Node 24.19.0 and 22.18.0) and on Linux (arm64, Node 22.18.0), and so
do the 22 lab tests. 200 more runs of each of the 17 repeated scenarios gave 3,400 correct results. 170 rules were broken
one at a time, and a unit test failed for 167. The other three are the ones named above.

Not possible: `checkOverlap` for Langfuse's exports. The app does not store when an export started, and it runs one at a
time.

## Step 5: to be decided

- **The name is taken.** `tenantproof` on npm is a small checker for Supabase projects (0.1.0, June 2026). npm also
  refuses a new name that differs only in dashes, so `tenant-proof` is no way out. Several other projects on GitHub have
  the name too, some of them in the same field.
- **Recommendation: rename before the first release**, while nobody depends on the name and no search engine knows it.
  `tenantcanary`, `wrongtenant` and `isolationproof` had no package on npm and no repository on GitHub on 26 Dec 2026.
  The alternative is a name under the maintainer's own npm account, such as `@account/tenantproof`.
- **Is it ready?** The two checks hold up in the lab and in one real app. What is missing is a user: step 1 has not
  started. Version 0.1 is a good way to get one, as long as it says how early it is.

[releasing.md](releasing.md) has the steps.

## Website (26 Dec 2026)

The landing page is in `site/`. `.github/workflows/pages.yml` publishes it to
<https://sribalaji205.github.io/tenantproof/> when a push to `main` changes it. It is plain HTML, CSS and JavaScript
without a build step, and it loads nothing from other sites. There are two pages: the home page, and a guide on testing
tenant isolation in `site/how-to-test-tenant-isolation/`. The guide's code example ran against the eight lab apps, five
times each: it passed for the two safe ones and failed for the six broken ones.

GitHub Pages has to be turned on once: repository Settings → Pages → Source → "GitHub Actions".

The page repeats facts from this repository, so update it when one of them changes: the lab apps and their verdicts, the
sample report, the test numbers, the Langfuse results, the limits, the roadmap and the code examples. The scripts and
the styles are shared by both pages. The Content-Security-Policy in each page holds the hash of the one inline script,
so changing that script means changing the hash.

**Search engines.** After each deployment the workflow sends the addresses in `sitemap.xml` to IndexNow, which Bing and
others use. Its key is the `.txt` file with the long name in `site/`; it is public on purpose. When a page is added or
changed, update `sitemap.xml`. Google does not take part. It needs one manual step by the owner:

1. In [Google Search Console](https://search.google.com/search-console), add the property
   `https://sribalaji205.github.io/tenantproof/` with the type "URL prefix".
2. Choose "HTML tag", and put the tag into the head of `site/index.html`. Publish, then press "Verify".
3. Under "Sitemaps", submit `sitemap.xml`. Under "URL inspection", request indexing for both pages.

Do this after the name is decided, because a new name changes every address.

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
