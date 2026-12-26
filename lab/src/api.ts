import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { enqueue, openDatabase } from "./db.ts";
import { type Format, isFormat, MEDIA_TYPES } from "./formats.ts";
import { connectStorage } from "./storage.ts";
import { requireEnv, variantFromEnv } from "./variants.ts";

const { api, cache } = variantFromEnv();
const db = openDatabase(requireEnv("LAB_DB"));
const storage = connectStorage(requireEnv("LAB_STORAGE"));

interface Report {
  readonly id: string;
  readonly status: string;
  readonly object_key: string | null;
  readonly started_at: number | null;
  readonly finished_at: number | null;
}

/** Adding up a large account is slow, so answers are kept. */
const cachedAnswers = new Map<string, unknown>();

/** The tenant id behind the request's API key. */
function authenticate(request: IncomingMessage): string | undefined {
  const key = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
  const row = key === undefined ? undefined : db.prepare("select id from tenants where api_key = ?").get(key);
  return row && String(row.id);
}

function ownsProject(tenantId: string, projectId: string): boolean {
  return db.prepare("select 1 from projects where id = ? and tenant_id = ?").get(projectId, tenantId) !== undefined;
}

function findReport(tenantId: string, id: string): Report | undefined {
  return db.prepare("select * from reports where id = ? and tenant_id = ?").get(id, tenantId) as Report | undefined;
}

function startReport(tenantId: string, projectId: string, format: Format): string {
  const reportId = randomUUID();
  db.prepare("insert into reports (id, tenant_id, project_id) values (?, ?, ?)").run(reportId, tenantId, projectId);
  enqueue(db, { reportId, tenantId, projectId, format });
  return reportId;
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const tenantId = authenticate(request);
  if (tenantId === undefined) return json(response, 401, { error: "unauthorized" });
  if (api === "refuses-all") return json(response, 403, { error: "forbidden" });

  const { pathname } = new URL(request.url ?? "/", "http://lab");
  if (request.method === "POST" && pathname === "/reports") {
    const { projectId, format } = (await readJson(request)) as { projectId?: unknown; format?: unknown };
    if (typeof projectId !== "string" || !isFormat(format)) return json(response, 400, { error: "bad request" });
    const allowed = ownsProject(tenantId, projectId);
    if (api === "checks-first" && !allowed) return json(response, 404, { error: "project not found" });
    const reportId = startReport(tenantId, projectId, format);
    if (api === "checks-last" && !allowed) return json(response, 404, { error: "project not found" });
    return json(response, 202, { reportId });
  }
  if (request.method === "GET" && pathname === "/reports") {
    return json(response, 200, db.prepare("select id, status from reports where tenant_id = ?").all(tenantId));
  }
  const summary = /^(?:\/projects\/([\w-]+))?\/summary$/.exec(pathname);
  if (request.method === "GET" && summary) {
    const [, projectId] = summary;
    const key = cache === "per-tenant" ? `${tenantId} ${pathname}` : pathname;
    if (!cachedAnswers.has(key)) {
      if (projectId && !ownsProject(tenantId, projectId)) return json(response, 404, { error: "project not found" });
      cachedAnswers.set(key, summarize(tenantId, projectId));
    }
    return json(response, 200, cachedAnswers.get(key));
  }
  const [, id = "", file] = /^\/reports\/([\w-]+)(\/file)?$/.exec(pathname) ?? [];
  const report = request.method === "GET" ? findReport(tenantId, id) : undefined;
  if (!report || (file && !report.object_key)) return json(response, 404, { error: "not found" });
  if (!file) {
    const { status, started_at: startedAt, finished_at: finishedAt } = report;
    return json(response, 200, { id, status, startedAt, finishedAt });
  }
  const key = String(report.object_key);
  response.writeHead(200, { "content-type": MEDIA_TYPES[key.split(".").at(-1) as Format] }).end(await storage.get(key));
}

/** One project, or the tenant's whole account. */
function summarize(tenantId: string, projectId: string | undefined): unknown {
  return db
    .prepare(
      `select count(*) as invoices, sum(cents) as cents, max(note) as latest from invoices
       where tenant_id = ? and project_id = coalesce(?, project_id)`,
    )
    .get(tenantId, projectId ?? null);
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of request.setEncoding("utf8")) {
    text += chunk;
    if (text.length > 10_000) throw new Error("Request body is too large");
  }
  return JSON.parse(text);
}

const server = createServer((request, response) => {
  handle(request, response).catch((error: unknown) => {
    console.error("api:", error instanceof Error ? error.message : error);
    if (!response.headersSent) json(response, 500, { error: "internal error" });
  });
});
server.listen(0, "127.0.0.1", () => console.log((server.address() as AddressInfo).port));
