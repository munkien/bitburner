/**
 * Issue #5 / #16 / #13: `main.ts` is a 4 GB-safe spawn router,
 * `bootstrap/supervisor.ts` is the long-running supervisor,
 * `orchestrator/worker.ts` carries the decision stack and module launchers,
 * `fresh/worker.ts` is the 4 GB economy-only worker for a Source-File 4-locked
 * fresh save, and Stocks/Hacknet live in their own workers.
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
import { derivedStaticRamGb } from "./static-ram";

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
function derivedRam(text: string) {
  return derivedStaticRamGb(text, RAM_COSTS);
}

describe("main.ts static RAM boundary (v3.0.1 RamCostGenerator)", () => {
  it("main.ts is only the 4 GB spawn router and references no singularity, stock or hacknet API", async () => {
    const main = await bundle("main.ts");
    expect([...main.inputs].sort()).toEqual([
      "bootstrap/router.ts",
      "main.ts",
    ]);
    expect(nsChains(main.text)).toEqual([
      "fileExists",
      "getScriptRam",
      "getServerMaxRam",
      "spawn",
      "tprint",
    ]);

    const chains = nsChains(main.text);
    expect(chains.some((chain) => chain.startsWith("singularity"))).toBe(false);
    expect(chains.some((chain) => chain.startsWith("stock"))).toBe(false);
    expect(chains.some((chain) => chain.startsWith("hacknet"))).toBe(false);
    expect(main.text).not.toMatch(/\bns\.singularity\b/);
    expect(main.text).not.toMatch(/\bns\.stock\b/);
    expect(main.text).not.toMatch(/\bns\.hacknet\b/);

    const ram = derivedRam(main.text);
    // Base 1.6 + spawn 2.0 + getScriptRam 0.1 + fileExists 0.1 +
    // getServerMaxRam 0.05 = 3.85 GB, fitting a 4 GB fresh home.
    expect(ram.raw).toBeLessThanOrEqual(4);
  }, 30_000);

  it("bootstrap/supervisor.ts carries the restart supervisor within 4 GB", async () => {
    const supervisor = await bundle("bootstrap/supervisor.ts");
    expect(nsChains(supervisor.text)).toEqual([
      "exec",
      "fileExists",
      "kill",
      "ps",
      "read",
      "sleep",
      "tprint",
      "write",
    ]);
    expect(["singularity", "stock", "hacknet"].some((ns) => supervisor.text.includes(`ns.${ns}`))).toBe(false);
    expect(derivedRam(supervisor.text).raw).toBeLessThanOrEqual(4);
  }, 30_000);

  it("fresh/worker.ts is the 4 GB economy-only worker with no singularity, cloud, exec or stock/hacknet API", async () => {
    const fresh = await bundle("fresh/worker.ts");
    const chains = nsChains(fresh.text);
    for (const forbidden of [
      "singularity",
      "stock",
      "hacknet",
      "cloud",
      "exec",
      "run",
      "spawn",
      "getServer",
    ]) {
      expect(
        chains.some(
          (chain) => chain === forbidden || chain.startsWith(`${forbidden}.`),
        ),
        `fresh worker must not reference ${forbidden}`,
      ).toBe(false);
    }
    expect(fresh.inputs).not.toContain(path.join("orchestrator", "observe.ts"));
    expect(fresh.inputs).not.toContain(path.join("orchestrator", "act.ts"));
    expect(fresh.inputs).not.toContain(path.join("orchestrator", "worker.ts"));
    const ram = derivedRam(fresh.text);
    console.log(
      `[ram] fresh/worker.ts raw=${ram.raw.toFixed(2)}GB capped=${ram.capped.toFixed(2)}GB entries=${ram.entries}`,
    );
    expect(ram.raw).toBeLessThanOrEqual(4);
    // Non-vacuity: it really is a small but non-trivial economy worker.
    expect(chains).toEqual(
      expect.arrayContaining([
        "scan",
        "nuke",
        "hack",
        "grow",
        "weaken",
        "getHackingLevel",
        "getServerMaxMoney",
      ]),
    );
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

    const mainRam = derivedRam((await bundle("main.ts")).text);
    const workerRam = derivedRam(worker.text);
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

    const stocksRam = derivedRam(stocks.text);
    const hacknetRam = derivedRam(hacknet.text);
    console.log(
      `[ram] stocks/worker.ts raw=${stocksRam.raw.toFixed(2)}GB capped=${stocksRam.capped.toFixed(2)}GB entries=${stocksRam.entries}; hacknet/worker.ts raw=${hacknetRam.raw.toFixed(2)}GB capped=${hacknetRam.capped.toFixed(2)}GB entries=${hacknetRam.entries}`,
    );
    expect(stocksRam.raw).toBeGreaterThan(3.7);
    expect(hacknetRam.raw).toBeGreaterThan(3.7);
    expect(stocksRam.entries).toBeGreaterThan(0);
    expect(hacknetRam.entries).toBeGreaterThan(0);
  }, 30_000);

  it("dedicated backdoor worker carries singularity connect/installBackdoor and no orchestrator worker", async () => {
    const worker = await bundle(path.join("backdoor", "worker.ts"));
    const chains = nsChains(worker.text);
    expect(chains).toContain("singularity.connect");
    expect(chains).toContain("singularity.installBackdoor");
    expect(chains.some((chain) => chain.startsWith("stock"))).toBe(false);
    expect(chains.some((chain) => chain.startsWith("hacknet"))).toBe(false);
    expect(worker.inputs).toContain(path.join("backdoor", "run.ts"));
    expect(worker.inputs).toContain(path.join("backdoor", "plan.ts"));
    expect(worker.inputs).not.toContain(path.join("orchestrator", "worker.ts"));
    expect(derivedRam(worker.text).raw).toBeCloseTo(71.95, 2);
  }, 30_000);

  it("push --dry-run bundles main, the bootstrap supervisor, fresh worker, orchestrator and module workers", () => {
    const output = execFileSync(
      process.execPath,
      [path.join(root, "tools/push.mjs"), "--dry-run"],
      { cwd: root, encoding: "utf8" },
    );
    expect(output).toContain("main.ts");
    expect(output).toContain("bootstrap/supervisor.ts");
    expect(output).toContain("fresh/worker.ts");
    expect(output).toContain("orchestrator/worker.ts");
    expect(output).toContain("stocks/worker.ts");
    expect(output).toContain("hacknet/worker.ts");
    expect(output).toContain("backdoor/worker.ts");
  }, 60_000);
});
