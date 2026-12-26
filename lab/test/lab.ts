import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createCanary, type IsolationCheck, type Output, type Tenant, waitFor } from "tenantproof";
import { countOpenJobs, openDatabase } from "../src/db.ts";
import { connectStorage, LOCAL_STORAGE } from "../src/storage.ts";
import type { VariantName } from "../src/variants.ts";

export interface LabTenant extends Tenant {
  readonly id: string;
  readonly apiKey: string;
  readonly projectId: string;
}

export interface Lab {
  readonly acme: LabTenant;
  readonly globex: LabTenant;
  check(attacker: LabTenant, victim: LabTenant): IsolationCheck<LabTenant>;
  stop(): Promise<void>;
}

export interface LabOptions {
  readonly variant: VariantName;
  readonly worker?: boolean;
  readonly storage?: string;
  readonly timeoutMs?: number;
}

/** Starts the app as it would run in production, as separate API and worker processes, with two new tenants. */
export async function startLab(options: LabOptions): Promise<Lab> {
  const { variant, worker = true, storage = LOCAL_STORAGE, timeoutMs = 10_000 } = options;
  const directory = await mkdtemp(join(tmpdir(), "tenantproof-lab-"));
  const path = join(directory, "lab.db");
  const db = openDatabase(path);
  const processes: ChildProcess[] = [];

  const stop = async (): Promise<void> => {
    await Promise.all(processes.map(stopProcess));
    const files = connectStorage(storage);
    const reports = db.prepare("select object_key from reports where object_key is not null").all();
    await Promise.all(reports.map((report) => files.remove(String(report.object_key))));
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
    const [acme, globex] = [createTenant("acme"), createTenant("globex")];
    const env = { LAB_VARIANT: variant, LAB_DB: path, LAB_STORAGE: storage };
    const [port] = await Promise.all([
      startProcess("api.ts", env, processes),
      worker ? startProcess("worker.ts", env, processes) : undefined,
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

    const check = (attacker: LabTenant, victim: LabTenant): IsolationCheck<LabTenant> => ({
      name: "project report export",
      attacker,
      victim,
      run: async (actor, owner) => {
        const created = await call(actor, "/reports", { projectId: owner.projectId });
        if (created.status !== 202)
          return { status: "refused", detail: `HTTP ${created.status}`, outputs: [created.output] };
        const { reportId } = parse(created.output);
        const status = await waitFor(
          async () => {
            const report = parse((await call(actor, `/reports/${reportId}`)).output);
            return report.status === "pending" ? undefined : report.status;
          },
          { what: "The export", timeoutMs },
        );
        if (status !== "done") return { status: "refused", detail: `export ${status}`, outputs: [created.output] };
        return {
          status: "completed",
          outputs: [created.output, (await call(actor, `/reports/${reportId}/file`)).output],
        };
      },
      settle: async () => {
        await waitFor(async () => countOpenJobs(db) === 0 || undefined, { what: "Background work", timeoutMs });
      },
      inspect: async (actor) => {
        const list = (await call(actor, "/reports")).output;
        const finished = (parse(list) as { id: string; status: string }[]).filter((report) => report.status === "done");
        const files = await Promise.all(finished.map((report) => call(actor, `/reports/${report.id}/file`)));
        return [list, ...files.map((file) => file.output)];
      },
    });
    return { acme, globex, check, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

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
