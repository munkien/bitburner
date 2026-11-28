/**
 * Criterion 8 / anti-scenario 5: `main.ts` must not pay the coding-contract
 * RAM cost. The game charges static RAM for every `ns.codingcontract.*`
 * reference it finds in a script, so the bundled `main.ts` — exactly what
 * `tools/push.mjs` uploads — must contain none, while the worker bundle must.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const suiteSrc = fileURLToPath(new URL("../../packages/suite/src", import.meta.url));

/** The same esbuild options `tools/push.mjs` uses, plus a metafile for the import graph. */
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

/** Every `ns.codingcontract` member the game would charge for. */
const CONTRACT_REFERENCE =
  /codingcontract|getContractType|getNumTriesRemaining|getContractTypes|\.attempt\(/;

describe("RAM boundary: main.ts never reaches ns.codingcontract", () => {
  it("the bundled main.ts contains no coding-contract reference but does include the launcher", async () => {
    const main = await bundle("main.ts");

    expect(main.text).not.toMatch(CONTRACT_REFERENCE);
    // Non-vacuity: main does bundle the launch path, which names the worker script.
    expect(main.inputs).toContain(path.join("contracts", "launch.ts"));
    expect(main.text).toContain("contracts/worker.ts");
    // The import graph from main.ts stops at the launcher.
    expect(main.inputs.filter((input) => input.startsWith(`contracts${path.sep}`))).toEqual([
      path.join("contracts", "launch.ts"),
    ]);
  }, 30_000);

  it("the worker bundle does reference ns.codingcontract (the check would catch a leak)", async () => {
    const worker = await bundle(path.join("contracts", "worker.ts"));

    expect(worker.text).toMatch(/codingcontract\.attempt\(/);
    expect(worker.text).toMatch(/codingcontract\.getContractType\(/);
    expect(worker.inputs).not.toContain("main.ts");
    expect(worker.inputs.some((input) => input.startsWith(`orchestrator${path.sep}`))).toBe(false);
  }, 30_000);
});
