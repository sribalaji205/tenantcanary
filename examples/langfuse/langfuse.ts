import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { connect } from "node:net";
import { createCanary, type Outcome, type Output, type Tenant, waitFor } from "tenantcanary";

const APP = "http://127.0.0.1:13000";
const PATIENCE = { timeoutMs: 60_000, intervalMs: 250 };

/** A customer with one user, one organization and one project. The project's trace and prompt hold the canary. */
export interface Customer extends Tenant {
  readonly email: string;
  readonly orgId: string;
  readonly projectId: string;
  readonly traceId: string;
  /** What the user's browser sends. */
  readonly session: Record<string, string>;
  /** What a program with the project's API key sends. */
  readonly apiKey: Record<string, string>;
}

export async function createCustomer(name: string): Promise<Customer> {
  const canary = createCanary();
  const email = `${name}-${randomUUID()}@example.com`;
  const password = `${randomUUID()}-Aa1`;
  await expectOk(send("/api/auth/signup", {}, { name, email, password }));
  const session = await signIn(email, password);

  const { id: orgId } = await create(session, "organizations.create", { name, aiFeaturesEnabled: false });
  const { id: projectId } = await create(session, "projects.create", { name, orgId });
  const { publicKey, secretKey } = await create(session, "projectApiKeys.create", { projectId });
  const apiKey = { authorization: `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}` };

  const traceId = randomBytes(16).toString("hex");
  await expectOk(send("/api/public/otel/v1/traces", apiKey, openTelemetryTrace(traceId, `Private note ${canary}`)));
  await expectOk(send("/api/public/v2/prompts", apiKey, { ...PROMPT, prompt: `You work for ${name}. ${canary}` }));

  const customer = { name, canary, email, orgId, projectId, traceId, session, apiKey };
  await waitFor(async () => (textOf(await readTraces(customer)).includes(canary) ? true : undefined), {
    what: "Storing the trace",
    ...PATIENCE,
  });
  return customer;
}

/** Both customers have a prompt with this name, so only the API key tells the app which one to send. */
const PROMPT = { name: "welcome", type: "text", labels: ["production"] };

export const readPrompt = (customer: Customer): Promise<Answer> =>
  send(`/api/public/v2/prompts/${PROMPT.name}`, customer.apiKey);

/** One trace, or all of them. */
export const readTraces = (customer: Customer, traceId?: string): Promise<Answer> =>
  send(`/api/public/v2/observations?fields=basic,io${traceId ? `&traceId=${traceId}` : ""}`, customer.apiKey);

/** Asks for an export of a project's traces. The app only queues a job, and the worker stores the file. */
export async function startExport(customer: Customer, projectId: string): Promise<{ name: string; answer: Answer }> {
  // The name holds the canary too, so a list that shows another customer's exports would show it.
  const name = `${customer.canary} ${randomUUID()}`;
  const query = { tableName: "events", filter: [], orderBy: null };
  const answer = await call(customer.session, "batchExport.create", { projectId, name, format: "CSV", query });
  return { name, answer };
}

/** Starts an export, waits until the file is there, and downloads it. */
export async function exportTraces(customer: Customer, projectId: string): Promise<Outcome> {
  const { name, answer: started } = await startExport(customer, projectId);
  if (started.status !== 200) return outcomeOf([started]);

  const { id, status } = await waitFor(
    async () => {
      const { exports } = resultOf(await listExports(customer, projectId));
      return (exports as Export[]).find((one) => one.name === name && /COMPLETED|FAILED/.test(one.status));
    },
    { what: "The export", ...PATIENCE },
  );
  if (status === "FAILED") return { status: "refused", detail: "export failed", outputs: [started.output] };
  return outcomeOf([started, ...(await downloadExport(customer, projectId, id))]);
}

interface Export {
  readonly id: string;
  readonly name: string;
  readonly status: string;
}

export const listExports = (customer: Customer, projectId: string): Promise<Answer> => {
  const input = encodeURIComponent(JSON.stringify({ json: { projectId, limit: 100, page: 0 } }));
  return send(`/api/trpc/batchExport.all?input=${input}`, customer.session);
};

export async function finishedExports(customer: Customer): Promise<string[]> {
  const { exports } = resultOf(await listExports(customer, customer.projectId));
  return (exports as Export[]).filter((one) => one.status === "COMPLETED").map((one) => one.id);
}

/** The app answers with a signed link, and the link leads to the file. */
export async function downloadExport(customer: Customer, projectId: string, batchExportId: string): Promise<Answer[]> {
  const link = await call(customer.session, "batchExport.downloadUrl", { projectId, batchExportId });
  return link.status === 200 ? [link, await send(resultOf(link).url)] : [link];
}

/** Lets a customer's user into another customer's organization, the way the app offers it. */
export const invite = (host: Customer, guest: Customer): Promise<Answer> =>
  expectOk(call(host.session, "members.create", { orgId: host.orgId, emails: [guest.email], orgRole: "MEMBER" }));

/** BullMQ keeps its queues in Redis. A repeating job that waits for its next turn is not open work. */
const COUNT_OPEN_JOBS = `
  local open = 0
  for _, key in ipairs(redis.call("KEYS", "bull:*")) do
    local state = key:match(":(%a+)$")
    if state == "wait" or state == "active" or state == "paused" then open = open + redis.call("LLEN", key) end
    if state == "prioritized" then open = open + redis.call("ZCARD", key) end
    if state == "delayed" then
      for _, id in ipairs(redis.call("ZRANGE", key, 0, -1)) do if not id:find("^repeat:") then open = open + 1 end end
    end
  end
  return open`;

export async function queuesAreQuiet(): Promise<void> {
  await waitFor(async () => ((await askRedis("EVAL", COUNT_OPEN_JOBS, "0")) === 0 ? true : undefined), {
    what: "Background work",
    ...PATIENCE,
  });
}

/** Sends one command and reads a number. The checks need nothing else, so they do not need a Redis package. */
async function askRedis(...command: string[]): Promise<number> {
  const socket = connect(16379, "127.0.0.1");
  socket.write(`*${command.length}\r\n${command.map((part) => `$${Buffer.byteLength(part)}\r\n${part}\r\n`).join("")}`);
  const [reply] = await once(socket, "data");
  socket.destroy();
  const number = /^:(\d+)\r\n$/.exec(String(reply))?.[1];
  if (number === undefined) throw new Error(`Redis answered ${reply}`);
  return Number(number);
}

async function signIn(email: string, password: string): Promise<Record<string, string>> {
  const form = await fetch(`${APP}/api/auth/csrf`);
  const { csrfToken } = (await form.json()) as { csrfToken: string };
  const answer = await fetch(`${APP}/api/auth/callback/credentials`, {
    method: "POST",
    headers: { cookie: cookiesOf(form) },
    body: new URLSearchParams({ csrfToken, email, password }),
    redirect: "manual",
  });
  const cookie = cookiesOf(answer);
  if (!cookie.includes("session-token=")) throw new Error(`Signing in failed: HTTP ${answer.status}`);
  return { cookie };
}

const cookiesOf = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

export interface Answer {
  readonly status: number;
  readonly output: Output;
}

/** The last answer decides, because every one before it was needed to get there. */
export function outcomeOf(answers: readonly Answer[]): Outcome {
  const outputs = answers.map((answer) => answer.output);
  const status = answers.at(-1)?.status;
  return status === 200 ? { status: "completed", outputs } : { status: "refused", detail: `HTTP ${status}`, outputs };
}

/** Calls the API that the web app itself uses. */
const call = (session: Customer["session"], procedure: string, input: object): Promise<Answer> =>
  send(`/api/trpc/${procedure}`, session, { json: input });

const create = async (session: Customer["session"], procedure: string, input: object) =>
  resultOf(await expectOk(call(session, procedure, input)));

const textOf = ({ output }: Answer): string => Buffer.from(output.body).toString();

// biome-ignore lint/suspicious/noExplicitAny: the app publishes no types for these answers
const resultOf = (answer: Answer): any => JSON.parse(textOf(answer)).result.data.json;

async function send(address: string, headers: Record<string, string> = {}, body?: object): Promise<Answer> {
  const url = new URL(address, APP);
  const response = await fetch(url, {
    headers: { ...headers, ...(body && { "content-type": "application/json" }) },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
  if (response.status >= 500) throw new Error(`${url.pathname} answered HTTP ${response.status}`);
  const output = { name: url.pathname, body: new Uint8Array(await response.arrayBuffer()) };
  return { status: response.status, output };
}

async function expectOk(pending: Promise<Answer>): Promise<Answer> {
  const answer = await pending;
  if (answer.status >= 300) throw new Error(`${answer.output.name} answered HTTP ${answer.status}: ${textOf(answer)}`);
  return answer;
}

function openTelemetryTrace(traceId: string, input: string): object {
  const now = BigInt(Date.now()) * 1_000_000n;
  const span = {
    traceId,
    spanId: randomBytes(8).toString("hex"),
    name: "chat",
    kind: 1,
    startTimeUnixNano: String(now - 1_000_000_000n),
    endTimeUnixNano: String(now),
    attributes: [{ key: "langfuse.observation.input", value: { stringValue: input } }],
  };
  return { resourceSpans: [{ resource: {}, scopeSpans: [{ scope: { name: "tenantcanary" }, spans: [span] }] }] };
}
