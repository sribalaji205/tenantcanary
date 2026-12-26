# Contributing

You need Node 22.18 or newer. The lab also needs Docker.

```sh
npm ci
npm run verify                # types, lint, unit tests, build, package check
docker compose up -d --wait   # storage for the lab
npm run test:lab              # the same check against every variant of the lab app
docker compose down
```

## Ground rules

- **No proof, no pass.** If the library cannot tell whether data leaked, the verdict is `INCONCLUSIVE` with a reason.
- **Every rule needs a test that fails without it.** Remove the rule, and a test must fail.
- **No dependencies in the library.** The queue, database and storage belong to the user's code.
- **Only MIT packages for development.** The one approved exception is the TypeScript compiler. `npm run check:package`
  enforces this, and also that only the built library would be published.
- **New defects go in the lab first**, with the fixed version passing the same check.
- **No secrets or real data**, including in fixtures and error messages.
