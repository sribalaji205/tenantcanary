# Architecture

```mermaid
flowchart LR
  subgraph Your test
    R[run] --- S[settle] --- I[inspect]
  end
  C[checkIsolation and checkOverlap] --> R
  C --> S
  C --> I
  R --> X[scan for both canaries]
  I --> X
  Z[readers for zip, gzip and PDF] --- X
  X --> V[PASS, FAIL or INCONCLUSIVE]
```

| File | Job |
|---|---|
| `src/check.ts` | `checkIsolation`: the order of its steps |
| `src/overlap.ts` | `checkOverlap`: the rounds, and whether the work really overlapped |
| `src/evidence.ts` | The steps both checks are made of, what counts as a leak or a gap, and the verdict |
| `src/types.ts` | The public types |
| `src/scan.ts` | Looks for a canary, and says what could not be read |
| `src/zip.ts` | Opens zip files, and with them Excel, Word and OpenDocument |
| `src/pdf*.ts` | Collects the text of a PDF: its syntax, its objects, the letters of its fonts, and what its pages show |
| `src/canary.ts` | Creates canaries and refuses weak ones |
| `src/wait.ts` | Waits for a job, with a time limit |
| `src/report.ts` | Text report, and the errors that fail a test |
| `src/redact.ts` | Removes credentials from names and error messages |
| `test/files/` | Files made by other programs, which the readers have to understand |
| `lab/` | Example app with planted defects, and the check that finds them |
| `site/` | Landing page: static files with no dependencies and no build step |

## Decisions

- **A leak outranks everything.** Seeing the victim's canary is proof by itself, so the verdict is `FAIL` even when
  another step failed.
- **Anything unproven is a gap, and one gap rules out `PASS`.** This covers a tenant refused its own data, a canary
  missing from its owner's result, an unreadable file, a timeout, and an `inspect` that misses the attacker's own file.
- **`run`, `settle` and `inspect` are all required.** An optional `settle` would let a test pass while a leaking job
  was still queued.
- **An attack that returns the attacker's own data is a gap.** The likely cause is a `run` that ignores its `owner`
  argument, so nothing was attacked. An app that ignores the id and always returns the caller's own data gets the same
  result. That is safe behaviour the check cannot tell apart yet.
- **Nobody attacks in `checkOverlap`.** Each tenant only uses its own data, so a leak there can only be a mix-up. A leak
  found by an attack that also overlaps could be either, and the report could not say which.
- **An overlap has to be proven.** `run` returns when the app worked on the job, and only rounds in which both times
  overlap count. Two requests sent together prove nothing: a worker that takes one job at a time handles them one after
  the other, and passes any such test.
- **Readable means "decodes as text".** A list of known binary formats would miss the next one.
- **A reader accounts for everything or gives up.** Zip, gzip and PDF files are opened by about 600 lines of our own.
  A package for it would be a dependency, and such packages are made to show a document: they skip what they do not
  understand, and a skipped part looks like a clean one. Here an unknown letter, a missing part or a wrong checksum
  makes the file unread.
- **Every file is also searched byte by byte.** A canary that can be seen there is a leak, whatever the format is.
- **Pictures inside a document are counted, not refused.** Most real reports have a logo. A picture on its own is
  unread.
- **No dependencies, and no queue or storage adapters.** Your test already has those clients.
- **The lab uses a queue table in SQLite, not BullMQ.** BullMQ is MIT, but it depends on packages that are not, and this
  project allows only MIT packages. The worker is still a separate process taking jobs from a queue.
