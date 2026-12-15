export { decideCorporation, corporationDecisionLine } from "./strategy.ts";
export { executeCorporation } from "./execute.ts";
export { observeCorporation } from "./observe.ts";
export { runCorporationOnce } from "./run.ts";
export { runCorporationWorker } from "./worker.ts";
export {
  CORP_CONSTANTS,
  CORP_INDUSTRIES,
  CORP_JOBS,
  CORP_MATERIALS,
  CORP_UNLOCK_COSTS,
} from "./types.ts";
export type {
  CorporationDecision,
  CorporationObservation,
  CorporationStatus,
  CorporationWorkerPort,
} from "./types.ts";
