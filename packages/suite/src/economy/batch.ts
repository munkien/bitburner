/**
 * HWGW batching for the BN1 economy.
 *
 * BitNode-1 has no `formulas` API, so every number here is derived from the
 * cheap analyzers: `hackAnalyze`, `hackAnalyzeSecurity`, `growthAnalyze`,
 * `growthAnalyzeSecurity`, `weakenAnalyze` and the three timing getters.
 *
 * Batch maths (one hack thread group):
 *
 *   hack       lands first: steals `hackFraction * hackThreads` of the money
 *   weaken1    lands next: removes the security the hack added
 *   grow       lands next: grows `moneyMax / moneyAfterHack` back to full
 *   weaken2    lands last: removes the security the grow added
 *
 * Thread counts:
 *   hackThreads    = largest fit that meets the ratio target (else largest fit)
 *   growThreads    = ceil(growthAnalyze(target, moneyMax / moneyAfterHack))
 *   weaken1Threads = ceil(hackAnalyzeSecurity(hackThreads) / weakenAnalyze(1))
 *   weaken2Threads = ceil(growthAnalyzeSecurity(growThreads) / weakenAnalyze(1))
 *
 * Timings: all four scripts are launched together with `additionalMsec`
 * offsets chosen so the actions finish in the order above, separated by the
 * configured `safetyMarginMs`. If `T` is the longest action duration, the
 * finish times are T, T+s, T+2s, T+3s, so every delay is non-negative.
 *
 * The planner is pure: it receives a server snapshot, free RAM, worker RAM
 * costs and an analyzer port. Only `createBatchLauncher` touches `ns.*`.
 */

import type { Config } from "../config/types.ts";
import type { BatchLauncher, BatchLaunchContext } from "../orchestrator/act.ts";
import type { NsPort, ServerInfo } from "../orchestrator/ns.ts";
import type {
  BatchLaunchRequest,
  BatchLaunchResult,
  Observation,
  ServerObservation,
} from "../orchestrator/types.ts";
import {
  GROW_WORKER,
  HACK_WORKER,
  WEAKEN_WORKER,
  WORKER_SCRIPTS,
  isWorkerScript,
} from "./workers/index.ts";

/** One HWGW batch launches hack, weaken, grow, weaken. */
const PROCS_PER_BATCH = 4;
/** Keeps `Math.ceil` from turning an exact integer into integer + 1. */
const CEIL_EPSILON = 1e-9;

export interface BatchAnalyzer {
  hackFraction(target: string): number;
  hackSecurity(threads: number): number;
  growthThreads(target: string, multiplier: number): number;
  growSecurity(threads: number): number;
  weakenAmount(threads: number): number;
  hackDuration(target: string): number;
  growDuration(target: string): number;
  weakenDuration(target: string): number;
}

export interface BatchThreads {
  readonly hack: number;
  readonly grow: number;
  readonly weaken1: number;
  readonly weaken2: number;
}

export interface BatchDelays {
  readonly hack: number;
  readonly weaken1: number;
  readonly grow: number;
  readonly weaken2: number;
}

export interface BatchDurations {
  readonly hack: number;
  readonly grow: number;
  readonly weaken: number;
}

export interface WorkerRam {
  readonly hack: number;
  readonly grow: number;
  readonly weaken: number;
}

export interface BatchPlanInput {
  readonly target: ServerObservation;
  readonly freeRam: number;
  readonly workerRam: WorkerRam;
  readonly safetyMarginMs: number;
  readonly analyzer: BatchAnalyzer;
  /** Config `batching.stealLimit`: maximum share of money one batch may steal. */
  readonly stealLimit: number;
  /** Config `batching.ratioTolerance`: maximum relative thread-count error. */
  readonly ratioTolerance: number;
}

export interface BatchPlan {
  readonly target: string;
  readonly fits: boolean;
  /**
   * True when the full analyzer-sized HWGW batch did not fit the host and this
   * is the smaller proto-batch that does. Proto batches keep the economy alive
   * on 4-16 GB servers before home RAM and larger hosts are available.
   */
  readonly proto?: boolean;
  readonly reason: string;
  readonly threads: BatchThreads;
  readonly predictedThreads: BatchThreads;
  readonly delays: BatchDelays;
  readonly durations: BatchDurations;
  readonly totalRam: number;
  readonly freeRam: number;
  readonly hackFraction: number;
  readonly growMultiplier: number;
  /** Largest relative gap between an assigned thread count and its analyzer prediction. */
  readonly threadRatioError: number;
}

const ZERO_THREADS: BatchThreads = Object.freeze({ hack: 0, grow: 0, weaken1: 0, weaken2: 0 });
const ZERO_DELAYS: BatchDelays = Object.freeze({ hack: 0, weaken1: 0, grow: 0, weaken2: 0 });
const ZERO_DURATIONS: BatchDurations = Object.freeze({ hack: 0, grow: 0, weaken: 0 });

/** Build the analyzer port from the real or fake NS. */
export function createBatchAnalyzer(ns: NsPort): BatchAnalyzer {
  return {
    hackFraction: (target) => ns.hackAnalyze(target),
    hackSecurity: (threads) => ns.hackAnalyzeSecurity(threads),
    growthThreads: (target, multiplier) => ns.growthAnalyze(target, multiplier),
    growSecurity: (threads) => ns.growthAnalyzeSecurity(threads),
    weakenAmount: (threads) => ns.weakenAnalyze(threads),
    hackDuration: (target) => ns.getHackTime(target),
    growDuration: (target) => ns.getGrowTime(target),
    weakenDuration: (target) => ns.getWeakenTime(target),
  };
}

/**
 * The smallest useful HWGW batch: one hack thread, as many grow threads as
 * fit, and enough weaken threads for both legs. This is the production
 * proto-batcher the early game needs; it is not a simulation shortcut. The
 * thread ratio is necessarily looser than the analyzer-sized plan, which is
 * why `proto` is explicit.
 */
function planProtoBatch(input: BatchPlanInput): BatchPlan | undefined {
  const { target, analyzer, workerRam, freeRam } = input;
  const hackThreads = 1;
  const perHack = analyzer.hackFraction(target.hostname);
  const weakenPerThread = analyzer.weakenAmount(1);
  if (!(perHack > 0) || !(weakenPerThread > 0) || !(target.moneyAvailable > 0)) {
    return undefined;
  }
  const hackSecurity = analyzer.hackSecurity(hackThreads);
  const hackLeg = ceilThreads(hackSecurity / weakenPerThread);
  const maxGrow = Math.floor((freeRam - hackThreads * workerRam.hack) / workerRam.grow);
  for (let growThreads = maxGrow; growThreads >= 1; growThreads -= 1) {
    const growSecurity = analyzer.growSecurity(growThreads);
    const growLeg = ceilThreads(growSecurity / weakenPerThread);
    const weakenThreads = Math.max(hackLeg, growLeg);
    const totalRam =
      hackThreads * workerRam.hack +
      growThreads * workerRam.grow +
      weakenThreads * 2 * workerRam.weaken;
    if (totalRam > freeRam + CEIL_EPSILON) {
      continue;
    }
    const stolen = Math.min(1, perHack * hackThreads);
    const remaining = 1 - stolen;
    const moneyAfterHack = target.moneyAvailable * remaining;
    const growMultiplier =
      target.moneyMax > 0 && moneyAfterHack > 0 ? Math.max(1, target.moneyMax / moneyAfterHack) : 1;
    const predictedGrowRaw =
      growMultiplier > 1 ? analyzer.growthThreads(target.hostname, growMultiplier) : 0;
    const durations = durationsFor(input);
    return {
      target: target.hostname,
      fits: true,
      proto: true,
      reason: `proto ${target.hostname}: hack=${hackThreads} grow=${growThreads} weaken=${weakenThreads} using ${totalRam.toFixed(3)}/${freeRam} GB (full batch did not fit)`,
      threads: {
        hack: hackThreads,
        grow: growThreads,
        weaken1: weakenThreads,
        weaken2: weakenThreads,
      },
      predictedThreads: {
        hack: hackThreads,
        grow: predictedGrowRaw,
        weaken1: hackSecurity / weakenPerThread,
        weaken2: growSecurity / weakenPerThread,
      },
      delays: planDelays(durations, input.safetyMarginMs),
      durations,
      totalRam,
      freeRam,
      hackFraction: perHack,
      growMultiplier,
      threadRatioError: Number.isFinite(predictedGrowRaw)
        ? Math.abs(growThreads - Math.max(1, predictedGrowRaw)) / Math.max(1, predictedGrowRaw)
        : 0,
    };
  }
  return undefined;
}

function emptyPlan(input: BatchPlanInput, reason: string): BatchPlan {
  return {
    target: input.target.hostname,
    fits: false,
    reason,
    threads: ZERO_THREADS,
    predictedThreads: ZERO_THREADS,
    delays: ZERO_DELAYS,
    durations: ZERO_DURATIONS,
    totalRam: 0,
    freeRam: input.freeRam,
    hackFraction: 0,
    growMultiplier: 1,
    threadRatioError: 0,
  };
}

function ceilThreads(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 0;
  }
  return Math.ceil(amount - CEIL_EPSILON);
}

function relativeError(assigned: number, predicted: number): number {
  // A prediction below one thread cannot be assigned fractionally. The single
  // legal action is one thread, so that is the meaningful integer target.
  const target = Number.isFinite(predicted) && predicted >= 1 ? predicted : 1;
  if (!Number.isFinite(predicted) || predicted <= 0) {
    return assigned === 0 ? 0 : Math.abs(assigned - target) / target;
  }
  return Math.abs(assigned - target) / target;
}

function durationsFor(input: BatchPlanInput): BatchDurations {
  return {
    hack: input.analyzer.hackDuration(input.target.hostname),
    grow: input.analyzer.growDuration(input.target.hostname),
    weaken: input.analyzer.weakenDuration(input.target.hostname),
  };
}

function planDelays(durations: BatchDurations, safetyMarginMs: number): BatchDelays {
  const spacing = Number.isFinite(safetyMarginMs) ? Math.max(0, safetyMarginMs) : 0;
  const longest = Math.max(durations.hack, durations.grow, durations.weaken);
  const finishHack = longest;
  const finishWeaken1 = longest + spacing;
  const finishGrow = longest + spacing * 2;
  const finishWeaken2 = longest + spacing * 3;
  return {
    hack: Math.max(0, finishHack - durations.hack),
    weaken1: Math.max(0, finishWeaken1 - durations.weaken),
    grow: Math.max(0, finishGrow - durations.grow),
    weaken2: Math.max(0, finishWeaken2 - durations.weaken),
  };
}

interface Sizing {
  readonly threads: BatchThreads;
  readonly predicted: BatchThreads;
  readonly totalRam: number;
  readonly hackFraction: number;
  readonly growMultiplier: number;
  readonly threadRatioError: number;
}

function sizeForHackThreads(input: BatchPlanInput, hackThreads: number): Sizing | undefined {
  const { target, analyzer, workerRam } = input;
  const perHack = analyzer.hackFraction(target.hostname);
  const weakenPerThread = analyzer.weakenAmount(1);
  if (!(perHack > 0) || !(weakenPerThread > 0)) {
    return undefined;
  }

  const stolen = Math.min(1, perHack * hackThreads);
  const remaining = 1 - stolen;
  if (!(remaining > 0)) {
    return undefined;
  }
  const moneyAfterHack = target.moneyAvailable * remaining;
  if (!(moneyAfterHack > 0)) {
    return undefined;
  }
  const growMultiplier = target.moneyMax > 0 ? Math.max(1, target.moneyMax / moneyAfterHack) : 1;

  const predictedGrowRaw =
    growMultiplier > 1 ? analyzer.growthThreads(target.hostname, growMultiplier) : 0;
  if (!Number.isFinite(predictedGrowRaw)) {
    return undefined;
  }
  const growThreads = ceilThreads(predictedGrowRaw);

  const predictedWeaken1 = analyzer.hackSecurity(hackThreads) / weakenPerThread;
  const weaken1Threads = ceilThreads(predictedWeaken1);
  const predictedWeaken2 = analyzer.growSecurity(growThreads) / weakenPerThread;
  const weaken2Threads = ceilThreads(predictedWeaken2);

  const threads: BatchThreads = {
    hack: hackThreads,
    grow: growThreads,
    weaken1: weaken1Threads,
    weaken2: weaken2Threads,
  };
  const predicted: BatchThreads = {
    hack: hackThreads,
    grow: predictedGrowRaw,
    weaken1: predictedWeaken1,
    weaken2: predictedWeaken2,
  };

  const totalRam =
    threads.hack * workerRam.hack +
    threads.grow * workerRam.grow +
    (threads.weaken1 + threads.weaken2) * workerRam.weaken;

  const threadRatioError = Math.max(
    relativeError(threads.hack, predicted.hack),
    relativeError(threads.grow, predicted.grow),
    relativeError(threads.weaken1, predicted.weaken1),
    relativeError(threads.weaken2, predicted.weaken2),
  );

  return {
    threads,
    predicted,
    totalRam,
    hackFraction: perHack,
    growMultiplier,
    threadRatioError,
  };
}

/**
 * Pick the largest hack thread count whose full HWGW batch fits `freeRam`.
 *
 * The search is descending so the first fit is the largest. It is bounded by
 * both RAM (hack threads alone) and the steal ceiling, so it always terminates
 * and never plans a hack that would steal more than half the server.
 */
export function planHwgwBatch(input: BatchPlanInput): BatchPlan {
  const { target, analyzer, workerRam, freeRam } = input;
  if (!(freeRam > 0)) {
    return emptyPlan(input, `no free RAM on a host for ${target.hostname}`);
  }
  if (!(workerRam.hack > 0) || !(workerRam.grow > 0) || !(workerRam.weaken > 0)) {
    return emptyPlan(input, `worker RAM costs for ${target.hostname} are missing or zero`);
  }
  if (!(target.moneyMax > 0)) {
    return emptyPlan(input, `${target.hostname} has no maximum money; it cannot be farmed`);
  }
  if (!(target.moneyAvailable > 0)) {
    return emptyPlan(input, `${target.hostname} holds no money; grow it before batching`);
  }

  const perHack = analyzer.hackFraction(target.hostname);
  if (!(perHack > 0)) {
    return emptyPlan(input, `hackAnalyze reports no stealable fraction on ${target.hostname}`);
  }

  const ceiling = Math.min(Math.max(0, input.stealLimit), 1);
  const maxBySteal = Math.floor(ceiling / perHack);
  const maxByRam = Math.floor(freeRam / workerRam.hack);
  const upper = Math.max(0, Math.min(maxBySteal, maxByRam));
  if (upper < 1) {
    return emptyPlan(
      input,
      `${target.hostname} cannot fit one hack thread in ${freeRam} GB of free RAM`,
    );
  }

  const durations = durationsFor(input);
  const tolerance = Math.max(0, input.ratioTolerance);
  let bestError = Number.POSITIVE_INFINITY;
  let bestHack = 0;
  for (let hackThreads = upper; hackThreads >= 1; hackThreads -= 1) {
    const sizing = sizeForHackThreads(input, hackThreads);
    if (sizing === undefined) {
      continue;
    }
    if (sizing.totalRam > freeRam + CEIL_EPSILON) {
      continue;
    }
    if (sizing.threadRatioError < bestError) {
      bestError = sizing.threadRatioError;
      bestHack = hackThreads;
    }
    // Descending order means the first compliant batch is also the largest.
    // An over-tolerance plan is never marked `fits`, even when it fits RAM.
    if (sizing.threadRatioError > tolerance) {
      continue;
    }
    return {
      target: target.hostname,
      fits: true,
      reason: `plan ${target.hostname}: hack=${sizing.threads.hack} grow=${sizing.threads.grow} weaken1=${sizing.threads.weaken1} weaken2=${sizing.threads.weaken2} using ${sizing.totalRam.toFixed(3)}/${freeRam} GB ratioError=${sizing.threadRatioError.toFixed(6)}`,
      threads: sizing.threads,
      predictedThreads: sizing.predicted,
      delays: planDelays(durations, input.safetyMarginMs),
      durations,
      totalRam: sizing.totalRam,
      freeRam,
      hackFraction: sizing.hackFraction,
      growMultiplier: sizing.growMultiplier,
      threadRatioError: sizing.threadRatioError,
    };
  }

  // A full batch fitted RAM but no candidate met the configured tolerance:
  // park, rather than silently launching an over-tolerance plan.
  if (Number.isFinite(bestError)) {
    return {
      ...emptyPlan(
        input,
        `no ${target.hostname} HWGW batch fits ${freeRam} GB with ratioTolerance ${tolerance}; best error ${bestError.toFixed(6)} at hack=${bestHack}`,
      ),
      threadRatioError: bestError,
    };
  }

  // No full batch fits this host at all. Fall back to the production
  // proto-batcher so a small early host can still earn.
  const proto = planProtoBatch(input);
  if (proto !== undefined) {
    return proto;
  }

  return emptyPlan(input, `no HWGW thread combination fits ${freeRam} GB on ${target.hostname}`);
}

export interface BatchLaunchOutcome extends BatchLaunchResult {
  readonly plan?: BatchPlan;
  readonly host?: string;
}

function ensureWorkerFiles(ns: NsPort, host: string): readonly string[] {
  const missing: string[] = [];
  for (const script of WORKER_SCRIPTS) {
    if (ns.fileExists(script, host)) {
      continue;
    }
    if (!ns.scp(script, host)) {
      missing.push(script);
    }
  }
  return missing;
}

function workerRamOn(ns: NsPort, host: string): WorkerRam | undefined {
  const hack = ns.getScriptRam(HACK_WORKER, host);
  const grow = ns.getScriptRam(GROW_WORKER, host);
  const weaken = ns.getScriptRam(WEAKEN_WORKER, host);
  if (!(hack > 0) || !(grow > 0) || !(weaken > 0)) {
    return undefined;
  }
  return { hack, grow, weaken };
}

/**
 * Count workers still running, re-derived from `ns.ps` on every observed host.
 * Nothing is remembered between ticks: the game is the only source of truth.
 */
function runningWorkers(ns: NsPort, observation: Observation): number {
  let workers = 0;
  for (const server of observation.servers) {
    for (const process of ns.ps(server.hostname)) {
      if (isWorkerScript(process.filename)) {
        workers += 1;
      }
    }
  }
  return workers;
}

function liveSecurityExcess(info: ServerInfo): number {
  return info.minDifficulty > 0
    ? Math.max(0, (info.hackDifficulty - info.minDifficulty) / info.minDifficulty)
    : 0;
}

function liveMoneyRatio(info: ServerInfo): number {
  return info.moneyMax > 0 ? info.moneyAvailable / info.moneyMax : 0;
}

/**
 * Production weaken preparation. When a target is noisier than
 * `config.targeting.maxSecurityRatio`, the launcher spends one action cleaning
 * it instead of launching a batch that would earn less. This is the production
 * counterpart of the old simulation-only weaken prep: the real weaken worker
 * runs through `ns.exec`, so config changes move real game state.
 */
function launchWeakenPrep(
  ns: NsPort,
  observation: Observation,
  target: ServerObservation,
  config: Config,
): BatchLaunchOutcome | undefined {
  const analyzer = createBatchAnalyzer(ns);
  const liveTarget = ns.getServer(target.hostname);
  const neededExcess = Math.max(0, liveTarget.hackDifficulty - liveTarget.minDifficulty);
  if (!(neededExcess > 0)) {
    return undefined;
  }
  const weakenPerThread = analyzer.weakenAmount(1);
  if (!(weakenPerThread > 0)) {
    return undefined;
  }
  const neededThreads = Math.ceil(neededExcess / weakenPerThread);
  const warnings: string[] = [];
  for (const candidate of candidateHosts(observation)) {
    const missing = ensureWorkerFiles(ns, candidate.hostname);
    if (missing.length > 0) {
      warnings.push(`weakenPrep: ${candidate.hostname} is missing ${missing.join(", ")}`);
      continue;
    }
    const ram = workerRamOn(ns, candidate.hostname);
    if (ram === undefined) {
      continue;
    }
    const live = ns.getServer(candidate.hostname);
    const freeRam = live.maxRam - live.ramUsed;
    const capacity = Math.floor(freeRam / ram.weaken);
    const threads = Math.min(capacity, Math.max(1, neededThreads));
    if (threads < 1) {
      continue;
    }
    const pid = ns.exec(WEAKEN_WORKER, candidate.hostname, threads, target.hostname, 0);
    if (pid === 0) {
      continue;
    }
    ns.print(
      `[economy] weakenPrep ${target.hostname}: ${threads} thread(s) on ${candidate.hostname}; security excess ${liveSecurityExcess(liveTarget).toFixed(3)} > maxSecurityRatio ${config.targeting.maxSecurityRatio}`,
    );
    return { launched: 1, ...(warnings.length > 0 ? { warnings } : {}) };
  }
  return { launched: 0, ...(warnings.length > 0 ? { warnings } : {}) };
}

/**
 * Production grow preparation. When a target is below
 * `config.targeting.minMoneyRatio` (or empty), the launcher grows it before
 * hacking. A weaken leg lands after the grow so the extra security is paid
 * back; both are the real workers.
 */
function launchGrowPrep(
  ns: NsPort,
  observation: Observation,
  target: ServerObservation,
  config: Config,
): BatchLaunchOutcome | undefined {
  const analyzer = createBatchAnalyzer(ns);
  const liveTarget = ns.getServer(target.hostname);
  const weakenPerThread = analyzer.weakenAmount(1);
  if (!(weakenPerThread > 0)) {
    return undefined;
  }
  const growTime = analyzer.growDuration(target.hostname);
  const weakenTime = analyzer.weakenDuration(target.hostname);
  const warnings: string[] = [];
  for (const candidate of candidateHosts(observation)) {
    const missing = ensureWorkerFiles(ns, candidate.hostname);
    if (missing.length > 0) {
      warnings.push(`growPrep: ${candidate.hostname} is missing ${missing.join(", ")}`);
      continue;
    }
    const ram = workerRamOn(ns, candidate.hostname);
    if (ram === undefined) {
      continue;
    }
    const live = ns.getServer(candidate.hostname);
    const freeRam = live.maxRam - live.ramUsed;
    const capacity = Math.floor(freeRam / ram.grow);
    for (let growThreads = capacity; growThreads >= 1; growThreads -= 1) {
      const weakenThreads = ceilThreads(analyzer.growSecurity(growThreads) / weakenPerThread);
      const totalRam = growThreads * ram.grow + weakenThreads * ram.weaken;
      if (totalRam > freeRam + CEIL_EPSILON) {
        continue;
      }
      // Weaken is slower than grow, so the grow must be delayed until it would
      // finish `safetyMarginMs` BEFORE the weaken: the weaken then cleans the
      // security the grow added. `finish = delay + duration`, so the delay is
      // the weaken's finish time minus the grow duration and the margin.
      const growDelay = Math.max(0, weakenTime - growTime - config.batching.safetyMarginMs);
      const growPid = ns.exec(
        GROW_WORKER,
        candidate.hostname,
        growThreads,
        target.hostname,
        growDelay,
      );
      if (growPid === 0) {
        continue;
      }
      const weakenPid = ns.exec(
        WEAKEN_WORKER,
        candidate.hostname,
        weakenThreads,
        target.hostname,
        0,
      );
      if (weakenPid === 0) {
        ns.kill(growPid);
        continue;
      }
      ns.print(
        `[economy] growPrep ${target.hostname}: grow=${growThreads} weaken=${weakenThreads} on ${candidate.hostname}; money ratio ${liveMoneyRatio(liveTarget).toFixed(3)} < minMoneyRatio ${config.targeting.minMoneyRatio}`,
      );
      return { launched: 1, ...(warnings.length > 0 ? { warnings } : {}) };
    }
  }
  return { launched: 0, ...(warnings.length > 0 ? { warnings } : {}) };
}

/** Hosts ordered by free RAM descending, then hostname (deterministic). */
function candidateHosts(observation: Observation): readonly ServerObservation[] {
  return [...observation.servers]
    .filter((server) => server.hasAdminRights && server.maxRam > server.ramUsed)
    .sort(
      (a, b) =>
        b.maxRam - b.ramUsed - (a.maxRam - a.ramUsed) || a.hostname.localeCompare(b.hostname),
    );
}

/**
 * Launch at most one HWGW batch per call. The orchestrator's tick cadence makes
 * the sequence of batches sequential; `maxBatches` bounds how many are allowed
 * to be in flight at once. Every rooted server, including the target itself,
 * contributes its free RAM as a worker host. Selecting the host and re-reading
 * its live RAM here honours A15 (re-derive, never assume ownership).
 */
export function launchHwgwBatch(
  ns: NsPort,
  config: Config,
  request: BatchLaunchRequest,
  observation: Observation,
): BatchLaunchOutcome {
  // Defence in depth: even if a decision names a non-farmable server, never
  // launch against home or a purchased server (the game refuses to hack them).
  const targetServer = observation.servers.find((server) => server.hostname === request.target);
  if (request.target === "home" || targetServer?.purchasedByPlayer === true) {
    return {
      launched: 0,
      warnings: [`batch refused: ${request.target} is not a farmable target`],
    };
  }

  switch (config.batching.batchType) {
    case "hack_grow_weaken":
      break;
    default: {
      const exhaustive: never = config.batching.batchType;
      throw new Error(`unsupported batchType: ${String(exhaustive)}`);
    }
  }

  // Proto-batcher spacing is sequential: a prior batch must have fully
  // finished before another is launched. `maxBatches` remains a second guard,
  // but neither path can launch a duplicate batch at the same clock.
  const inFlightWorkers = runningWorkers(ns, observation);
  const activeBatches = Math.ceil(inFlightWorkers / PROCS_PER_BATCH);
  if (activeBatches >= config.batching.maxBatches) {
    return { launched: 0 };
  }
  if (inFlightWorkers > 0) {
    return {
      launched: 0,
      warnings: [`batch: ${inFlightWorkers} worker(s) from a prior batch are still running`],
    };
  }

  const target = observation.servers.find((server) => server.hostname === request.target);
  if (target === undefined) {
    return {
      launched: 0,
      warnings: [`batch: target ${request.target} is not in the observation`],
    };
  }
  if (!target.hasAdminRights) {
    return { launched: 0, warnings: [`batch: ${target.hostname} is not rooted`] };
  }

  const liveTarget = ns.getServer(target.hostname);
  if (liveSecurityExcess(liveTarget) > config.targeting.maxSecurityRatio) {
    const prep = launchWeakenPrep(ns, observation, target, config);
    if (prep !== undefined && prep.launched > 0) {
      return prep;
    }
  }
  if (
    liveTarget.moneyAvailable <= 0 ||
    liveMoneyRatio(liveTarget) < config.targeting.minMoneyRatio
  ) {
    const prep = launchGrowPrep(ns, observation, target, config);
    if (prep !== undefined && prep.launched > 0) {
      return prep;
    }
  }

  const analyzer = createBatchAnalyzer(ns);
  const warnings: string[] = [];
  // Every rooted host contributes its free RAM to the batch, including the
  // current target: a rooted foreign server can run workers while its money
  // and security are being changed, exactly like home or a purchased server.
  const hosts: {
    hostname: string;
    freeRam: number;
    ram: WorkerRam;
  }[] = [];
  for (const candidate of candidateHosts(observation)) {
    const missing = ensureWorkerFiles(ns, candidate.hostname);
    if (missing.length > 0) {
      warnings.push(`batch: ${candidate.hostname} is missing ${missing.join(", ")}`);
      continue;
    }
    const ram = workerRamOn(ns, candidate.hostname);
    if (ram === undefined) {
      warnings.push(`batch: ${candidate.hostname} has no worker RAM costs`);
      continue;
    }
    const live = ns.getServer(candidate.hostname);
    const freeRam = live.maxRam - live.ramUsed;
    if (!(freeRam > 0)) {
      continue;
    }
    hosts.push({ hostname: candidate.hostname, freeRam, ram });
  }
  if (hosts.length === 0) {
    return {
      launched: 0,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  const planOn = (freeRam: number, workerRam: WorkerRam) =>
    planHwgwBatch({
      target,
      freeRam,
      workerRam,
      safetyMarginMs: config.batching.safetyMarginMs,
      analyzer,
      // Timing and sizing are config-driven (C1): never tightened or loosened
      // by a literal in this module.
      ratioTolerance: config.batching.ratioTolerance,
      stealLimit: config.batching.stealLimit,
    });

  const launchOnHost = (
    host: { hostname: string; freeRam: number },
    plan: ReturnType<typeof planHwgwBatch>,
  ): BatchLaunchOutcome => {
    const launched: number[] = [];
    const launchOne = (script: string, threads: number, delay: number): boolean => {
      if (threads <= 0) {
        return true;
      }
      const pid = ns.exec(script, host.hostname, threads, plan.target, delay);
      if (pid === 0) {
        return false;
      }
      launched.push(pid);
      return true;
    };
    const ok =
      launchOne(HACK_WORKER, plan.threads.hack, plan.delays.hack) &&
      launchOne(WEAKEN_WORKER, plan.threads.weaken1, plan.delays.weaken1) &&
      launchOne(GROW_WORKER, plan.threads.grow, plan.delays.grow) &&
      launchOne(WEAKEN_WORKER, plan.threads.weaken2, plan.delays.weaken2);
    if (!ok) {
      for (const pid of launched) {
        ns.kill(pid);
      }
      return {
        launched: 0,
        plan,
        host: host.hostname,
        warnings: [...warnings, `batch: exec refused on ${host.hostname}`],
      };
    }
    return {
      launched: 1,
      plan,
      host: host.hostname,
      threadRatioError: plan.threadRatioError,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  };

  const printPlan = (plan: ReturnType<typeof planHwgwBatch>, suffix = ""): void => {
    ns.print(
      `[economy] ${plan.reason}; safetyMarginMs=${config.batching.safetyMarginMs} maxBatches=${config.batching.maxBatches}${suffix}`,
    );
  };

  if (hosts.length === 1) {
    const only = hosts[0]!;
    const plan = planOn(only.freeRam, only.ram);
    if (!plan.fits) {
      warnings.push(plan.reason);
      ns.print(`[economy] ${plan.reason}`);
      return {
        launched: 0,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    }
    printPlan(plan);
    return launchOnHost(only, plan);
  }

  // One HWGW thread set may span every host. Plan against the aggregate free
  // RAM first; pack the four legs across all hosts (smallest free RAM first so
  // spare rooted servers are used before home overflows). If the aggregate
  // size has no plan inside ratioTolerance, fall back to the legacy per-host
  // loop so a small host can still run a proto batch.
  const packingOrder = [...hosts].sort(
    (a, b) => a.freeRam - b.freeRam || a.hostname.localeCompare(b.hostname),
  );
  const workerRam = hosts[0]!.ram;
  const totalFreeRam = hosts.reduce((sum, host) => sum + host.freeRam, 0);
  const aggregate = planOn(totalFreeRam, workerRam);
  if (aggregate.fits) {
    printPlan(
      aggregate,
      ` hosts=${packingOrder.map((host) => `${host.hostname}:${host.freeRam.toFixed(2)}GB`).join(",")}`,
    );
    const launched: number[] = [];
    const remaining = new Map(packingOrder.map((host) => [host.hostname, host.freeRam]));
    const usedHosts = new Set<string>();
    const launchLeg = (
      script: string,
      threads: number,
      delay: number,
      ramPerThread: number,
    ): boolean => {
      let left = threads;
      for (const host of packingOrder) {
        if (left <= 0) {
          break;
        }
        const free = remaining.get(host.hostname) ?? 0;
        const capacity = ramPerThread > 0 ? Math.floor(free / ramPerThread) : 0;
        const take = Math.min(left, capacity);
        if (take <= 0) {
          continue;
        }
        const pid = ns.exec(script, host.hostname, take, aggregate.target, delay);
        if (pid === 0) {
          return false;
        }
        launched.push(pid);
        usedHosts.add(host.hostname);
        remaining.set(host.hostname, free - take * ramPerThread);
        left -= take;
      }
      return left <= 0;
    };
    const ok =
      launchLeg(HACK_WORKER, aggregate.threads.hack, aggregate.delays.hack, workerRam.hack) &&
      launchLeg(WEAKEN_WORKER, aggregate.threads.weaken1, aggregate.delays.weaken1, workerRam.weaken) &&
      launchLeg(GROW_WORKER, aggregate.threads.grow, aggregate.delays.grow, workerRam.grow) &&
      launchLeg(WEAKEN_WORKER, aggregate.threads.weaken2, aggregate.delays.weaken2, workerRam.weaken);
    if (!ok) {
      for (const pid of launched) {
        ns.kill(pid);
      }
      return {
        launched: 0,
        plan: aggregate,
        host: packingOrder[0]!.hostname,
        warnings: [...warnings, "batch: exec refused on a worker host"],
      };
    }
    const primaryHost =
      packingOrder.find((host) => usedHosts.has(host.hostname))?.hostname ??
      packingOrder[0]!.hostname;
    return {
      launched: 1,
      plan: aggregate,
      host: primaryHost,
      threadRatioError: aggregate.threadRatioError,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  const fallbackOrder = [...hosts].sort(
    (a, b) => b.freeRam - a.freeRam || a.hostname.localeCompare(b.hostname),
  );
  for (const host of fallbackOrder) {
    const plan = planOn(host.freeRam, host.ram);
    if (!plan.fits) {
      warnings.push(plan.reason);
      ns.print(`[economy] ${plan.reason}`);
      continue;
    }
    printPlan(plan);
    return launchOnHost(host, plan);
  }
  return {
    launched: 0,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/** The economy's `BatchLauncher` for the action executor. */
export function createBatchLauncher(ns: NsPort, config: Config): BatchLauncher {
  return (request: BatchLaunchRequest, context: BatchLaunchContext): BatchLaunchResult =>
    launchHwgwBatch(ns, config, request, context.observation);
}
