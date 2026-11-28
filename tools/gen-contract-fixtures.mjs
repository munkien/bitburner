#!/usr/bin/env node
/**
 * Generate the coding-contract fixture from the game's own source (spec § 13, § 14.9).
 *
 * The fixture answers come only from bitburner-src v3.0.1: each type's own
 * `generate`, `getData`, `getAnswer` and — for the three types whose
 * `getAnswer` returns null — probes of the game's own `solver`. Nothing here
 * imports or calls the suite's solvers, so a wrong solver cannot pass its own
 * test (anti-scenario 7). A test pins that this file imports no
 * `contracts/solvers` module.
 *
 * How the game code is loaded: esbuild (already a repo dependency) bundles
 * `src/CodingContract/ContractTypes.ts` straight from the pinned checkout. The
 * only non-contract imports are aliased:
 *   - `@enums`   → `src/CodingContract/Enums.ts` (the only enum the contracts use);
 *   - `@nsdefs`  → empty module (type-only import);
 *   - `utils/helpers/exceptionAlert` → a stub that throws (it pulls in React/UI;
 *     the contracts call it only from `solver` on an impossible null answer).
 * `getRandomIntInclusive` and `randomBigIntExclusive` are bundled verbatim and
 * read the seeded `Math.random`.
 *
 * Usage:
 *   npx tsx tools/gen-contract-fixtures.mjs /tmp/opencode/bitburner-src-3.0.1 \
 *     [--seed 20261128] [--count 50] [--out packages/suite/src/testing/data/contracts-v3.0.1.json]
 * (plain `node` works too.)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { format, resolveConfig } from "prettier";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};
const sourceRoot = args[0] && !args[0].startsWith("--") ? path.resolve(args[0]) : undefined;
const seed = Number(valueOf("--seed", "20261128"));
const count = Number(valueOf("--count", "50"));
const outFile = path.resolve(
  root,
  valueOf("--out", "packages/suite/src/testing/data/contracts-v3.0.1.json"),
);

if (sourceRoot === undefined) {
  console.error(
    "usage: gen-contract-fixtures <path-to-bitburner-src-3.0.1> [--seed N] [--count N] [--out file]",
  );
  process.exit(2);
}
const entry = path.join(sourceRoot, "src", "CodingContract", "ContractTypes.ts");
if (!existsSync(entry)) {
  console.error(`gen-contract-fixtures: ${entry} not found`);
  process.exit(2);
}
const packageJson = JSON.parse(readFileSync(path.join(sourceRoot, "package.json"), "utf8"));

/** mulberry32 — deterministic 32-bit PRNG returning floats in [0, 1). */
function mulberry32(state) {
  let a = state >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const aliasPlugin = {
  name: "bitburner-contract-aliases",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^@enums$/ }, () => ({
      path: path.join(sourceRoot, "src", "CodingContract", "Enums.ts"),
    }));
    pluginBuild.onResolve({ filter: /^@nsdefs$/ }, () => ({ path: "nsdefs", namespace: "stub" }));
    pluginBuild.onResolve({ filter: /exceptionAlert$/ }, () => ({
      path: "exceptionAlert",
      namespace: "stub",
    }));
    pluginBuild.onLoad({ filter: /.*/, namespace: "stub" }, (loadArgs) => ({
      contents:
        loadArgs.path === "exceptionAlert"
          ? "export function exceptionAlert(error) { throw error instanceof Error ? error : new Error(String(error)); }"
          : "export {};",
      loader: "js",
    }));
  },
};

const bundle = await build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  target: "node22",
  tsconfigRaw: {},
  plugins: [aliasPlugin],
  logLevel: "silent",
});
const code = bundle.outputFiles[0].text;
const game = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const definitions = game.CodingContractTypes;

const realRandom = Math.random;
Math.random = mulberry32(seed);

/** JSON-safe copy: the only non-JSON value the contracts produce is Square Root's bigint data. */
const toJson = (value) => (typeof value === "bigint" ? value.toString() : value);

/**
 * Reference answers for the three types whose `getAnswer` returns null, taken
 * from the game itself (never from our solvers):
 *  - Square Root: the game's `solver` accepts exactly `state[0]` (SquareRoot.ts `solver`).
 *  - Shortest Path in a Grid: the game's `solver` accepts "" iff no path exists,
 *    and otherwise rejects any answer longer than the BFS distance while only
 *    checking net displacement. Probing it with "D…DR…R" padded by "UD" pairs
 *    finds the largest accepted length, which is the game's shortest distance.
 *  - Proper 2-Coloring: the game's `solver` returns `answer.length === 0` for a
 *    non-bipartite graph, and `edges.every(a≠b)` otherwise. Probing with `[]`
 *    and an all-zero colouring yields whether a proper colouring exists.
 */
function referenceFor(name, definition, state, data) {
  if (name === "Square Root") {
    return { answer: state[0] };
  }
  if (name === "Shortest Path in a Grid") {
    if (definition.solver(state, "")) {
      return { answer: "", reference: { shortestLength: null } };
    }
    const height = data.length;
    const width = data[0].length;
    const base = "D".repeat(height - 1) + "R".repeat(width - 1);
    let best = null;
    for (let pairs = 0; pairs <= height * width; pairs++) {
      if (definition.solver(state, base + "UD".repeat(pairs))) best = base.length + 2 * pairs;
    }
    if (best === null) throw new Error(`shortest path probe failed for ${JSON.stringify(data)}`);
    return { answer: null, reference: { shortestLength: best } };
  }
  if (name === "Proper 2-Coloring of a Graph") {
    const zeros = new Array(data[0]).fill(0);
    const colorable = !definition.solver(state, []) || definition.solver(state, zeros);
    return { answer: colorable ? null : [], reference: { colorable } };
  }
  throw new Error(`${name}: getAnswer returned null and no game-side reference is defined`);
}

const types = {};
for (const name of Object.keys(definitions)) {
  const definition = definitions[name];
  const instances = [];
  for (let i = 0; i < count; i++) {
    const state = definition.generate();
    const data = definition.getData ? definition.getData(state) : state;
    const answer = definition.getAnswer(data);
    const instance =
      answer === null
        ? { data: toJson(data), ...referenceFor(name, definition, state, data) }
        : { data: toJson(data), answer: toJson(answer) };
    instances.push(instance);
  }
  types[name] = { numTries: definition.numTries ?? 10, instances };
}

Math.random = realRandom;

const fixture = {
  header: {
    source: "bitburner-src v3.0.1",
    sourceVersion: packageJson.version,
    sourcePath: sourceRoot,
    generator: "tools/gen-contract-fixtures.mjs",
    generatedAt: new Date().toISOString(),
    seed,
    prng: "mulberry32",
    instancesPerType: count,
    notes:
      "Answers from the game's getAnswer; Square Root, Shortest Path and 2-Coloring references from probes of the game's solver (see generator). Square Root data/answer are decimal BigInt strings.",
  },
  types,
};

// Format with the repo's Prettier config so `npm run format:check` stays green.
const prettierOptions = (await resolveConfig(outFile)) ?? {};
writeFileSync(
  outFile,
  await format(JSON.stringify(fixture), { ...prettierOptions, filepath: outFile }),
);
console.log(
  `gen-contract-fixtures: wrote ${Object.keys(types).length} types × ${count} instances to ${path.relative(root, outFile)} (seed ${seed})`,
);
