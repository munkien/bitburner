import type { Config } from "../config/types.ts";
import type { NsPort } from "./ns.ts";
import { effectiveReserve, evaluateSpend } from "./budget.ts";
import { planRooting, portBudget, rootWithPlan } from "../economy/rooting.ts";
import {
  DEFAULT_BITNODE,
  classifyDonationRefusal,
  clearDonationRefusal,
  persistLedger,
  recordAugmentationPurchase,
  recordDonationRefusal,
  recordMilestone,
} from "./ledger.ts";
import { PROGRESSION_GAME_CONSTANTS } from "../progression/gameConstants.ts";
import { completeBitnode, destroyWorldDaemon } from "../completion/worldDaemon.ts";
import { ensureCampaignNode } from "../campaign/ledger.ts";
import { purchaseHomeRam, purchaseNextCloudServer } from "../economy/purchasing.ts";
import { ensureHacknetWorker, type HacknetLaunchResult } from "../hacknet/launch.ts";
import { ensureStocksWorker, type StocksLaunchResult } from "../stocks/launch.ts";
import { ensureContractsWorker, type ContractsLaunchResult } from "../contracts/launch.ts";
import { ensureBackdoorWorker, type BackdoorLaunchResult } from "../backdoor/launch.ts";
import { ensureSleevesWorker, type SleevesLaunchResult } from "../sleeves/launch.ts";
import { ensureGangWorker, type GangLaunchResult } from "../gang/launch.ts";
import { ensureCorporationWorker, type CorporationLaunchResult } from "../corporation/launch.ts";
import { ensureBladeburnerWorker, type BladeburnerLaunchResult } from "../bladeburner/launch.ts";
import { installLedgerFirst } from "../progression/augmentations.ts";
import type {
  Action,
  ActionResult,
  BatchLaunchRequest,
  BatchLaunchResult,
  Decision,
  DonationRefusalSnapshot,
  Observation,
  OrchestratorEvent,
} from "./types.ts";
import type { Ledger } from "./types.ts";

export interface BatchLaunchContext {
  readonly ns: NsPort;
  readonly config: Config;
  readonly observation: Observation;
  readonly now: number;
}

export type BatchLauncher = (
  request: BatchLaunchRequest,
  context: BatchLaunchContext,
) => Promise<BatchLaunchResult> | BatchLaunchResult;

/** Result of persisting the completion ledger before the irreversible destroy. */
export interface DestroyCommitResult {
  readonly ledger: Ledger;
  readonly ok: boolean;
}

export interface DestroyContext {
  readonly ns: NsPort;
  readonly observation: Observation;
  readonly now: number;
  /**
   * Persist the completion ledger (`world_daemon_destroyed` + `completeBitnode`)
   * before the irreversible game call. v3.0.1 `destroyW0r1dD43m0n` returns
   * `void` and resets the run, so there is no post-call write to rely on. The
   * callback is idempotent: a second call returns the same result and writes
   * nothing, so the executor can safely ensure completion exactly once.
   */
  readonly commit: () => DestroyCommitResult;
  /** Campaign order used for the next BitNode (defaults to BN1-12). */
  readonly sequence?: readonly number[];
}

/**
 * Result of the final hack. A hook that returns nothing is taken to have
 * destroyed the target; `destroyed: false` parks the phase without a
 * completion write.
 */
export interface DestroyOutcome {
  readonly destroyed: boolean;
  readonly reason: string;
}

/** A hook the completion module may replace (e.g. to simulate the final hack). */
export type DestroyWorldDaemon = (
  target: string,
  context: DestroyContext,
) => Promise<DestroyOutcome | void> | DestroyOutcome | void;

export interface ActionExecutorOptions {
  readonly config: Config;
  /** Supplied by the economy module; a run without it must not pretend to hack. */
  readonly batchLauncher?: BatchLauncher;
  readonly destroyWorldDaemon?: DestroyWorldDaemon;
}

export interface ActionContext {
  readonly observation: Observation;
  readonly ledger: Ledger;
  readonly now: number;
}

/**
 * Running balance for one `execute` call. Starts at the observed balance and
 * is reduced by every successful purchase so a multi-purchase Decision cannot
 * breach the reserve with the sum of its actions.
 */
interface SpendState {
  balance: number;
}

export interface ExecutionResult {
  readonly ledger: Ledger;
  readonly results: readonly ActionResult[];
  readonly warnings: readonly string[];
  readonly events: readonly OrchestratorEvent[];
  /** The stocks worker launch check this tick (absent on a game-reset tick). */
  readonly stocksLaunch?: StocksLaunchResult;
  /** The hacknet worker launch check this tick (absent on a game-reset tick). */
  readonly hacknetLaunch?: HacknetLaunchResult;
  /** The contracts worker launch check this tick (absent on a game-reset tick). */
  readonly contractsLaunch?: ContractsLaunchResult;
  /** The backdoor worker launch check this tick (absent on a game-reset tick). */
  readonly backdoorLaunch?: BackdoorLaunchResult;
  /** The sleeves worker launch check this tick (absent on a game-reset tick). */
  readonly sleevesLaunch?: SleevesLaunchResult;
  /** The gang worker launch check this tick (absent on a game-reset tick). */
  readonly gangLaunch?: GangLaunchResult;
  /** The corporation worker launch check this tick (absent on a game-reset tick). */
  readonly corporationLaunch?: CorporationLaunchResult;
  /** The Bladeburner worker launch check this tick (absent on a game-reset tick). */
  readonly bladeburnerLaunch?: BladeburnerLaunchResult;
}

export interface ActionExecutor {
  execute(decision: Decision, context: ActionContext): Promise<ExecutionResult>;
}

function result(
  action: Action["type"],
  ok: boolean,
  detail: string,
  warning?: string,
): ActionResult {
  return warning === undefined ? { action, ok, detail } : { action, ok, detail, warning };
}

/**
 * Read the live wallet as close to a spend as possible. Module workers share
 * the same wallet, so a pre-tick observation can be stale; an unreadable
 * wallet keeps the caller's known balance instead of fabricating zero.
 */
function liveWallet(ns: Pick<NsPort, "getPlayer">, fallback: number): number {
  try {
    const money = ns.getPlayer().money;
    if (Number.isFinite(money)) {
      return money;
    }
  } catch {
    // Keep the caller's fallback.
  }
  return fallback;
}

/**
 * Read the donation preconditions as close to the refusal as possible. The
 * tick observation may predate another module spending the wallet, so live
 * reads distinguish a transient money/favor/membership refusal from a
 * permanent game-rule refusal. Any read failure keeps the observed value.
 */
function liveDonationSnapshot(
  ns: NsPort,
  observation: Observation,
  factionName: string,
  amount: number,
): DonationRefusalSnapshot & { readonly liveReadsComplete: boolean } {
  const observedFaction = observation.factions.find((candidate) => candidate.name === factionName);
  let isMember = observedFaction?.isMember ?? false;
  let favor = observedFaction?.favor ?? 0;
  let favorRequired = observation.favorToDonate ?? PROGRESSION_GAME_CONSTANTS.baseFavorToDonate;
  let money = observation.player.money;
  let liveReadsComplete = true;
  try {
    const player = ns.getPlayer();
    if (typeof player.money === "number" && Number.isFinite(player.money)) {
      money = player.money;
    } else {
      liveReadsComplete = false;
    }
    if (player.factions !== undefined) {
      isMember = player.factions.includes(factionName);
    } else {
      liveReadsComplete = false;
    }
  } catch {
    liveReadsComplete = false;
  }
  try {
    const liveFavor = ns.singularity.getFactionFavor(factionName);
    if (typeof liveFavor === "number" && Number.isFinite(liveFavor)) {
      favor = liveFavor;
    } else {
      liveReadsComplete = false;
    }
  } catch {
    liveReadsComplete = false;
  }
  try {
    const liveRequired = ns.getFavorToDonate();
    if (typeof liveRequired === "number" && Number.isFinite(liveRequired)) {
      favorRequired = liveRequired;
    } else {
      liveReadsComplete = false;
    }
  } catch {
    liveReadsComplete = false;
  }
  return { isMember, favor, favorRequired, money, amount, liveReadsComplete };
}

/**
 * The only module allowed to mutate game state. It takes a `Decision` and
 * executes each action in order. Irreversible actions persist the ledger
 * first and refuse to run when persistence fails.
 */
export function createActionExecutor(ns: NsPort, options: ActionExecutorOptions): ActionExecutor {
  const rootServer = (action: Extract<Action, { type: "rootServer" }>, context: ActionContext) => {
    const target = context.observation.servers.find((server) => server.hostname === action.target);
    if (target === undefined) {
      const warning = `root ${action.target}: target is not in the observation`;
      return result(action.type, false, warning, warning);
    }
    // Budgeted rooting owns the whole path: acquire missing darkweb programs
    // inside the reserve-derived budget, open the ports that are actually
    // present, and nuke only when the live port count meets the requirement.
    const plan = planRooting({
      target,
      hackingLevel: context.observation.player.hackingLevel,
      owned: context.observation.player.portOpeners,
      budget: portBudget(options.config, context.observation.player.money),
      reserve: effectiveReserve(options.config),
    });
    const rooting = rootWithPlan(ns, plan);
    return rooting.nuked
      ? result(
          action.type,
          true,
          `rooted ${action.target}: purchased ${rooting.purchased.length}, opened ${rooting.opened.length} port(s), spent ${rooting.spent}`,
        )
      : result(
          action.type,
          false,
          rooting.warning ?? `nuke ${action.target} refused`,
          rooting.warning ??
            `root failed for ${action.target}; the server may need more ports or a higher level`,
        );
  };

  const purchase = (
    action: Extract<Action, { type: "purchaseAugmentation" }>,
    context: ActionContext,
    spendState: SpendState,
  ): { result: ActionResult; ledger: Ledger; event?: OrchestratorEvent } => {
    if (
      context.ledger.augmentations.some((augmentation) => augmentation.name === action.name) ||
      context.observation.ownedAugmentations.includes(action.name)
    ) {
      return {
        result: result(
          action.type,
          false,
          `${action.name} is already recorded or owned`,
          `purchase refused: ${action.name} is already recorded in the ledger or owned in the game`,
        ),
        ledger: context.ledger,
      };
    }
    // The price is part of the action contract, but a malformed action must
    // never reach the purchase call: refuse loudly instead of spending blind.
    if (typeof action.price !== "number") {
      const reason = `refuse ${action.name}: purchase action has no authoritative price`;
      return {
        result: result(action.type, false, reason, reason),
        ledger: context.ledger,
      };
    }
    spendState.balance = liveWallet(ns, spendState.balance);
    const spend = evaluateSpend({
      label: action.name,
      balance: spendState.balance,
      cost: action.price,
      reserve: effectiveReserve(options.config),
    });
    if (!spend.allowed) {
      return {
        result: result(action.type, false, spend.reason, spend.reason),
        ledger: context.ledger,
      };
    }
    const bought = ns.singularity.purchaseAugmentation(action.faction, action.name);
    if (!bought) {
      return {
        result: result(
          action.type,
          false,
          `purchase of ${action.name} refused`,
          `purchase ${action.name} from ${action.faction} was refused by the game`,
        ),
        ledger: context.ledger,
      };
    }
    spendState.balance = liveWallet(ns, spend.balanceAfter);
    const ledger = recordAugmentationPurchase(
      context.ledger,
      action.name,
      action.faction,
      context.now,
    );
    const persisted = persistLedger(ns, ledger);
    return {
      result: persisted
        ? result(action.type, true, `purchased ${action.name} from ${action.faction}`)
        : result(
            action.type,
            true,
            `purchased ${action.name} from ${action.faction}`,
            "purchase succeeded but the ledger write failed; the next tick reconciles from the game",
          ),
      ledger,
      event: { type: "augmentationPurchased", name: action.name, at: context.now },
    };
  };

  const install = (
    action: Extract<Action, { type: "installAugmentations" }>,
    context: ActionContext,
  ): { result: ActionResult; ledger: Ledger; events: readonly OrchestratorEvent[] } => {
    const outcome = installLedgerFirst(
      ns,
      context.observation,
      context.ledger,
      action.names,
      context.now,
    );
    if (!outcome.ok) {
      return {
        result: result(action.type, false, outcome.reason, outcome.reason),
        ledger: context.ledger,
        events: [],
      };
    }
    return {
      result: result(action.type, true, `installed ${outcome.names.length} augmentation(s)`),
      ledger: outcome.ledger,
      events: [{ type: "augmentationInstalled", names: outcome.names, at: context.now }],
    };
  };

  const destroy = async (
    action: Extract<Action, { type: "hackWorldDaemon" }>,
    context: ActionContext,
  ): Promise<{ result: ActionResult; ledger: Ledger; events: readonly OrchestratorEvent[] }> => {
    const engaged = recordMilestone(context.ledger, "world_daemon_engaged", context.now);
    if (!persistLedger(ns, engaged)) {
      return {
        result: result(
          action.type,
          false,
          "ledger write failed before the final hack",
          "refusing to destroy the BitNode without a durable ledger write",
        ),
        ledger: context.ledger,
        events: [],
      };
    }
    const hook = options.destroyWorldDaemon ?? destroyWorldDaemon;
    let committed: DestroyCommitResult | undefined;
    const commit = (): DestroyCommitResult => {
      if (committed !== undefined) {
        return committed;
      }
      const destroyedMark = recordMilestone(engaged, "world_daemon_destroyed", context.now);
      const node = context.observation.bitnode?.node ?? Number(DEFAULT_BITNODE);
      const completed = completeBitnode(
        destroyedMark,
        context.now,
        node,
        options.config.campaign.sequence,
        options.config.campaign.autoAdvance,
      );
      committed = { ledger: completed, ok: persistLedger(ns, completed) };
      return committed;
    };
    const outcome = await hook(action.target, {
      ns,
      observation: context.observation,
      now: context.now,
      commit,
      sequence: options.config.campaign.sequence,
    });
    // Never expose a completion state that was not persisted. `commit()` mutates
    // the in-memory ledger before it writes, so a failed write leaves
    // `committed.ledger` "complete" while disk is still "in_progress" and the
    // game call never happened. The pre-commit `engaged` ledger is the only
    // state that matches disk after a failed completion write.
    const persistedLedger = committed?.ok === true ? committed.ledger : engaged;
    if (outcome !== undefined && !outcome.destroyed) {
      return {
        result: result(action.type, false, outcome.reason, `worlddaemon: ${outcome.reason}`),
        ledger: persistedLedger,
        events: [],
      };
    }
    // The game boundary commits inside the hook before calling the void API. A
    // custom hook that only signals success still gets exactly one completion
    // write here; `commit` is idempotent, so the real path does not write twice.
    const completion = commit();
    if (!completion.ok) {
      return {
        result: result(
          action.type,
          false,
          "the completion ledger could not be persisted after the final destruction",
          "not recording a BitNode completion that is not durable",
        ),
        ledger: persistedLedger,
        events: [],
      };
    }
    return {
      result: result(action.type, true, `destroyed ${action.target}`),
      ledger: completion.ledger,
      events: [
        { type: "worldDaemonDestroyed", target: action.target, at: context.now },
        {
          type: "bitnodeCompleted",
          bitnode: String(context.observation.bitnode?.node ?? Number(DEFAULT_BITNODE)),
          at: context.now,
        },
      ],
    };
  };

  const executeOne = async (
    action: Action,
    context: ActionContext,
    phase: Decision["phase"],
    spendState: SpendState,
  ): Promise<{
    result: ActionResult;
    ledger: Ledger;
    events: readonly OrchestratorEvent[];
  }> => {
    switch (action.type) {
      case "rootServer":
        return { result: rootServer(action, context), ledger: context.ledger, events: [] };
      case "runBatches": {
        if (options.batchLauncher === undefined) {
          throw new Error(
            "ActionExecutor: runBatches has no batch launcher; the economy module is not wired",
          );
        }
        const launched = await options.batchLauncher(
          { target: action.target, phase, reason: action.reason },
          {
            ns,
            config: options.config,
            observation: context.observation,
            now: context.now,
          },
        );
        const warning = launched.warnings === undefined ? undefined : launched.warnings.join("; ");
        return {
          result: result(
            action.type,
            true,
            `launched ${launched.launched} batch(es) against ${action.target}`,
            warning,
          ),
          ledger: context.ledger,
          events: [],
        };
      }
      case "joinFaction": {
        const joined = ns.singularity.joinFaction(action.faction);
        return {
          result: joined
            ? result(action.type, true, `joined ${action.faction}`)
            : result(
                action.type,
                false,
                `join ${action.faction} refused`,
                `joinFaction(${action.faction}) returned false`,
              ),
          ledger: context.ledger,
          events: [],
        };
      }
      case "workForFaction": {
        const current = context.observation.player.currentWork;
        if (
          current?.type === "FACTION" &&
          current.factionName === action.faction &&
          current.factionWorkType === action.workType
        ) {
          return {
            result: result(action.type, true, `already working for ${action.faction}`),
            ledger: context.ledger,
            events: [],
          };
        }
        const working = ns.singularity.workForFaction(action.faction, action.workType);
        return {
          result: working
            ? result(action.type, true, `working for ${action.faction}`)
            : result(
                action.type,
                false,
                `work for ${action.faction} refused`,
                `workForFaction(${action.faction}) returned false`,
              ),
          ledger: context.ledger,
          events: [],
        };
      }
      case "commitCrime": {
        const current = context.observation.player.currentWork;
        if (current?.type === "CRIME" && current.crimeType === action.crime) {
          return {
            result: result(action.type, true, `already committing ${action.crime}`),
            ledger: context.ledger,
            events: [],
          };
        }
        const time = ns.singularity.commitCrime(action.crime);
        return {
          result: result(action.type, true, `committing ${action.crime} (${time} ms)`),
          ledger: context.ledger,
          events: [],
        };
      }
      case "stopAction": {
        const stopped = ns.singularity.stopAction();
        return {
          result: stopped
            ? result(action.type, true, action.reason)
            : result(action.type, false, "stopAction refused", "stopAction returned false"),
          ledger: context.ledger,
          events: [],
        };
      }
      case "donateToFaction": {
        spendState.balance = liveWallet(ns, spendState.balance);
        const liveBalance = spendState.balance;
        const spend = evaluateSpend({
          label: `donation to ${action.faction}`,
          balance: liveBalance,
          cost: action.amount,
          reserve: effectiveReserve(options.config),
        });
        let donated = false;
        const localMoneyRefusal = !spend.allowed && liveBalance < action.amount;
        if (!spend.allowed) {
          // A live balance below the donation amount would be refused by the
          // game itself. Record the state-dependent refusal without risking a
          // spend; any other local gate refusal (e.g. the reserve) returns now.
          if (!localMoneyRefusal) {
            return {
              result: result(action.type, false, spend.reason, spend.reason),
              ledger: context.ledger,
              events: [],
            };
          }
        } else {
          donated = ns.singularity.donateToFaction(action.faction, action.amount);
        }
        const node = context.observation.bitnode?.node ?? Number(DEFAULT_BITNODE);
        if (!donated) {
          const liveSnapshot = liveDonationSnapshot(
            ns,
            context.observation,
            action.faction,
            action.amount,
          );
          const snapshot = localMoneyRefusal
            ? { ...liveSnapshot, money: liveBalance }
            : liveSnapshot;
          const classification = localMoneyRefusal
            ? ({ kind: "state", reason: "money" } as const)
            : classifyDonationRefusal(snapshot, {
                liveReadsComplete: snapshot.liveReadsComplete,
              });
          const refused = recordDonationRefusal(context.ledger, {
            faction: action.faction,
            node,
            at: context.now,
            ...snapshot,
            ...(localMoneyRefusal ? { classification } : {}),
          });
          const persisted = persistLedger(ns, refused);
          const retry =
            classification.kind === "permanent"
              ? "permanent game-rule refusal for this BitNode"
              : `state-dependent refusal (${classification.reason}); retrying after state change or cooldown`;
          const warning = `donateToFaction(${action.faction}, ${action.amount}) was refused by the game (${retry}); falling back to faction work${persisted ? "" : "; refusal ledger write failed"}`;
          return {
            result: result(action.type, false, warning, warning),
            ledger: refused,
            events: [],
          };
        }
        spendState.balance = liveWallet(ns, spend.balanceAfter);
        const cleared = clearDonationRefusal(context.ledger, action.faction, node);
        let ledger = context.ledger;
        let clearWarning: string | undefined;
        if (cleared !== context.ledger) {
          ledger = cleared;
          if (!persistLedger(ns, cleared)) {
            clearWarning =
              "donation succeeded but the donated-refusal ledger write failed; continuing with the in-memory ledger";
          }
        }
        return {
          result: result(
            action.type,
            true,
            `donated ${action.amount} to ${action.faction} for ${action.targetRep} reputation`,
            clearWarning,
          ),
          ledger,
          events: [],
        };
      }
      case "purchaseAugmentation": {
        const outcome = purchase(action, context, spendState);
        return {
          result: outcome.result,
          ledger: outcome.ledger,
          events: outcome.event === undefined ? [] : [outcome.event],
        };
      }
      case "installAugmentations": {
        const outcome = install(action, context);
        return { result: outcome.result, ledger: outcome.ledger, events: outcome.events };
      }
      case "hackWorldDaemon":
        return destroy(action, context);
      case "upgradeCapacity": {
        // Both purchase paths re-derive balance, cost and count from the game
        // and refuse through the single budget function; a refusal is normal.
        const home = purchaseHomeRam(ns, options.config);
        const cloud = purchaseNextCloudServer(ns, options.config);
        const warnings: string[] = [];
        if (home.plan.allowed && !home.ok) {
          warnings.push(
            `home RAM upgrade failed after budget allowed it: ${home.plan.reason}`,
          );
        }
        if (cloud.plan.allowed && !cloud.ok) {
          warnings.push(
            `cloud server purchase failed after budget allowed ${cloud.plan.hostname ?? "next"} ${String(cloud.plan.targetRam ?? "")}GB for ${cloud.plan.cost}: ${cloud.plan.reason}`,
          );
        }
        return {
          result: result(
            action.type,
            !(home.plan.allowed && !home.ok) && !(cloud.plan.allowed && !cloud.ok),
            `home RAM ${home.ok ? "upgraded" : "unchanged"}; cloud server ${cloud.ok ? `bought ${cloud.plan.hostname ?? ""} ${String(cloud.plan.targetRam ?? "")}GB` : "unchanged"}`,
            warnings.length > 0 ? warnings.join("; ") : undefined,
          ),
          ledger: context.ledger,
          events: [],
        };
      }
      case "purchaseCloudServer": {
        const cloud = purchaseNextCloudServer(ns, options.config);
        const refusedByGame = cloud.plan.allowed && !cloud.ok;
        const warning = refusedByGame
          ? `cloud server purchase failed after budget allowed ${cloud.plan.hostname ?? "next"} ${String(cloud.plan.targetRam ?? "")}GB for ${cloud.plan.cost}: ${cloud.plan.reason}`
          : undefined;
        return {
          result: result(
            action.type,
            !refusedByGame,
            cloud.ok
              ? `cloud server bought ${cloud.plan.hostname ?? ""} ${String(cloud.plan.targetRam ?? "")}GB`
              : `cloud server unchanged: ${cloud.plan.reason}`,
            warning,
          ),
          ledger: context.ledger,
          events: [],
        };
      }
      case "idle":
        return {
          result: result(action.type, true, action.reason),
          ledger: context.ledger,
          events: [],
        };
    }
  };

  return {
    async execute(decision, context) {
      const campaignNode = context.observation.bitnode?.node ?? Number(DEFAULT_BITNODE);
      let ledger = ensureCampaignNode(context.ledger, campaignNode, context.now);
      if (ledger !== context.ledger) {
        persistLedger(ns, ledger);
      }
      const results: ActionResult[] = [];
      const warnings: string[] = [];
      const events: OrchestratorEvent[] = [];
      const spendState: SpendState = { balance: context.observation.player.money };

      for (const action of decision.actions) {
        const outcome = await executeOne(
          action,
          { ...context, ledger },
          decision.phase,
          spendState,
        );
        ledger = outcome.ledger;
        results.push(outcome.result);
        events.push(...outcome.events);
        if (outcome.result.warning !== undefined) {
          warnings.push(outcome.result.warning);
        }
      }

      // The contracts worker is a separate script (spec § 4.3): main only
      // checks once per tick that it is running and starts it when home RAM
      // allows. It spends no money, so it runs last. A tick that installed
      // augmentations or destroyed the BitNode has reset the game, which kills
      // every script, so there is nothing to launch into.
      const resetThisTick = decision.actions.some(
        (action) => action.type === "installAugmentations" || action.type === "hackWorldDaemon",
      );
      // Always-on module workers are launched first, following the previous
      // stocks/Hacknet/contracts ordering; every launch is skipped on a reset
      // tick because the game will kill every script.
      const stocksLaunch = resetThisTick ? undefined : ensureStocksWorker(ns, options.config);
      const hacknetLaunch = resetThisTick ? undefined : ensureHacknetWorker(ns, options.config);
      const contractsLaunch = resetThisTick ? undefined : ensureContractsWorker(ns, options.config);
      // The sleeves worker follows the same rule (spec § 4.2, § 14.7): checked
      // right after contracts, never on a reset tick. Without sleeve access
      // the launcher makes no sleeve call and never execs the worker.
      const sleevesLaunch = resetThisTick ? undefined : ensureSleevesWorker(ns, options.config);
      // Gang follows the same reset rule, right after sleeves; without SF2/BN2
      // the launcher returns unavailable and never execs the worker.
      const gangLaunch = resetThisTick ? undefined : ensureGangWorker(ns, options.config);
      const corporationLaunch = resetThisTick
        ? undefined
        : ensureCorporationWorker(ns, options.config);
      const bladeburnerLaunch = resetThisTick
        ? undefined
        : ensureBladeburnerWorker(ns, options.config);
      const backdoorLaunch = resetThisTick ? undefined : ensureBackdoorWorker(ns, options.config);
      return {
        ledger,
        results,
        warnings,
        events,
        ...(stocksLaunch === undefined ? {} : { stocksLaunch }),
        ...(hacknetLaunch === undefined ? {} : { hacknetLaunch }),
        ...(contractsLaunch === undefined ? {} : { contractsLaunch }),
        ...(sleevesLaunch === undefined ? {} : { sleevesLaunch }),
        ...(gangLaunch === undefined ? {} : { gangLaunch }),
        ...(corporationLaunch === undefined ? {} : { corporationLaunch }),
        ...(bladeburnerLaunch === undefined ? {} : { bladeburnerLaunch }),
        ...(backdoorLaunch === undefined ? {} : { backdoorLaunch }),
      };
    },
  };
}
