# Contributing

You need Node 22.18 or newer. The lab also needs Docker.

```sh
npm ci
npm run verify                # types, lint, unit tests, build, package check
docker compose up -d --wait   # storage for the lab
npm run test:lab              # the same checks against every variant of the lab app
npm run test:lab:repeat -- 50 # every scenario 50 times, to find a verdict that changes from run to run
docker compose down
```

[CI](.github/workflows/ci.yml) runs the first two and the lab on Linux, with the oldest supported version of Node and the
current one. [examples/langfuse](examples/langfuse/) is a longer test against a real app. Run it before a release.

## Ground rules

- **No proof, no pass.** If the library cannot tell whether data leaked, the verdict is `INCONCLUSIVE` with a reason.
- **Every rule needs a test that fails without it.** Remove the rule, and a test must fail.
- **Tests give the same result every time.** Canaries are random, so a test must not depend on how one compresses.
- **No dependencies in the library.** The queue, database and storage belong to the user's code.
- **Only MIT packages for development.** The one approved exception is the TypeScript compiler. `npm run check:package`
  enforces this, and also that only the built library would be published.
- **New defects go in the lab first**, with the fixed version passing the same check.
- **No secrets or real data**, including in fixtures and error messages.
