import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createCanary } from "../src/index.ts";
import { type Scan, scan } from "../src/scan.ts";

/** The canary in every file in test/files. */
export const CANARY = "TPCANARYABCDEFGHJKLMNPQRSTUVWX23";
export const [FIRST, SECOND] = [CANARY.slice(0, 11), CANARY.slice(11)];

export const FILES = readdirSync(new URL("files/", import.meta.url)).filter((name) => name !== "README.md");
export const sample = (name: string): Buffer => readFileSync(new URL(`files/${name}`, import.meta.url));

export const look = (body: Buffer | string): Scan => scan({ name: "file", body }, [CANARY, createCanary()]);

export function assertFound(body: Buffer): void {
  assert.ok(!body.includes(CANARY), "the canary is there byte for byte, so this proves nothing about the reader");
  const { found, unread } = look(body);
  assert.deepEqual([[...found], unread], [[CANARY], []]);
}

export function assertUnread(body: Buffer, reason: RegExp): void {
  assert.match(look(body).unread.join("; "), reason);
}

export function assertClean(body: Buffer): void {
  const { found, unread } = look(body);
  assert.deepEqual([[...found], unread], [[], []]);
}
