import { setTimeout as sleep } from "node:timers/promises";
import { finishJob, openDatabase, type ReportJob, takeJob } from "./db.ts";
import { connectStorage } from "./storage.ts";
import { requireEnv, variantFromEnv } from "./variants.ts";

const { worker } = variantFromEnv();
const db = openDatabase(requireEnv("LAB_DB"));
const storage = connectStorage(requireEnv("LAB_STORAGE"));

function selectInvoices({ tenantId, projectId }: ReportJob): Record<string, unknown>[] {
  switch (worker) {
    case "scoped":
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
  const rows = selectInvoices(job).map((row) => `"${String(row.note).replaceAll('"', '""')}",${row.cents}`);
  const key = `exports/${job.tenantId}/${job.reportId}.csv`;
  await storage.put(key, ["note,cents", ...rows, ""].join("\r\n"));
  db.prepare("update reports set status = 'done', object_key = ? where id = ?").run(key, job.reportId);
}

console.log("ready");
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
