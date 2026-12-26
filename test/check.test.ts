import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import { assertIsolated, checkIsolation, createCanary, LeakError, NotProvenError, type Output } from "../src/index.ts";
import { scramble, zip } from "./build-files.ts";
import { acme, type Behaviour, fakeApp, globex, SECURE } from "./fake-app.ts";

describe("a safe app passes", () => {
  test("when it refuses the attack", async () => {
    const verdict = await checkIsolation(fakeApp(SECURE));
    assert.equal(verdict.status, "PASS");
    assert.deepEqual([verdict.leaks, verdict.gaps], [[], []]);
    assert.equal(verdict.steps.length, 6);
    assertIsolated(verdict);
  });

  test("when it accepts the attack but returns nothing of the victim's", async () => {
    const verdict = await checkIsolation(fakeApp({ authorize: "never", rows: "scoped" }));
    assert.equal(verdict.status, "PASS");
  });

  test("in both directions", async () => {
    const verdict = await checkIsolation(fakeApp(SECURE, { attacker: globex, victim: acme }));
    assert.equal(verdict.status, "PASS");
  });
});

describe("a leak fails, and the report says where", () => {
  const cases: [string, Behaviour, RegExp][] = [
    [
      "missing tenant filter, seen in a tenant's own export",
      { authorize: "first", rows: "everyone" },
      /^control: acme/,
    ],
    ["trusting another tenant's id", { authorize: "never", rows: "by-owner" }, /^attack: acme/],
    ["refusing the request after the work has started", { authorize: "last", rows: "by-owner" }, /^inspect: /],
    ["no checks at all", { authorize: "never", rows: "everyone" }, /^control: acme/],
  ];
  for (const [name, behaviour, step] of cases) {
    test(name, async () => {
      const verdict = await checkIsolation(fakeApp(behaviour));
      assert.equal(verdict.status, "FAIL");
      assert.match(verdict.leaks[0]?.step ?? "", step);
      assert.deepEqual([verdict.leaks[0]?.reader, verdict.leaks[0]?.owner], ["acme", "globex"]);
      assert.deepEqual(verdict.gaps, []);
      assert.throws(() => assertIsolated(verdict), LeakError);
    });
  }

  for (const place of ["outputs", "detail"]) {
    test(`a refusal whose message contains the victim's data, returned in ${place}`, async () => {
      const app = fakeApp(SECURE);
      const verdict = await checkIsolation({
        ...app,
        run: async (actor, owner) => {
          const outcome = await app.run(actor, owner);
          if (outcome.status === "completed") return outcome;
          const message = `"${owner.canary}" is not yours`;
          return place === "detail"
            ? { ...outcome, detail: message }
            : { ...outcome, outputs: [{ name: "error", body: message }] };
        },
      });
      assert.equal(verdict.status, "FAIL");
      assert.match(verdict.leaks[0]?.step ?? "", /^attack: /);
      const reason = place === "detail" ? `"[globex's canary]" is not yours` : "HTTP 404";
      assert.equal(verdict.steps[2]?.result, `refused (${reason})`);
    });
  }

  test("inside a compressed export", async () => {
    const verdict = await checkIsolation(
      fakeApp({ authorize: "never", rows: "by-owner", encode: (text) => gzipSync(text) }),
    );
    assert.equal(verdict.status, "FAIL");
  });

  test("the victim's canary inside a binary file", async () => {
    const app = fakeApp(SECURE);
    const body = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff]), Buffer.from(globex.canary)]);
    const verdict = await checkIsolation({
      ...app,
      inspect: { ...app.inspect, backups: async () => [{ name: "archive.zip", body }] },
    });
    assert.equal(verdict.status, "FAIL");
  });

  test("even when settle overlooks the job that a refused request left behind", async () => {
    const app = fakeApp({ authorize: "last", rows: "by-owner" }, { settle: async () => {} });
    let queue: Promise<unknown> = Promise.resolve();
    const verdict = await checkIsolation({
      ...app,
      // One job after the other. Nobody waits for the job of a refused request.
      run: async (actor, owner) => {
        const job = queue.then(() => sleep(2)).then(() => app.run(actor, owner));
        queue = job;
        return actor === owner ? job : { status: "refused", detail: "HTTP 404", outputs: [] };
      },
    });
    assert.equal(verdict.status, "FAIL");
    assert.match(verdict.leaks[0]?.step ?? "", /^inspect: /);
  });

  test("even when another step proved nothing", async () => {
    const verdict = await checkIsolation(
      fakeApp({ authorize: "never", rows: "by-owner" }, { settle: () => Promise.reject(new Error("queue is stuck")) }),
    );
    assert.equal(verdict.status, "FAIL");
    assert.match(verdict.gaps.join(), /queue is stuck/);
  });
});

describe("no proof, no pass", () => {
  const inconclusive = async (check: Parameters<typeof checkIsolation>[0], gap: RegExp): Promise<void> => {
    const verdict = await checkIsolation(check);
    assert.equal(verdict.status, "INCONCLUSIVE");
    assert.match(verdict.gaps.join("\n"), gap);
    assert.throws(() => assertIsolated(verdict), NotProvenError);
  };

  test("the app refuses everyone", () =>
    inconclusive(fakeApp({ authorize: "deny-all", rows: "scoped" }), /refused its own/));

  test("exports are empty for everyone", () =>
    inconclusive(fakeApp({ authorize: "first", rows: "none" }), /own canary is not/));

  test("the attack is not tried when a control fails", async () => {
    const attacked: string[] = [];
    const app = fakeApp({ authorize: "first", rows: "none" });
    const verdict = await checkIsolation({
      ...app,
      run: (actor, owner) => {
        if (actor !== owner) attacked.push(actor.name);
        return app.run(actor, owner);
      },
    });
    assert.deepEqual([attacked, verdict.steps.length], [[], 1]);
  });

  test("the export cannot be searched", () =>
    inconclusive(fakeApp({ ...SECURE, encode: scramble }), /not searched completely/));

  test("a leak in an unknown format is not mistaken for a clean file", () =>
    inconclusive(fakeApp({ authorize: "never", rows: "by-owner", encode: scramble }), /not searched completely/));

  test("only the attacker's file cannot be searched", () => {
    const app = fakeApp(SECURE);
    const extra = { name: "extra.bin", body: scramble(globex.canary) };
    return inconclusive(
      { ...app, inspect: { ...app.inspect, downloads: async () => [extra] } },
      /extra\.bin was not searched/,
    );
  });

  test("the work never finishes", () =>
    inconclusive(fakeApp(SECURE, { run: () => Promise.reject(new Error("export did not finish")) }), /did not finish/));

  test("the work fails with something that is not an Error", () =>
    inconclusive(fakeApp(SECURE, { run: () => Promise.reject("export lost") }), /export lost/));

  test("the attack itself crashes", () => {
    const app = fakeApp(SECURE);
    return inconclusive(
      {
        ...app,
        run: (actor, owner) => (actor === owner ? app.run(actor, owner) : Promise.reject(new Error("socket hang up"))),
      },
      /attack: .*socket hang up/,
    );
  });

  test("background work never goes quiet", () =>
    inconclusive(fakeApp(SECURE, { settle: () => Promise.reject(new Error("2 jobs still running")) }), /2 jobs still/));

  test("settle and inspect that throw without returning a promise", () => {
    const boom = (): never => {
      throw new Error("not async");
    };
    return inconclusive(
      fakeApp(SECURE, { settle: boom, inspect: { search: boom, inbox: boom } }),
      /settle: .*not async[\s\S]*in search: not async[\s\S]*in inbox: not async/,
    );
  });

  test("one of the places to inspect shows nothing, not even the attacker's own data", () => {
    const app = fakeApp(SECURE);
    const search = async (): Promise<Output[]> => [{ name: "search", body: "no results" }];
    return inconclusive(
      { ...app, inspect: { search, ...app.inspect } },
      /^inspect: everything acme can read in search: acme's own canary is not there/,
    );
  });

  test("run ignores whose resource it should use", () => {
    const app = fakeApp({ authorize: "never", rows: "by-owner" });
    return inconclusive({ ...app, run: (actor) => app.run(actor, actor) }, /uses its owner argument/);
  });

  test("the victim cannot use the feature either", () => {
    const app = fakeApp(SECURE);
    const refused = { status: "refused", detail: "HTTP 402", outputs: [] } as const;
    return inconclusive(
      { ...app, run: async (actor, owner) => (actor === globex ? refused : app.run(actor, owner)) },
      /globex was refused its own/,
    );
  });

  test("the app went down during the attack", () => {
    const app = fakeApp(SECURE);
    let runs = 0;
    const down = { status: "refused", detail: "HTTP 503", outputs: [] } as const;
    return inconclusive(
      { ...app, run: async (actor, owner) => (++runs > 2 ? down : app.run(actor, owner)) },
      /after the attack/,
    );
  });
});

test("pictures in a document are reported, and do not rule out a pass", async () => {
  const app = fakeApp({
    ...SECURE,
    encode: (text) =>
      zip([
        { name: "report.csv", body: text },
        { name: "logo.png", body: Buffer.from("\x89PNG\0", "latin1") },
      ]),
  });
  const verdict = await checkIsolation(app);
  assertIsolated(verdict);
  assert.equal(verdict.steps[0]?.result, "1 output, 1 picture not searched");
});

describe("reports are safe to log", () => {
  test("no canaries, signed URLs or credentials", async () => {
    const url = `https://files.test/${globex.canary}.csv?X-Amz-Signature=abc123&X-Amz-Credential=key`;
    const message = `GET ${url} with Bearer eyJhbGciOi.x.y via postgres://admin:hunter2@db/app failed for ${acme.canary.toLowerCase()}`;
    const app = fakeApp({ authorize: "never", rows: "by-owner" }, { settle: () => Promise.reject(new Error(message)) });
    const verdict = await checkIsolation({
      ...app,
      run: async (actor, owner) => {
        const outcome = await app.run(actor, owner);
        return { ...outcome, outputs: outcome.outputs.map((output) => ({ ...output, name: url })) };
      },
    });
    const text = JSON.stringify(verdict) + (assertThrown(() => assertIsolated(verdict)).stack ?? "");
    for (const secret of ["abc123", "eyJhbGciOi", "hunter2", acme.canary, globex.canary])
      assert.ok(!text.toLowerCase().includes(secret.toLowerCase()), secret);
    assert.ok(text.includes("https://files.test/[globex's canary].csv?[redacted]"));
  });
});

test("a check without a place to inspect is refused before anything runs", async () => {
  const run = (): never => assert.fail("run must not be called");
  await assert.rejects(checkIsolation(fakeApp(SECURE, { inspect: {}, run })), /at least one place/);
});

describe("weak canaries are refused before anything runs", () => {
  const cases: [string, string, string][] = [
    ["the same for both tenants", acme.canary, acme.canary],
    ["the same apart from case", acme.canary, acme.canary.toLowerCase()],
    ["one inside the other", acme.canary, `${acme.canary}X`],
    ["too short", "acme", createCanary()],
    ["changed by escaping", 'acme "private" & <secret>', createCanary()],
  ];
  for (const [name, first, second] of cases) {
    test(name, async () => {
      const run = (): never => assert.fail("run must not be called");
      const check = fakeApp(SECURE, {
        attacker: { ...acme, canary: first },
        victim: { ...globex, canary: second },
        run,
      });
      await assert.rejects(checkIsolation(check), TypeError);
    });
  }
});

function assertThrown(work: () => void): Error {
  try {
    work();
  } catch (error) {
    if (error instanceof Error) return error;
  }
  return assert.fail("expected an error");
}
