/**
 * Bootstrap selection for the in-game entrypoint.
 *
 * A fresh BitNode 1 save has no Source-File 4. The full orchestrator worker
 * bundles the singularity API at the Source-File-4-locked RAM multiplier, so
 * it cannot start on a small fresh home computer (the BN1 fixture uses a
 * conservative 4 GB home; v3.0.1 initializes the real home at 8 GB).
 * `main.ts` is a spawn-only router (spawn replaces the calling script, freeing
 * its RAM): it spawns the long-running supervisor when the home computer can
 * also hold the orchestrator worker, and otherwise spawns the lightweight
 * economy-only fresh worker that fits the 4 GB boundary.
 */

export const BOOTSTRAP_ENTRYPOINT = "main.ts";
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
  const fullPresent = input.supervisorPresent && input.workerPresent;
  const required = input.supervisorRam + input.workerRam;
  if (fullPresent && input.homeMaxRam >= required) {
    return {
      target: ORCHESTRATOR_SUPERVISOR_SCRIPT,
      reason: `home RAM ${input.homeMaxRam} GB covers ${ORCHESTRATOR_SUPERVISOR_SCRIPT} ${input.supervisorRam} GB + orchestrator/worker.ts ${input.workerRam} GB`,
    };
  }
  if (input.freshPresent) {
    return {
      target: FRESH_WORKER_SCRIPT,
      reason: fullPresent
        ? `home RAM ${input.homeMaxRam} GB cannot hold ${ORCHESTRATOR_SUPERVISOR_SCRIPT} ${input.supervisorRam} GB + orchestrator/worker.ts ${input.workerRam} GB; using the 4 GB economy-only worker`
        : `full stack is missing ${input.supervisorPresent ? "orchestrator/worker.ts" : ORCHESTRATOR_SUPERVISOR_SCRIPT}; using the 4 GB economy-only worker`,
    };
  }
  return {
    target: "",
    reason: `missing bootstrap scripts: ${ORCHESTRATOR_SUPERVISOR_SCRIPT}, orchestrator/worker.ts and ${FRESH_WORKER_SCRIPT} are not pushed`,
  };
}
