/**
 * Issue #5 / A1: `main.ts` is a slim bootstrap. It must not carry the static
 * RAM of singularity, stocks or hacknet into the entrypoint; the orchestrator
 * worker carries the decision stack instead.
 *
 * Static RAM is derived from the bundled JavaScript's identifier references
 * using the pinned v3.0.1 `RamCostGenerator` costs in
 * `tests/fixtures/ram-costs.json` (BN1, no Source-File 4, so SF4-gated
 * singularity functions carry their multiplier).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const suiteSrc = path.join(root, "packages/suite/src");
const RAM_COSTS = JSON.parse(
  readFileSync(new URL("../fixtures/ram-costs.json", import.meta.url), "utf8"),
) as Record<string, number>;

async function bundle(entry: string): Promise<{ text: string; inputs: string[] }> {
  const result = await build({
    entryPoints: [path.join(suiteSrc, entry)],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    legalComments: "none",
    logLevel: "silent",
    metafile: true,
  });
  return {
    text: result.outputFiles[0]?.text ?? "",
    inputs: Object.keys(result.metafile.inputs).map((input) =>
      path.relative(suiteSrc, path.resolve(input)),
    ),
  };
}

/** All member chains rooted at `ns` in bundled code. */
function nsChains(text: string): string[] {
  const chains = new Set<string>();
  for (const match of text.matchAll(/\bns((?:\.[A-Za-z_$][\w$]*)+)/g)) {
    const chain = match[1]!;
    chains.add(chain.slice(1));
  }
  return [...chains].sort();
}

/** Identifier references outside strings/comments, mapped to v3.0.1 static RAM. */
function derivedStaticRamGb(text: string): { raw: number; capped: number; entries: number } {
  const stripped = text
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, " ")
    .replace(/\.\.\./g, " ");
  const ids = new Set(stripped.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? []);
  let raw = 1.6; // RamCostConstants.Base
  let entries = 0;
  for (const id of ids) {
    const cost = RAM_COSTS[id];
    if (cost !== undefined && cost > 0) {
      raw += cost;
      entries += 1;
    }
  }
  return { raw, capped: Math.min(1024, raw), entries };
}

describe("main.ts static RAM boundary (v3.0.1 RamCostGenerator)", () => {
  it("main.ts is only the bootstrap and references no singularity, stock or hacknet API", async () => {
    const main = await bundle("main.ts");
    expect([...main.inputs].sort()).toEqual(["main.ts", "supervisor.ts"]);
    expect(nsChains(main.text)).toEqual([
      "exec",
      "fileExists",
      "kill",
      "ps",
      "read",
      "sleep",
      "tprint",
      "write",
    ]);

    const chains = nsChains(main.text);
    expect(chains.some((chain) => chain.startsWith("singularity"))).toBe(false);
    expect(chains.some((chain) => chain.startsWith("stock"))).toBe(false);
    expect(chains.some((chain) => chain.startsWith("hacknet"))).toBe(false);
    expect(main.text).not.toMatch(/\.singularity\./);
    expect(main.text).not.toMatch(/\.stock\./);
    expect(main.text).not.toMatch(/\.hacknet\./);

    const ram = derivedStaticRamGb(main.text);
    // Base 1.6 + exec 1.3 + ps 0.2 + kill 0.5 + fileExists 0.1 = 3.7 GB,
    // still fitting a 4 GB home including the restart supervisor helpers.
    expect(ram.raw).toBeLessThanOrEqual(4);
  }, 30_000);

  it("orchestrator/worker.ts carries the moved singularity, stock and hacknet work", async () => {
    const worker = await bundle(path.join("orchestrator", "worker.ts"));
    const chains = nsChains(worker.text);
    expect(chains.some((chain) => chain.startsWith("singularity"))).toBe(true);
    expect(chains.some((chain) => chain.startsWith("stock"))).toBe(true);
    expect(chains.some((chain) => chain.startsWith("hacknet"))).toBe(true);
    expect(worker.inputs).toContain(path.join("stocks", "observe.ts"));
    expect(worker.inputs).toContain(path.join("stocks", "execute.ts"));
    expect(worker.inputs).toContain(path.join("hacknet", "observe.ts"));
    expect(worker.inputs).toContain(path.join("hacknet", "execute.ts"));
    expect(worker.inputs).toContain(path.join("progression", "augmentations.ts"));

    const mainRam = derivedStaticRamGb((await bundle("main.ts")).text);
    const workerRam = derivedStaticRamGb(worker.text);
    // Report the derived figures in test output for operators/CI.
    console.log(
      `[ram] main.ts raw=${mainRam.raw.toFixed(2)}GB capped=${mainRam.capped.toFixed(2)}GB entries=${mainRam.entries}; orchestrator/worker.ts raw=${workerRam.raw.toFixed(2)}GB capped=${workerRam.capped.toFixed(2)}GB entries=${workerRam.entries}`,
    );
    expect(workerRam.raw).toBeGreaterThan(40);
    expect(mainRam.raw).toBeLessThan(workerRam.raw);
  }, 30_000);

  it("push --dry-run bundles the orchestrator worker alongside main.ts", () => {
    const output = execFileSync(
      process.execPath,
      [path.join(root, "tools/push.mjs"), "--dry-run"],
      { cwd: root, encoding: "utf8" },
    );
    expect(output).toContain("main.ts");
    expect(output).toContain("orchestrator/worker.ts");
  }, 60_000);
});
