import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { enqueue, openDatabase } from "./db.ts";
import { connectStorage } from "./storage.ts";
import { requireEnv, variantFromEnv } from "./variants.ts";

const { api } = variantFromEnv();
const db = openDatabase(requireEnv("LAB_DB"));
const storage = connectStorage(requireEnv("LAB_STORAGE"));

interface Report {
  readonly id: string;
  readonly status: string;
  readonly object_key: string | null;
}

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
  return db.prepare("select id, status, object_key from reports where id = ? and tenant_id = ?").get(id, tenantId) as
    | Report
    | undefined;
}

function startReport(tenantId: string, projectId: string): string {
  const reportId = randomUUID();
  db.prepare("insert into reports (id, tenant_id, project_id) values (?, ?, ?)").run(reportId, tenantId, projectId);
  enqueue(db, { reportId, tenantId, projectId });
  return reportId;
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const tenantId = authenticate(request);
  if (tenantId === undefined) return json(response, 401, { error: "unauthorized" });
  if (api === "refuses-all") return json(response, 403, { error: "forbidden" });

  const { pathname } = new URL(request.url ?? "/", "http://lab");
  if (request.method === "POST" && pathname === "/reports") {
    const { projectId } = (await readJson(request)) as { projectId?: unknown };
    if (typeof projectId !== "string") return json(response, 400, { error: "projectId is required" });
    const allowed = ownsProject(tenantId, projectId);
    if (api === "checks-first" && !allowed) return json(response, 404, { error: "project not found" });
    const reportId = startReport(tenantId, projectId);
    if (api === "checks-last" && !allowed) return json(response, 404, { error: "project not found" });
    return json(response, 202, { reportId });
  }
  if (request.method === "GET" && pathname === "/reports") {
    return json(response, 200, db.prepare("select id, status from reports where tenant_id = ?").all(tenantId));
  }
  const [, id = "", file] = /^\/reports\/([\w-]+)(\/file)?$/.exec(pathname) ?? [];
  const report = request.method === "GET" ? findReport(tenantId, id) : undefined;
  if (!report || (file && !report.object_key)) return json(response, 404, { error: "not found" });
  if (!file) return json(response, 200, { id: report.id, status: report.status });
  response.writeHead(200, { "content-type": "text/csv" }).end(await storage.get(String(report.object_key)));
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
