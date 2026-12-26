import { setTimeout as sleep } from "node:timers/promises";
import { finishJob, openDatabase, type ReportJob, takeJob } from "./db.ts";
import { type Row, WRITERS } from "./formats.ts";
import { connectStorage } from "./storage.ts";
import { requireEnv, variantFromEnv } from "./variants.ts";

const { worker } = variantFromEnv();
const db = openDatabase(requireEnv("LAB_DB"));
const storage = connectStorage(requireEnv("LAB_STORAGE"));

/** The defect in "shared-variable": one variable for every job this process is working on. */
let currentJob: ReportJob;

function selectInvoices({ tenantId, projectId }: ReportJob): Record<string, unknown>[] {
  switch (worker) {
    case "scoped":
    case "shares-variable":
      return db
        .prepare("select note, cents from invoices where project_id = ? and tenant_id = ?")
        .all(projectId, tenantId);
    case "trusts-job":
      return db.prepare("select note, cents from invoices where project_id = ?").all(projectId);
    case "unfiltered":
      return db.prepare("select note, cents from invoices").all();
  }
}

async function exportReport(job: ReportJob): Promise<void> {
  currentJob = job;
  db.prepare("update reports set started_at = ? where id = ?").run(Date.now(), job.reportId);
  await sleep(10); // Stands for any slow call, such as loading a template.
  const rows = selectInvoices(worker === "shares-variable" ? currentJob : job);
  const key = `exports/${job.tenantId}/${job.reportId}.${job.format}`;
  await storage.put(key, WRITERS[job.format](rows as unknown as Row[]));
  db.prepare("update reports set status = 'done', object_key = ?, finished_at = ? where id = ?").run(
    key,
    Date.now(),
    job.reportId,
  );
}

async function takeJobs(): Promise<never> {
  for (;;) {
    const next = takeJob(db);
    if (!next) {
      await sleep(20);
      continue;
    }
    try {
      await exportReport(next.job);
      finishJob(db, next.id);
    } catch (error) {
      db.prepare("update reports set status = 'failed' where id = ?").run(next.job.reportId);
      finishJob(db, next.id, error instanceof Error ? error.message : String(error));
    }
  }
}

console.log("ready");
await Promise.all(Array.from({ length: Number(requireEnv("LAB_JOBS_AT_ONCE")) }, takeJobs));
