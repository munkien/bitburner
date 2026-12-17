#!/usr/bin/env node
/**
 * Assemble a folder you can upload into Bitburner v3.0.1.
 *
 * Why bundling: the in-game loader resolves imports by name on the game's own
 * filesystem, needs explicit extensions, and cannot resolve directories or
 * package names. Three separate "module not found" rounds proved that. Bundling
 * removes runtime imports entirely: each entrypoint becomes one file to load.
 *
 * Usage:
 *   node tools/push.mjs [--out ./game-upload] [--dry-run]
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const suiteSrc = path.join(root, "packages", "suite", "src");
const configFile = path.join(root, "config.json");

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};
const outDir = path.resolve(root, valueOf("--out", "game-upload"));
const dryRun = args.includes("--dry-run");

/** Entrypoints the game runs directly: the router, supervisor, fresh worker, orchestrator, HWGW workers and module workers. */
const ENTRYPOINTS = [
  { source: "main.ts", gamePath: "main.ts" },
  { source: "bootstrap/supervisor.ts", gamePath: "bootstrap/supervisor.ts" },
  { source: "fresh/worker.ts", gamePath: "fresh/worker.ts" },
  { source: "orchestrator/worker.ts", gamePath: "orchestrator/worker.ts" },
  { source: "supervisor.ts", gamePath: "supervisor.ts" },
  { source: "economy/workers/hack.ts", gamePath: "economy/workers/hack.ts" },
  { source: "economy/workers/grow.ts", gamePath: "economy/workers/grow.ts" },
  { source: "economy/workers/weaken.ts", gamePath: "economy/workers/weaken.ts" },
  { source: "stocks/worker.ts", gamePath: "stocks/worker.ts" },
  { source: "hacknet/worker.ts", gamePath: "hacknet/worker.ts" },
  { source: "contracts/worker.ts", gamePath: "contracts/worker.ts" },
  { source: "backdoor/worker.ts", gamePath: "backdoor/worker.ts" },
  { source: "sleeves/worker.ts", gamePath: "sleeves/worker.ts" },
  { source: "gang/worker.ts", gamePath: "gang/worker.ts" },
  { source: "corporation/worker.ts", gamePath: "corporation/worker.ts" },
  { source: "bladeburner/worker.ts", gamePath: "bladeburner/worker.ts" },
];

if (!existsSync(configFile)) {
  console.error("push: missing config.json at the repo root");
  process.exit(1);
}

const outputs = [];
for (const entry of ENTRYPOINTS) {
  const sourcePath = path.join(suiteSrc, entry.source);
  if (!existsSync(sourcePath)) {
    console.error(`push: missing entrypoint ${path.relative(root, sourcePath)}`);
    process.exit(1);
  }
  const result = await build({
    entryPoints: [sourcePath],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    legalComments: "none",
    logLevel: "silent",
  });
  const text = result.outputFiles[0]?.text ?? "";
  if (/^\s*import\s/m.test(text)) {
    console.error(`push: ${entry.gamePath} still contains module syntax after bundling`);
    process.exit(1);
  }
  outputs.push({ gamePath: entry.gamePath, text, bytes: Buffer.byteLength(text) });
}

const configText = readFileSync(configFile, "utf8");
const totalBytes =
  outputs.reduce((sum, file) => sum + file.bytes, 0) + Buffer.byteLength(configText);

if (!dryRun) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const { writeFileSync } = await import("node:fs");
  for (const file of outputs) {
    const destination = path.join(outDir, file.gamePath);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, file.text);
  }
  mkdirSync(path.join(outDir, "data"), { recursive: true });
  writeFileSync(path.join(outDir, "data", "config.json"), configText);
  cpSync(path.join(root, "docs", "install.md"), path.join(outDir, "RUN.md"));
}

for (const file of outputs) {
  console.log(`  ${file.gamePath} (${file.bytes} bytes)`);
}
console.log(`  data/config.json (${Buffer.byteLength(configText)} bytes)`);
console.log(
  dryRun
    ? `push: dry run - ${outputs.length} bundles, ${totalBytes} bytes (would write ${path.relative(root, outDir)})`
    : `push: wrote ${path.relative(root, outDir)} - ${outputs.length} bundles, ${totalBytes} bytes`,
);
console.log(
  "push: RAM reminder - main.ts is a small bootstrap; orchestrator/worker.ts bundles the decision stack and module launchers (needs home RAM for one thread); stocks/worker.ts, hacknet/worker.ts and backdoor/worker.ts hold their own namespace APIs (backdoor needs about 72 GB for one thread).",
);
