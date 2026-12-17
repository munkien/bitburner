/**
 * Bootstrap selection for the in-game entrypoint.
 *
 * A fresh BitNode 1 save has 4 GB of home RAM and no Source-File 4. The full
 * orchestrator worker bundles the singularity API at the Source-File-4-locked
 * RAM multiplier, so it cannot start on that home computer. `main.ts` is a
 * spawn-only router (spawn replaces the calling script, freeing its RAM): it
 * spawns the long-running supervisor when the home computer can also hold the
 * orchestrator worker, and otherwise spawns the lightweight economy-only fresh
 * worker that fits the 4 GB default home.
 */

export const ORCHESTRATOR_SUPERVISOR_SCRIPT = "bootstrap/supervisor.ts";
export const FRESH_WORKER_SCRIPT = "fresh/worker.ts";

export interface BootstrapPlanInput {
  readonly homeMaxRam: number;
  readonly supervisorRam: number;
  readonly workerRam: number;
  readonly supervisorPresent: boolean;
  readonly workerPresent: boolean;
  readonly freshPresent: boolean;
}

export interface BootstrapPlan {
  readonly target: string;
  readonly reason: string;
}

export function chooseBootstrap(input: BootstrapPlanInput): BootstrapPlan {
  if (!input.freshPresent && !(input.supervisorPresent && input.workerPresent)) {
    return {
      target: FRESH_WORKER_SCRIPT,
      reason: `missing bootstrap scripts: ${ORCHESTRATOR_SUPERVISOR_SCRIPT}, orchestrator/worker.ts or ${FRESH_WORKER_SCRIPT} not pushed`,
    };
  }
  const required = input.supervisorRam + input.workerRam;
  if (
    input.supervisorPresent &&
    input.workerPresent &&
    input.homeMaxRam >= required
  ) {
    return {
      target: ORCHESTRATOR_SUPERVISOR_SCRIPT,
      reason: `home RAM ${input.homeMaxRam} GB covers ${ORCHESTRATOR_SUPERVISOR_SCRIPT} ${input.supervisorRam} GB + orchestrator/worker.ts ${input.workerRam} GB`,
    };
  }
  return {
    target: FRESH_WORKER_SCRIPT,
    reason: `home RAM ${input.homeMaxRam} GB cannot hold ${ORCHESTRATOR_SUPERVISOR_SCRIPT} ${input.supervisorRam} GB + orchestrator/worker.ts ${input.workerRam} GB; using the 4 GB economy-only worker`,
  };
}
