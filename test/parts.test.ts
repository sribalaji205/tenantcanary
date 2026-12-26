import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { deflateSync, gzipSync } from "node:zlib";
import { createCanary, waitFor } from "../src/index.ts";
import { scan } from "../src/scan.ts";

const canary = createCanary();
const utf16le = (text: string): Buffer => Buffer.from(`\ufeff${text}`, "utf16le");

describe("createCanary", () => {
  test("is unique and unchanged by common encodings", () => {
    assert.equal(new Set(Array.from({ length: 10_000 }, createCanary)).size, 10_000);
    assert.match(canary, /^TPCANARY[A-Z2-9]{24}$/);
    assert.equal(encodeURIComponent(canary), canary);
    assert.equal(JSON.stringify(canary), `"${canary}"`);
  });
});

describe("scan finds a canary in", () => {
  const bodies: [string, Uint8Array | string][] = [
    ["a string", `a,${canary},b`],
    ["UTF-8", Buffer.from(`é,${canary}`)],
    ["UTF-8 with a byte order mark", Buffer.from(`\ufeffnote\r\n${canary}`)],
    ["UTF-16 LE, as Excel writes CSV", utf16le(`note\t${canary}`)],
    ["UTF-16 BE", utf16le(`note\t${canary}`).swap16()],
    ["lower case", canary.toLowerCase()],
    ["a slice of a larger buffer", Buffer.from(`xx${canary}yy`).subarray(2, 2 + canary.length)],
  ];
  for (const [name, body] of bodies) {
    test(name, () => {
      const found = scan({ name, body });
      assert.deepEqual([found.readable, found.contains(canary), found.contains(createCanary())], [true, true, false]);
    });
  }
});

describe("scan does not claim to have read", () => {
  const bodies: [string, Uint8Array][] = [
    ["gzip", gzipSync(canary)],
    ["a zip or xlsx", Buffer.concat([Buffer.from("PK\x03\x04"), deflateSync(canary)])],
    ["a PDF, even one that is plain ASCII", Buffer.from("%PDF-1.7\nstream\nGasbW0b\nendstream")],
    ["a PNG", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])],
    ["UTF-16 without a byte order mark", utf16le(canary).subarray(2)],
  ];
  for (const [name, body] of bodies) test(name, () => assert.equal(scan({ name, body }).readable, false));

  test("but an empty file is readable and holds nothing", () => {
    const found = scan({ name: "empty.csv", body: new Uint8Array() });
    assert.deepEqual([found.readable, found.contains(canary)], [true, false]);
  });
});

describe("waitFor", () => {
  test("returns the first defined value, including false and 0", async () => {
    let calls = 0;
    assert.equal(
      await waitFor(async () => (++calls < 3 ? undefined : 0), { what: "job", timeoutMs: 1_000, intervalMs: 1 }),
      0,
    );
    assert.equal(await waitFor(async () => false, { what: "job", timeoutMs: 0 }), false);
  });

  test("throws when the time is up, and passes on errors from the probe", async () => {
    await assert.rejects(
      waitFor(async () => undefined, { what: "job 7", timeoutMs: 5, intervalMs: 1 }),
      /job 7 did not finish/,
    );
    await assert.rejects(
      waitFor(() => Promise.reject(new Error("gone")), { what: "job", timeoutMs: 1_000 }),
      /gone/,
    );
  });
});
