/**
 * Sleeves (A8) module exports. `main.ts` must not import this barrel: it
 * reaches `observe.ts`/`execute.ts`, whose `ns.sleeve` references would add
 * their RAM to `main.ts`. `main.ts` imports only `launch.ts`,
 * `coordination.ts` and type-only `types.ts` (spec § 4.1).
 */
export { resolveSleevesConfig } from "./config.ts";
export { buildCoordination, buildRepFactions, readCoordination } from "./coordination.ts";
export { bestCrime, crimeRates, crimeSuccess } from "./crime.ts";
export { executeSleeves } from "./execute.ts";
export type {
  SleeveExecution,
  SleeveExecutionContext,
  SleevePurchaseResult,
  SleeveWriteResult,
} from "./execute.ts";
export { noAccessReason, observeSleeves, sleeveAccess } from "./observe.ts";
export { runSleevesOnce } from "./run.ts";
export type { SleevesCycle, SleevesOnceOptions } from "./run.ts";
export {
  SLEEVES_PATH,
  loadSleevesState,
  parseSleevesFile,
  saveSleevesState,
  serializeSleevesFile,
} from "./state.ts";
export { sleevesDecisionLine, sleevesInactiveStatus, sleevesStatusSummary } from "./status.ts";
export { EMPTY_SLEEVES_STATE, decideSleeves, recordWriteOutcome } from "./strategy.ts";
export { taskKey } from "./tasks.ts";
export { runSleevesWorker } from "./worker.ts";
export type * from "./types.ts";
export { GAME_CONSTANTS } from "./types.ts";
