# Architecture

```mermaid
flowchart LR
  subgraph Your test
    R[run] --- S[settle] --- I[inspect]
  end
  C[checkIsolation] --> R
  C --> S
  C --> I
  R --> X[scan for both canaries]
  I --> X
  X --> V[PASS, FAIL or INCONCLUSIVE]
```

| File | Job |
|---|---|
| `src/check.ts` | Runs the steps in order and decides the verdict |
| `src/scan.ts` | Looks for a canary, and says whether the content could be read at all |
| `src/canary.ts` | Creates canaries and refuses weak ones |
| `src/wait.ts` | Waits for a job, with a time limit |
| `src/report.ts` | Text report, and the errors that fail a test |
| `src/redact.ts` | Removes credentials from names and error messages |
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
- **Readable means "decodes as text".** A list of known binary formats would miss the next one. PDF is the one format
  named, because a PDF can be valid text and still hide its content.
- **No dependencies, and no queue or storage adapters.** Your test already has those clients.
- **The lab uses a queue table in SQLite, not BullMQ.** BullMQ is MIT, but it depends on packages that are not, and this
  project allows only MIT packages. The worker is still a separate process taking jobs from a queue.
