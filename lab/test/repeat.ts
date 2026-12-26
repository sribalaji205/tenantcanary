// Runs every scenario that ends in PASS or FAIL many times, to find a verdict that changes from run to run.
// Usage: npm run test:lab:repeat -- 200
import { formatVerdict } from "tenantcanary";
import { startLab } from "./lab.ts";
import { run, SCENARIOS, type Scenario } from "./scenarios.ts";

const times = Number(process.argv[2] ?? 200);
const APPS_AT_ONCE = 8;
const RUNS_PER_APP = 25;

/** One answer in this scenario is cached for everybody, so only the first check on each app tells something. */
const runsPerApp = ({ app, feature }: Scenario): number =>
  app.variant === "shared-cache" && feature === "account summary" ? 1 : RUNS_PER_APP;

const scenarios = SCENARIOS.filter((scenario) => scenario.expect !== "INCONCLUSIVE");
const right = new Map(scenarios.map((scenario) => [scenario, 0]));
const queue = scenarios.flatMap((scenario) => {
  const size = runsPerApp(scenario);
  return Array.from({ length: Math.ceil(times / size) }, (_, i) => ({
    scenario,
    runs: Math.min(size, times - i * size),
  }));
});

async function work(): Promise<void> {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { scenario, runs } = next;
    const lab = await startLab(scenario.app);
    try {
      for (let i = 0; i < runs; i++) {
        const verdict = await run(lab, scenario);
        if (verdict.status === scenario.expect) right.set(scenario, (right.get(scenario) ?? 0) + 1);
        else console.error(`"${scenario.name}" went wrong:\n${formatVerdict(verdict)}`);
      }
    } finally {
      await lab.stop();
    }
  }
}

const started = performance.now();
await Promise.all(Array.from({ length: APPS_AT_ONCE }, work));
for (const [scenario, count] of right)
  console.log(`${String(count).padStart(5)} of ${times} ${scenario.expect}  ${scenario.name}`);
const wrong = [...right.values()].reduce((sum, count) => sum + times - count, 0);
console.log(
  `${scenarios.length * times} runs in ${Math.round((performance.now() - started) / 1000)} seconds, ${wrong} wrong`,
);
process.exitCode = wrong === 0 ? 0 : 1;
