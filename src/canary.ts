import { randomBytes } from "node:crypto";

// 32 symbols, so each random byte maps to a symbol without bias. No 0/O or 1/I.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const RANDOM_SYMBOLS = 24;

/**
 * A unique marker to plant in one tenant's private test data.
 *
 * Letters and digits only, so CSV, JSON, HTML and URL encoding leave it as it is.
 */
export function createCanary(): string {
  let canary = "TPCANARY";
  for (const byte of randomBytes(RANDOM_SYMBOLS)) canary += ALPHABET.charAt(byte % ALPHABET.length);
  return canary;
}

/** Throws when two canaries cannot tell two tenants apart. */
export function assertCanaries(first: string, second: string): void {
  for (const canary of [first, second]) {
    if (!/^[A-Za-z0-9]{16,128}$/.test(canary)) {
      throw new TypeError("A canary must be 16 to 128 letters or digits. Use createCanary().");
    }
  }
  const [a, b] = [first.toUpperCase(), second.toUpperCase()];
  if (a.includes(b) || b.includes(a)) {
    throw new TypeError("The two tenants need different canaries. Use createCanary() for each.");
  }
}
