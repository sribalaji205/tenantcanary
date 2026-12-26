import { DatabaseSync } from "node:sqlite";
import type { Format } from "./formats.ts";

const SCHEMA = `
  pragma journal_mode = wal;
  create table if not exists tenants  (id text primary key, name text not null, api_key text not null unique);
  create table if not exists projects (id text primary key, tenant_id text not null references tenants);
  create table if not exists invoices (
    id integer primary key, tenant_id text not null references tenants, project_id text not null references projects,
    note text not null, cents integer not null
  );
  create table if not exists reports (
    id text primary key, tenant_id text not null references tenants, project_id text not null references projects,
    status text not null default 'pending', object_key text, started_at integer, finished_at integer
  );
  create table if not exists jobs (
    id integer primary key, payload text not null, state text not null default 'waiting', error text
  );
`;

export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path, { timeout: 5_000 });
  db.exec(SCHEMA);
  return db;
}

/** What the API puts on the queue. A worker that trusts it, instead of checking it again, is one of the defects. */
export interface ReportJob {
  readonly reportId: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly format: Format;
}

export function enqueue(db: DatabaseSync, job: ReportJob): void {
  db.prepare("insert into jobs (payload) values (?)").run(JSON.stringify(job));
}

/** Takes the oldest waiting job. One statement, so two workers can never take the same one. */
export function takeJob(db: DatabaseSync): { id: number; job: ReportJob } | undefined {
  const row = db
    .prepare(
      `update jobs set state = 'running'
       where id = (select id from jobs where state = 'waiting' order by id limit 1) returning id, payload`,
    )
    .get() as { id: number; payload: string } | undefined;
  return row && { id: row.id, job: JSON.parse(row.payload) as ReportJob };
}

export function finishJob(db: DatabaseSync, id: number, error?: string): void {
  db.prepare("update jobs set state = ?, error = ? where id = ?").run(error ? "failed" : "done", error ?? null, id);
}

export function countOpenJobs(db: DatabaseSync): number {
  const row = db.prepare("select count(*) as open from jobs where state in ('waiting', 'running')").get();
  return Number(row?.open);
}
