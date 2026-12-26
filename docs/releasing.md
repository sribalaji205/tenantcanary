# Releasing

Nothing publishes by itself, and `"private": true` in `package.json` makes npm refuse. The name was chosen in
[step 5 of the plan](implementation-plan.md#step-5-name-decided-release-open).

## First release

1. Check that the name `tenantcanary` is still free. A 404 means that it is:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' https://registry.npmjs.org/tenantcanary
   ```

2. Remove `"private": true`.
3. Test what would be published:

   ```sh
   npm ci
   npm run verify
   docker compose up -d --wait && npm run test:lab && docker compose down
   npm pack --dry-run
   ```

   Then run [the Langfuse example](../examples/langfuse/).
4. Commit, tag the commit with `v0.1.0`, and push both.
5. Publish from your own machine. npm asks for the second factor of your account:

   ```sh
   npm login
   npm publish --access public
   ```

   npm can let GitHub Actions publish without a stored token ("trusted publishing"), but only for a package that already
   exists. So the first release is always made by hand.

## Later releases

Set up trusted publishing in the settings of the package on npm, and add a workflow that is started by hand and runs
`npm run verify` before `npm publish`. Releases made that way also show which commit they were built from.
