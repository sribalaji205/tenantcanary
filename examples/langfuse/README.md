# TenantCanary against Langfuse

The same two checks as in the lab, against an app that somebody else wrote: [Langfuse](https://github.com/langfuse/langfuse)
4.105.0, with its web server, BullMQ worker, PostgreSQL, ClickHouse, Redis and file storage. The checks sign up two
customers, acme and globex, the way a browser and an API client would.

Run it from the root of the repository. It downloads about 800 MB the first time, needs about 4 GB of memory for Docker,
and takes about a minute.

```sh
npm ci && npm run build
docker compose -f examples/langfuse/compose.yaml up -d --wait
node --test examples/langfuse/langfuse.test.ts
docker compose -f examples/langfuse/compose.yaml down
```

| File | What it holds |
|---|---|
| [langfuse.test.ts](langfuse.test.ts) | The checks. Start here |
| [langfuse.ts](langfuse.ts) | What the checks need from the app: sign up, export, download, and a look at its queues |
| [compose.yaml](compose.yaml) | The app itself. It is reachable from your machine only, and `down` deletes all data |

## What it taught us

- **A 200 can be fine.** Asked for another customer's trace, Langfuse answers 200 with an empty list. A test that expects
  a 403 or 404 would report a leak that is not there.
- **One blind place is easy to miss.** Our first version looked for acme's traces with an empty id, and got an empty
  list. `inspect` now names each place, and each one must show the customer's own data.
- **`settle` needs a test of its own.** `twoCustomers` starts an export for each customer, waits for nothing but
  `settle`, and then expects both files to be there.
- **`checkOverlap` cannot be used for these exports.** Langfuse stores when an export ended, but not when it started. It
  also runs one export at a time, so two of them never overlap.

Langfuse passed every check. That covers four features and two test customers. It is not a security review, and this
project has no connection to Langfuse.
