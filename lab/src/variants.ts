/**
 * The same app with different planted defects. Everything here except `fixed` and `safe-worker` is deliberately
 * broken: run it on your own machine only, never deploy it.
 */
export const VARIANTS = {
  /** The API checks ownership first, cached answers belong to one tenant, and the worker filters by tenant as well. */
  fixed: { api: "checks-first", cache: "per-tenant", worker: "scoped" },
  /** The API forgets the check, but the worker still filters by tenant. Untidy, yet nothing leaks. */
  "safe-worker": { api: "never-checks", cache: "per-tenant", worker: "scoped" },
  /** The worker exports every tenant's rows. */
  "missing-filter": { api: "checks-first", cache: "per-tenant", worker: "unfiltered" },
  /** The API accepts another tenant's project id, and the worker trusts the job it is given. */
  "trusted-id": { api: "never-checks", cache: "per-tenant", worker: "trusts-job" },
  /** The API answers 404, but only after it has queued the job. */
  "late-check": { api: "checks-last", cache: "per-tenant", worker: "trusts-job" },
  /** The API refuses everyone, so it looks safe to a test that only expects a refusal. */
  "deny-all": { api: "refuses-all", cache: "per-tenant", worker: "scoped" },
  /** The API caches answers by address alone, so a tenant can get an answer that was made for another one. */
  "shared-cache": { api: "checks-first", cache: "per-address", worker: "scoped" },
  /** The worker keeps "the current job" in one variable, although it works on several jobs at the same time. */
  "shared-variable": { api: "checks-first", cache: "per-tenant", worker: "shares-variable" },
} as const;

export type VariantName = keyof typeof VARIANTS;

export function variantFromEnv(): (typeof VARIANTS)[VariantName] {
  const name = requireEnv("LAB_VARIANT");
  if (!Object.hasOwn(VARIANTS, name)) throw new Error(`Unknown LAB_VARIANT "${name}"`);
  return VARIANTS[name as VariantName];
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
