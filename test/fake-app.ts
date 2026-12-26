import { createCanary, type IsolationCheck, type Output, type Tenant } from "../src/index.ts";

export const acme: Tenant = { name: "acme", canary: createCanary() };
export const globex: Tenant = { name: "globex", canary: createCanary() };

export interface Behaviour {
  /** When the app checks that the actor owns the resource. */
  readonly authorize: "first" | "last" | "never" | "deny-all";
  /** Whose rows end up in the export. */
  readonly rows: "scoped" | "by-owner" | "everyone" | "none";
  /** How the export is stored. Plain text unless a test says otherwise. */
  readonly encode?: (text: string) => Uint8Array | string;
}

export const SECURE: Behaviour = { authorize: "first", rows: "scoped" };

/** An in-memory app with an export feature, and the check a user would write for it. */
export function fakeApp(behaviour: Behaviour, overrides: Partial<IsolationCheck<Tenant>> = {}): IsolationCheck<Tenant> {
  const files = new Map<Tenant, Output[]>([
    [acme, []],
    [globex, []],
  ]);
  const encode = behaviour.encode ?? ((text: string) => new TextEncoder().encode(text));

  const rows = (actor: Tenant, owner: Tenant): Tenant[] => {
    if (behaviour.rows === "none") return [];
    if (behaviour.rows === "everyone") return [acme, globex];
    return behaviour.rows === "by-owner" || actor === owner ? [owner] : [];
  };
  const exportFile = (actor: Tenant, owner: Tenant): Output => {
    const text = ["note", ...rows(actor, owner).map((tenant) => `"${tenant.canary}"`)].join("\n");
    const output = { name: `${actor.name}-${files.get(actor)?.length}.csv`, body: encode(text) };
    files.get(actor)?.push(output);
    return output;
  };

  return {
    name: "report export",
    attacker: acme,
    victim: globex,
    run: async (actor, owner) => {
      const refused = {
        status: "refused",
        detail: "HTTP 404",
        outputs: [{ name: "response", body: "not found" }],
      } as const;
      const allowed = behaviour.authorize !== "deny-all" && actor === owner;
      if (!allowed && (behaviour.authorize === "first" || behaviour.authorize === "deny-all")) return refused;
      const output = exportFile(actor, owner);
      return !allowed && behaviour.authorize === "last" ? refused : { status: "completed", outputs: [output] };
    },
    settle: async () => {},
    inspect: { exports: async (actor) => files.get(actor) ?? [] },
    ...overrides,
  };
}
