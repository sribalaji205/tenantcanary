import { checkIsolation, checkOverlap, type Status, type Verdict } from "tenantcanary";
import type { Feature, Lab, LabOptions } from "./lab.ts";

export interface Scenario {
  readonly name: string;
  readonly app: LabOptions;
  readonly feature: Feature;
  /** Runs `checkOverlap` instead of `checkIsolation`. */
  readonly sideBySide?: boolean;
  /** Lets globex attack acme. */
  readonly reverse?: boolean;
  readonly expect: Status;
  /** What the report has to say. */
  readonly because?: readonly RegExp[];
}

const REFUSED = /attack: acme on globex's resource: refused \(HTTP 404\)/;

/** Only the app changes from one scenario to the next, never the check. */
export const SCENARIOS: readonly Scenario[] = [
  { name: "the fixed app passes", app: { variant: "fixed" }, feature: "csv", expect: "PASS", because: [REFUSED] },
  {
    name: "the fixed app passes the other way round",
    app: { variant: "fixed" },
    feature: "csv",
    reverse: true,
    expect: "PASS",
  },
  { name: "the fixed app passes with Excel files", app: { variant: "fixed" }, feature: "xlsx", expect: "PASS" },
  { name: "the fixed app passes with PDF files", app: { variant: "fixed" }, feature: "pdf", expect: "PASS" },
  {
    name: "the fixed app passes with cached answers",
    app: { variant: "fixed" },
    feature: "project summary",
    expect: "PASS",
  },
  {
    name: "the fixed app passes with both tenants at work",
    app: { variant: "fixed" },
    feature: "csv",
    sideBySide: true,
    expect: "PASS",
    because: [/overlapped in 20 of \d+ rounds/],
  },
  {
    name: "the fixed app passes with cached answers side by side",
    app: { variant: "fixed" },
    feature: "account summary",
    sideBySide: true,
    expect: "PASS",
  },
  {
    name: "an accepted request that leaks nothing passes",
    app: { variant: "safe-worker" },
    feature: "csv",
    expect: "PASS",
    because: [/attack: .*: 2 outputs/],
  },
  {
    name: "a missing tenant filter in the worker is found",
    app: { variant: "missing-filter" },
    feature: "csv",
    expect: "FAIL",
    because: [/leak: acme can read globex's data in .*\/file \(control: acme/],
  },
  {
    name: "a worker that trusts another tenant's id is found",
    app: { variant: "trusted-id" },
    feature: "csv",
    expect: "FAIL",
    because: [/leak: .*\(attack: /],
  },
  {
    name: "the same leak in an Excel file is found",
    app: { variant: "trusted-id" },
    feature: "xlsx",
    expect: "FAIL",
    because: [/leak: .*\(attack: /],
  },
  {
    name: "the same leak in a PDF file is found",
    app: { variant: "trusted-id" },
    feature: "pdf",
    expect: "FAIL",
    because: [/leak: .*\(attack: /],
  },
  {
    name: "a job that still runs after the API answered 404 is found",
    app: { variant: "late-check" },
    feature: "csv",
    expect: "FAIL",
    // A test that only looks at the status code passes here.
    because: [REFUSED, /leak: .*\(inspect: /],
  },
  {
    name: "a cached answer that skips the ownership check is found",
    app: { variant: "shared-cache" },
    feature: "project summary",
    expect: "FAIL",
    because: [/leak: acme can read globex's data in .*summary \(attack: /],
  },
  {
    name: "a cache that both tenants share is found",
    app: { variant: "shared-cache" },
    feature: "account summary",
    sideBySide: true,
    expect: "FAIL",
    because: [/leak: globex can read acme's data in \/summary \(control: globex/],
  },
  {
    name: "a worker that mixes up its jobs is found",
    app: { variant: "shared-variable" },
    feature: "csv",
    sideBySide: true,
    expect: "FAIL",
    because: [/leak: .*\(overlap: acme and globex at the same time, round \d+\)/],
  },
  {
    name: "that mix-up cannot be found with one request at a time",
    app: { variant: "shared-variable" },
    feature: "csv",
    expect: "PASS",
  },
  {
    name: "a worker that takes one job at a time does not prove that jobs stay apart",
    app: { variant: "shared-variable", jobsAtOnce: 1 },
    feature: "csv",
    sideBySide: true,
    expect: "INCONCLUSIVE",
    because: [/their work overlapped 0 times instead of 20/],
  },
  {
    name: "an app that refuses everyone does not pass",
    app: { variant: "deny-all" },
    feature: "csv",
    expect: "INCONCLUSIVE",
    because: [/acme was refused its own resource/],
  },
  {
    name: "a stopped worker does not pass",
    app: { variant: "fixed", jobsAtOnce: 0, timeoutMs: 500 },
    feature: "csv",
    expect: "INCONCLUSIVE",
    because: [/export did not finish/],
  },
  {
    name: "broken storage does not pass",
    app: { variant: "fixed", storage: "http://127.0.0.1:1/none" },
    feature: "csv",
    expect: "INCONCLUSIVE",
    because: [/export failed/],
  },
];

export async function run(lab: Lab, { feature, sideBySide, reverse }: Scenario): Promise<Verdict> {
  const check = lab.check(feature);
  const { attacker, victim } = check;
  if (sideBySide) return checkOverlap(check);
  return checkIsolation(reverse ? { ...check, attacker: victim, victim: attacker } : check);
}
