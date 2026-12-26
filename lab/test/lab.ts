import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createCanary, type Output, type OverlapCheck, type Tenant, waitFor } from "tenantcanary";
import { countOpenJobs, openDatabase } from "../src/db.ts";
import type { Format } from "../src/formats.ts";
import { connectStorage, LOCAL_STORAGE } from "../src/storage.ts";
import type { VariantName } from "../src/variants.ts";

interface LabTenant extends Tenant {
  readonly id: string;
  readonly apiKey: string;
  readonly projectId: string;
}

export interface LabOptions {
  readonly variant: VariantName;
  /** How many jobs the worker takes at the same time. 0 means that no worker runs. */
  readonly jobsAtOnce?: number;
  readonly storage?: string;
  readonly timeoutMs?: number;
}

export interface Lab {
  /** The check for one feature, between two tenants that were just created. It works for both kinds of check. */
  check(feature: Feature): OverlapCheck<LabTenant>;
  stop(): Promise<void>;
}

/** An export of a project in one of the formats, the summary of a project, or the summary of a whole account. */
export type Feature = Format | "project summary" | "account summary";

/** Starts the app as it would run in production, as separate API and worker processes. */
export async function startLab(options: LabOptions): Promise<Lab> {
  const { variant, jobsAtOnce = 4, storage = LOCAL_STORAGE, timeoutMs = 10_000 } = options;
  const directory = await mkdtemp(join(tmpdir(), "tenantcanary-lab-"));
  const path = join(directory, "lab.db");
  const db = openDatabase(path);
  const processes: ChildProcess[] = [];

  const stop = async (): Promise<void> => {
    await Promise.all(processes.map(stopProcess));
    const files = connectStorage(storage);
    const reports = db.prepare("select object_key from reports where object_key is not null").all();
    for (const report of reports) await files.remove(String(report.object_key));
    db.close();
    await rm(directory, { recursive: true });
  };

  const createTenant = (name: string): LabTenant => {
    const tenant = { name, canary: createCanary(), id: randomUUID(), apiKey: randomUUID(), projectId: randomUUID() };
    db.prepare("insert into tenants (id, name, api_key) values (?, ?, ?)").run(tenant.id, name, tenant.apiKey);
    db.prepare("insert into projects (id, tenant_id) values (?, ?)").run(tenant.projectId, tenant.id);
    db.prepare("insert into invoices (tenant_id, project_id, note, cents) values (?, ?, ?, ?)").run(
      tenant.id,
      tenant.projectId,
      `Private note ${tenant.canary}`,
      12_345,
    );
    return tenant;
  };

  try {
    const env = { LAB_VARIANT: variant, LAB_DB: path, LAB_STORAGE: storage, LAB_JOBS_AT_ONCE: String(jobsAtOnce) };
    const [port] = await Promise.all([
      startProcess("api.ts", env, processes),
      jobsAtOnce > 0 ? startProcess("worker.ts", env, processes) : undefined,
    ]);

    const call = async (
      tenant: LabTenant,
      route: string,
      body?: unknown,
    ): Promise<{ status: number; output: Output }> => {
      const response = await fetch(`http://127.0.0.1:${port}${route}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization: `Bearer ${tenant.apiKey}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.status >= 500) throw new Error(`${route} answered HTTP ${response.status}`);
      return { status: response.status, output: { name: route, body: new Uint8Array(await response.arrayBuffer()) } };
    };

    const exportProject =
      (format: Format): OverlapCheck<LabTenant>["run"] =>
      async (actor, owner) => {
        const created = await call(actor, "/reports", { projectId: owner.projectId, format });
        if (created.status !== 202) return refused(created);
        const { reportId } = parse(created.output);
        const report = await waitFor(
          async () => {
            const latest = parse((await call(actor, `/reports/${reportId}`)).output);
            return latest.status === "pending" ? undefined : latest;
          },
          { what: "The export", timeoutMs },
        );
        if (report.status !== "done") return { ...refused(created), detail: `export ${report.status}` };
        return {
          status: "completed",
          outputs: [created.output, (await call(actor, `/reports/${reportId}/file`)).output],
          worked: { from: report.startedAt, to: report.finishedAt },
        };
      };

    /** A page that is ready at once, so the request itself is the work. */
    const open =
      (routeOf: (owner: LabTenant) => string): OverlapCheck<LabTenant>["run"] =>
      async (actor, owner) => {
        const from = performance.now();
        const page = await call(actor, routeOf(owner));
        if (page.status !== 200) return refused(page);
        return { status: "completed", outputs: [page.output], worked: { from, to: performance.now() } };
      };

    const runs = (feature: Feature): OverlapCheck<LabTenant>["run"] => {
      if (feature === "project summary") return open((owner) => `/projects/${owner.projectId}/summary`);
      if (feature === "account summary") return open(() => "/summary");
      return exportProject(feature);
    };

    const reports = async (actor: LabTenant): Promise<Output[]> => {
      const list = parse((await call(actor, "/reports")).output) as { id: string; status: string }[];
      const finished = list.filter((report) => report.status === "done");
      return Promise.all(finished.map(async (report) => (await call(actor, `/reports/${report.id}/file`)).output));
    };
    const summaries = async (actor: LabTenant): Promise<Output[]> =>
      Promise.all(["/summary", `/projects/${actor.projectId}/summary`].map(async (r) => (await call(actor, r)).output));

    const check = (feature: Feature): OverlapCheck<LabTenant> => ({
      name: feature.endsWith("summary") ? feature : `project report as ${feature}`,
      attacker: createTenant("acme"),
      victim: createTenant("globex"),
      rounds: 20,
      run: runs(feature),
      settle: async () => {
        await waitFor(async () => countOpenJobs(db) === 0 || undefined, { what: "Background work", timeoutMs });
      },
      inspect: feature.endsWith("summary") ? { summaries } : { reports, summaries },
    });
    return { check, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

const refused = ({ status, output }: { status: number; output: Output }) =>
  ({ status: "refused", detail: `HTTP ${status}`, outputs: [output] }) as const;

// biome-ignore lint/suspicious/noExplicitAny: the lab's own API, checked by the tests themselves
function parse(output: Output): any {
  return JSON.parse(Buffer.from(output.body).toString());
}

/** Starts one of the app's processes and returns the first line it prints, which means it is ready. */
async function startProcess(script: string, env: Record<string, string>, started: ChildProcess[]): Promise<string> {
  const path = fileURLToPath(new URL(`../src/${script}`, import.meta.url));
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", path], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  started.push(child);
  return new Promise((resolve, reject) => {
    createInterface({ input: child.stdout }).once("line", resolve);
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`${script} stopped with code ${code} before it was ready`)));
  });
}

async function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await once(child, "exit");
}
