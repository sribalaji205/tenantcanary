#!/usr/bin/env node
// Release guard. Fails when an installed package is not MIT, when the published package gains a dependency, or when
// anything except the built library would be published. The lab is deliberately vulnerable and must never ship.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Approved exceptions, for development only. A new one needs a reason and the maintainer's approval.
const DEV_ONLY = new Map([
  ["typescript", "Apache-2.0. Checks the types and builds the type files. No MIT alternative exists."],
  ["@typescript", "Apache-2.0. The same compiler, one package per operating system."],
]);
const PUBLISHED = /^(dist\/[\w-]+\.(js|d\.ts)|package\.json|README\.md|LICENSE)$/;

const root = new URL("..", import.meta.url);
const read = (file) => JSON.parse(readFileSync(new URL(file, root), "utf8"));
const problems = [];

const manifest = read("package.json");
for (const field of ["dependencies", "peerDependencies", "optionalDependencies", "bundleDependencies"]) {
  if (Object.keys(manifest[field] ?? {}).length > 0) problems.push(`package.json must not have ${field}`);
}

/** True when the package may be used under MIT, which includes "MIT OR something else". */
const allowsMit = (license) =>
  String(license ?? "")
    .replace(/^\((.*)\)$/, "$1")
    .split(" OR ")
    .some((option) => option.trim() === "MIT");

const installed = Object.entries(read("package-lock.json").packages).filter(([path]) => path !== "");
for (const [path, { version, license, dev, devOptional }] of installed) {
  if (allowsMit(license)) continue;
  const name = path.split("node_modules/").at(-1);
  if (!DEV_ONLY.has(name.split("/")[0])) problems.push(`${name}@${version} is ${license ?? "unlicensed"}, not MIT`);
  else if (!dev && !devOptional) problems.push(`${name} is approved for development only`);
}

const packed = JSON.parse(
  execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: root, encoding: "utf8" }),
);
const files = [packed].flat()[0]?.files?.map((file) => file.path) ?? [];
for (const required of ["dist/index.js", "dist/index.d.ts", "LICENSE", "README.md"]) {
  if (!files.includes(required)) problems.push(`${required} would be missing from the published package`);
}
for (const file of files) if (!PUBLISHED.test(file)) problems.push(`${file} would be published`);

if (problems.length > 0) {
  console.error(`Package check failed:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`Package check passed: ${installed.length} development packages, ${files.length} files to publish.`);
