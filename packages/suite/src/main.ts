/**
 * In-game entrypoint. Wiring only: config load, ledger load, watchdog arm, loop.
 * Every decision belongs to the orchestrator.
 *
 * Run on `home` after pushing the tree: `run main.ts`
 */
import { createRecorder, createRunId, runOrchestrator } from "./orchestrator/index.ts";
import type { RunOrchestratorOptions } from "./orchestrator/index.ts";
import { createBatchLauncher } from "./economy/batch.ts";
import { CONFIG_PATH, mergeConfig } from "./config/load.ts";
import type { NsPort } from "./orchestrator/ns.ts";
import type { Config } from "./config/types.ts";

export { CONFIG_PATH, mergeConfig };

/**
 * Everything the loop needs, wired once. Exported so a test can prove the
 * economy launcher is present: without it the first `runBatches` action throws
 * "runBatches has no batch launcher".
 */
export function runtimeOptions(ns: NsPort, config: Config): RunOrchestratorOptions {
  const startedAt = Date.now();
  const runId = createRunId(startedAt);
  const recorder = createRecorder(ns, {
    runId,
    maxLines: config.logging.maxLines,
    now: () => Date.now(),
  });
  return {
    ns,
    config,
    runId,
    recorder,
    batchLauncher: createBatchLauncher(ns, config),
    tickDelayMs: 1_000,
  };
}

export async function main(ns: NsPort): Promise<void> {
  ns.tprint(`[suite] starting BN1 run`);

  let raw: unknown = {};
  if (ns.fileExists(CONFIG_PATH, "home")) {
    try {
      raw = JSON.parse(ns.read(CONFIG_PATH));
    } catch {
      ns.tprint(`[suite] ${CONFIG_PATH} is not valid JSON; using defaults`);
    }
  } else {
    ns.tprint(`[suite] no ${CONFIG_PATH}; using built-in balanced defaults`);
  }

  const { config, warnings } = mergeConfig(raw);
  for (const warning of warnings) {
    ns.tprint(`[suite] ${warning}`);
  }

  const run = await runOrchestrator(runtimeOptions(ns, config));

  ns.tprint(`[suite] stopped: ${run.stoppedBecause} after ${run.ticks} ticks`);
  if (run.status.warnings.length > 0) {
    for (const warning of run.status.warnings) {
      ns.tprint(`[suite] warning: ${warning}`);
    }
  }
}
