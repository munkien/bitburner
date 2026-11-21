#!/usr/bin/env node
/**
 * Assemble a folder you can upload into Bitburner v3.0.1.
 *
 * Dependency-free on purpose: this runs before `npm install` might have been run,
 * and it must never rewrite the suite. It copies TypeScript as-is because v3 runs
 * .ts natively; bundling would hide which file failed to parse in-game.
 *
 * Usage:
 *   node tools/push.mjs [--out ./game-upload] [--dry-run]
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

/** Recursively list files with a given extension under `dir`. */
function listFiles(dir, extension, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listFiles(full, extension, out);
    } else if (entry.name.endsWith(extension)) {
      out.push(full);
    }
  }
  return out;
}

/** Reject the tree if any runtime import escapes the suite (the game cannot resolve it). */
function checkImports(files) {
  const problems = [];
  // The game resolves EVERY specifier, including `import type`, so type-only
  // imports are checked too. A workspace package name is not resolvable in-game.
  const spec = /^import\s+[^;]*?from\s+["']([^"']+)["']/gm;
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(spec)) {
      const target = match[1];
      if (target === undefined) continue;
      const isRelative = target.startsWith("./") || target.startsWith("../");
      if (!isRelative) {
        problems.push(`${path.relative(root, file)} imports "${target}" (not a relative path)`);
        continue;
      }
      // The in-game loader resolves files, not directories, and needs the explicit
      // extension: "./observe" does not exist, "./observe.ts" does.
      const resolved = path.resolve(path.dirname(file), target);
      if (!target.endsWith(".ts") && !target.endsWith(".json")) {
        problems.push(
          `${path.relative(root, file)} imports "${target}" without an extension (write "${target}.ts")`,
        );
        continue;
      }
      if (existsSync(resolved) && statSync(resolved).isFile()) {
        continue;
      }
      if (existsSync(resolved) && statSync(resolved).isDirectory()) {
        problems.push(
          `${path.relative(root, file)} imports directory "${target}" (write "${target}/index.ts")`,
        );
        continue;
      }
      problems.push(
        `${path.relative(root, file)} imports "${target}" which does not resolve to a file`,
      );
    }
  }
  return problems;
}

if (!existsSync(suiteSrc)) {
  console.error(`push: missing ${path.relative(root, suiteSrc)}`);
  process.exit(1);
}

const files = listFiles(suiteSrc, ".ts")
  .filter((file) => {
    const relative = path.relative(suiteSrc, file);
    return (
      !relative.startsWith(`testing${path.sep}`) && !relative.startsWith(`simulation${path.sep}`)
    );
  })
  .sort();
if (files.length === 0) {
  console.error("push: no .ts files found in the suite");
  process.exit(1);
}

const problems = checkImports(files);
if (problems.length > 0) {
  console.error("push: the suite is not game-portable:");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

if (!existsSync(configFile)) {
  console.error("push: missing config.json at the repo root");
  process.exit(1);
}

const manifest = [];
let totalBytes = 0;
for (const file of files) {
  const relative = path.relative(suiteSrc, file);
  manifest.push(relative);
  totalBytes += statSync(file).size;
}

const configBytes = statSync(configFile).size;

if (!dryRun) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const file of files) {
    const relative = path.relative(suiteSrc, file);
    const destination = path.join(outDir, relative);
    mkdirSync(path.dirname(destination), { recursive: true });
    cpSync(file, destination);
  }
  mkdirSync(path.join(outDir, "data"), { recursive: true });
  cpSync(configFile, path.join(outDir, "data", "config.json"));
  cpSync(path.join(root, "docs", "install.md"), path.join(outDir, "RUN.md"));
}

console.log(
  `push: ${files.length} suite files (${totalBytes} bytes) + config.json (${configBytes} bytes)`,
);
for (const relative of manifest) {
  console.log(`  ${relative}`);
}
console.log(`  data/config.json`);
console.log(
  dryRun
    ? `push: dry run, nothing written (would write to ${path.relative(root, outDir)})`
    : `push: wrote ${path.relative(root, outDir)} - upload its contents to home, then run main.ts`,
);
console.log(
  "push: RAM reminder - the orchestrator imports the whole decision stack; expect ~20-40 GB free on home for 1 thread.",
);
