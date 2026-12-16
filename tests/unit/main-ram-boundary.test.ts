/**
 * Issue #5 / #16: `main.ts` is a slim bootstrap, `orchestrator/worker.ts`
 * carries the decision stack and module launchers, and Stocks/Hacknet live in
 * their own workers with their namespace APIs and derived static RAM.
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
    .replace(
      /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g,
      " ",
    )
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
    expect(main.text).not.toMatch(/\bns\.singularity\b/);
    expect(main.text).not.toMatch(/\bns\.stock\b/);
    expect(main.text).not.toMatch(/\bns\.hacknet\b/);

    const ram = derivedStaticRamGb(main.text);
    // Base 1.6 + exec 1.3 + ps 0.2 + kill 0.5 + fileExists 0.1 = 3.7 GB,
    // still fitting a 4 GB home including the restart supervisor helpers.
    expect(ram.raw).toBeLessThanOrEqual(4);
  }, 30_000);

  it("orchestrator/worker.ts carries singularity and launchers but no stock or hacknet API", async () => {
    const worker = await bundle(path.join("orchestrator", "worker.ts"));
    const chains = nsChains(worker.text);
    expect(chains.some((chain) => chain.startsWith("singularity"))).toBe(true);
    expect(chains.some((chain) => chain.startsWith("stock"))).toBe(false);
    expect(chains.some((chain) => chain.startsWith("hacknet"))).toBe(false);
    expect(worker.text).not.toMatch(/\bns\.stock\b/);
    expect(worker.text).not.toMatch(/\bns\.hacknet\b/);
    expect(worker.inputs).not.toContain(path.join("stocks", "observe.ts"));
    expect(worker.inputs).not.toContain(path.join("stocks", "execute.ts"));
    expect(worker.inputs).not.toContain(path.join("hacknet", "observe.ts"));
    expect(worker.inputs).not.toContain(path.join("hacknet", "execute.ts"));
    expect(worker.inputs).toContain(path.join("stocks", "launch.ts"));
    expect(worker.inputs).toContain(path.join("hacknet", "launch.ts"));
    expect(worker.inputs).toContain(path.join("progression", "augmentations.ts"));

    const mainRam = derivedStaticRamGb((await bundle("main.ts")).text);
    const workerRam = derivedStaticRamGb(worker.text);
    console.log(
      `[ram] main.ts raw=${mainRam.raw.toFixed(2)}GB capped=${mainRam.capped.toFixed(2)}GB entries=${mainRam.entries}; orchestrator/worker.ts raw=${workerRam.raw.toFixed(2)}GB capped=${workerRam.capped.toFixed(2)}GB entries=${workerRam.entries}`,
    );
    expect(workerRam.raw).toBeGreaterThan(40);
    expect(mainRam.raw).toBeLessThan(workerRam.raw);
  }, 30_000);

  it("dedicated stocks and hacknet workers carry their namespace APIs and report derived static RAM", async () => {
    const stocks = await bundle(path.join("stocks", "worker.ts"));
    const hacknet = await bundle(path.join("hacknet", "worker.ts"));
    const stocksChains = nsChains(stocks.text);
    const hacknetChains = nsChains(hacknet.text);

    expect(stocksChains.some((chain) => chain.startsWith("stock"))).toBe(true);
    expect(stocksChains.some((chain) => chain.startsWith("hacknet"))).toBe(false);
    expect(hacknetChains.some((chain) => chain.startsWith("hacknet"))).toBe(true);
    expect(hacknetChains.some((chain) => chain.startsWith("stock"))).toBe(false);

    expect(stocks.inputs).toContain(path.join("stocks", "observe.ts"));
    expect(stocks.inputs).toContain(path.join("stocks", "execute.ts"));
    expect(stocks.inputs).toContain(path.join("stocks", "access.ts"));
    expect(stocks.inputs).toContain(path.join("stocks", "state.ts"));
    expect(stocks.inputs).not.toContain(path.join("orchestrator", "worker.ts"));
    expect(stocks.inputs).not.toContain(path.join("main.ts"));

    expect(hacknet.inputs).toContain(path.join("hacknet", "observe.ts"));
    expect(hacknet.inputs).toContain(path.join("hacknet", "execute.ts"));
    expect(hacknet.inputs).toContain(path.join("hacknet", "run.ts"));
    expect(hacknet.inputs).toContain(path.join("hacknet", "state.ts"));
    expect(hacknet.inputs).not.toContain(path.join("orchestrator", "worker.ts"));
    expect(hacknet.inputs).not.toContain(path.join("main.ts"));

    const stocksRam = derivedStaticRamGb(stocks.text);
    const hacknetRam = derivedStaticRamGb(hacknet.text);
    console.log(
      `[ram] stocks/worker.ts raw=${stocksRam.raw.toFixed(2)}GB capped=${stocksRam.capped.toFixed(2)}GB entries=${stocksRam.entries}; hacknet/worker.ts raw=${hacknetRam.raw.toFixed(2)}GB capped=${hacknetRam.capped.toFixed(2)}GB entries=${hacknetRam.entries}`,
    );
    expect(stocksRam.raw).toBeGreaterThan(3.7);
    expect(hacknetRam.raw).toBeGreaterThan(3.7);
    expect(stocksRam.entries).toBeGreaterThan(0);
    expect(hacknetRam.entries).toBeGreaterThan(0);
  }, 30_000);

  it("push --dry-run bundles main, the orchestrator worker and the stocks/hacknet workers", () => {
    const output = execFileSync(
      process.execPath,
      [path.join(root, "tools/push.mjs"), "--dry-run"],
      { cwd: root, encoding: "utf8" },
    );
    expect(output).toContain("main.ts");
    expect(output).toContain("orchestrator/worker.ts");
    expect(output).toContain("stocks/worker.ts");
    expect(output).toContain("hacknet/worker.ts");
  }, 60_000);
});
