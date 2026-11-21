/**
 * Rooting: acquire port-opening programs cheapest-first within a money budget,
 * open them, then nuke.
 *
 * The only configured money floor in this milestone is the spending reserve,
 * so the rooting budget is `balance - effectiveReserve(config)`. A program
 * that does not fit the remaining budget is not planned; the plan never
 * exceeds the budget it was given. Opening is free once a program is owned.
 *
 * Port programs are listed cheapest-first (the canonical order happens to be
 * the same). The plan is pure; `rootWithPlan` performs the game writes.
 */

import type { Config } from "../config/types.ts";
import { effectiveReserve, evaluateSpend } from "../orchestrator/budget.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import type { ServerObservation } from "../orchestrator/types.ts";

export type PortAction = "brutessh" | "ftpcrack" | "relaysmtp" | "httpworm" | "sqlinject";

export interface PortProgram {
  readonly program: string;
  readonly price: number;
  readonly action: PortAction;
}

function portProgram(program: string, price: number, action: PortAction): PortProgram {
  return { program, price, action };
}

/**
 * v3.0.1 `purchaseTor` price. The TOR router is the darkweb prerequisite and
 * is charged against the same reserve-derived budget as the programs.
 */
const DARKWEB_ACCESS_FEE = 200_000;

/** The five v3.0.1 port openers and their darkweb prices, cheapest first. */
export const PORT_PROGRAMS: readonly PortProgram[] = Object.freeze([
  portProgram("BruteSSH.exe", 500_000, "brutessh"),
  portProgram("FTPCrack.exe", 1_500_000, "ftpcrack"),
  portProgram("relaySMTP.exe", 5_000_000, "relaysmtp"),
  portProgram("HTTPWorm.exe", 30_000_000, "httpworm"),
  portProgram("SQLInject.exe", 250_000_000, "sqlinject"),
]);

/** Money available for port programs after the configured reserve is kept. */
export function portBudget(
  config: Pick<Config, "spending" | "augmentations">,
  balance: number,
): number {
  return Math.max(0, balance - effectiveReserve(config));
}

export interface PortPlan {
  readonly owned: readonly string[];
  /** Programs the caller may still need to acquire, in cheapest-first order. */
  readonly acquisitions: readonly PortProgram[];
  /**
   * Programs the player already owns, cheapest first. Planned acquisitions are
   * reported in `acquisitions`; they never inflate this list.
   */
  readonly openPrograms: readonly string[];
  readonly spent: number;
  readonly budget: number;
}

/**
 * Choose which unowned programs fit the budget. Owned programs are free and
 * always included. A program whose price would push `spent` past `budget` is
 * skipped, not clamped.
 */
export function planPortAcquisition(owned: readonly string[], budget: number): PortPlan {
  const ownedSet = new Set(owned);
  const available = Math.max(0, budget);
  const acquisitions: PortProgram[] = [];
  let spent = 0;
  for (const program of PORT_PROGRAMS) {
    if (ownedSet.has(program.program)) {
      continue;
    }
    if (spent + program.price > available) {
      continue;
    }
    acquisitions.push(program);
    spent += program.price;
  }
  const openPrograms = PORT_PROGRAMS.filter((program) => ownedSet.has(program.program)).map(
    (program) => program.program,
  );
  return {
    owned: [...ownedSet].sort((a, b) => a.localeCompare(b)),
    acquisitions,
    openPrograms,
    spent,
    budget: available,
  };
}

export interface RootingInput {
  readonly target: ServerObservation;
  readonly hackingLevel: number;
  readonly owned: readonly string[];
  readonly budget: number;
  /**
   * The reserve the budget was derived from. `rootWithPlan` re-checks every
   * darkweb spend against live money and this reserve, so a stale plan can
   * never breach the floor. Defaults to zero for pure planning-only callers.
   */
  readonly reserve?: number;
}

export interface RootingPlan {
  readonly target: string;
  /**
   * True only when the ports the player *already* owns cover the requirement.
   * Unowned, merely-affordable acquisitions never inflate this flag.
   */
  readonly canNuke: boolean;
  /**
   * True when buying the missing programs inside `portPlan.budget` would cover
   * the requirement. This is the acquisition feasibility flag, separate from
   * `canNuke`, so callers can never mistake a plan for an already-open target.
   */
  readonly acquirable: boolean;
  /** `canNuke || acquirable`: rooting is possible now or after the planned buys. */
  readonly rootable: boolean;
  readonly portsRequired: number;
  /** Owned openers plus ports already open on the target (never planned buys). */
  readonly portsAvailable: number;
  readonly portPlan: PortPlan;
  /** Reserve the execution path re-checks each spend against. */
  readonly reserve: number;
  readonly reason: string;
}

/** Count the owned port programs, ignoring unknown handles. */
function countOwnedOpeners(owned: readonly string[]): number {
  const set = new Set(owned);
  return PORT_PROGRAMS.filter((program) => set.has(program.program)).length;
}

/**
 * Decide whether the target can be rooted, and with which programs.
 *
 * `canNuke` deliberately excludes unowned acquisitions: a plan that still
 * needs a darkweb purchase is not a rooted server. The purchase path is
 * reported separately through `acquirable`/`portPlan.acquisitions`, and
 * `rootWithPlan` performs the buys before opening ports.
 */
export function planRooting(input: RootingInput): RootingPlan {
  const portPlan = planPortAcquisition(input.owned, input.budget);
  const reserve = Math.max(0, input.reserve ?? 0);
  const required = input.target.numOpenPortsRequired;
  const ownedOpeners = countOwnedOpeners(input.owned);
  // Ports already open on the target count toward the requirement. A program
  // that is neither owned nor affordable is never counted as an opener.
  const available = ownedOpeners + input.target.openPortCount;
  if (input.target.hasAdminRights) {
    return {
      target: input.target.hostname,
      canNuke: true,
      acquirable: false,
      rootable: true,
      portsRequired: required,
      portsAvailable: available,
      portPlan,
      reserve,
      reason: `${input.target.hostname} already has admin rights`,
    };
  }
  const levelOk = input.hackingLevel >= input.target.requiredHackingSkill;
  const canNuke = levelOk && available >= required;
  // An owned opener whose port is already open is one distinct port, not two;
  // planned acquisitions each add a distinct port on top of that floor.
  const distinctWithoutBuys = Math.max(input.target.openPortCount, ownedOpeners);
  const withBuys = Math.min(required, distinctWithoutBuys + portPlan.acquisitions.length);
  const acquirable = levelOk && !canNuke && withBuys >= required;
  const reason = !levelOk
    ? `cannot root ${input.target.hostname}: hacking ${input.hackingLevel} < ${input.target.requiredHackingSkill}`
    : canNuke
      ? `root ${input.target.hostname}: ${available} owned/open port(s) cover ${required} required`
      : acquirable
        ? `root ${input.target.hostname} after buying ${portPlan.acquisitions.length} program(s) for ${portPlan.spent}/${portPlan.budget}: ${available} owned/open port(s) < ${required} required`
        : `cannot root ${input.target.hostname}: ${available} owned/open port(s) < ${required} required within budget ${portPlan.budget}`;
  return {
    target: input.target.hostname,
    canNuke,
    acquirable,
    rootable: canNuke || acquirable,
    portsRequired: required,
    portsAvailable: available,
    portPlan,
    reserve,
    reason,
  };
}

export interface RootingResult {
  readonly target: string;
  readonly opened: readonly string[];
  readonly skipped: readonly string[];
  readonly purchased: readonly string[];
  readonly spent: number;
  readonly nuked: boolean;
  readonly warning?: string;
}

function openProgram(ns: NsPort, program: PortProgram, target: string): boolean {
  switch (program.action) {
    case "brutessh":
      return ns.brutessh(target);
    case "ftpcrack":
      return ns.ftpcrack(target);
    case "relaysmtp":
      return ns.relaysmtp(target);
    case "httpworm":
      return ns.httpworm(target);
    case "sqlinject":
      return ns.sqlinject(target);
  }
}

function parked(
  ns: NsPort,
  plan: RootingPlan,
  opened: readonly string[],
  skipped: readonly string[],
  purchased: readonly string[],
  spent: number,
  warning: string,
): RootingResult {
  ns.print(`[root] ${warning}; budget=${plan.portPlan.budget} spent=${spent}`);
  return {
    target: plan.target,
    opened,
    skipped,
    purchased,
    spent,
    nuked: false,
    warning,
  };
}

/**
 * Acquire only the missing port programs (cheapest first, inside the plan's
 * reserve-derived budget), re-check `fileExists` after every purchase, open the
 * programs that are actually present, and nuke only when the target's live
 * `openPortCount` meets the requirement.
 *
 * If the budget is short or a purchase fails, the target is parked with a
 * warning and neither an opener nor `nuke` is called. A stale plan can never
 * spend past its budget or nuke without the required ports.
 */
export function rootWithPlan(ns: NsPort, plan: RootingPlan): RootingResult {
  if (!plan.rootable) {
    ns.print(`[root] ${plan.reason}; budget=${plan.portPlan.budget}`);
    return {
      target: plan.target,
      opened: [],
      skipped: [],
      purchased: [],
      spent: 0,
      nuked: false,
      warning: plan.reason,
    };
  }

  const opened: string[] = [];
  const skipped: string[] = [];
  const purchased: string[] = [];
  let spent = 0;

  const live = ns.getServer(plan.target);
  const liveOpenPorts = live.openPortCount;
  if (plan.portsRequired === 0 || liveOpenPorts >= plan.portsRequired) {
    const nuked = ns.nuke(plan.target);
    ns.print(
      `[root] ${plan.reason}; opened=0 skipped=0 purchased=0 nuked=${nuked} budget=${plan.portPlan.budget}`,
    );
    return {
      target: plan.target,
      opened,
      skipped,
      purchased,
      spent,
      nuked,
    };
  }

  const ownedNow = PORT_PROGRAMS.filter((program) => ns.fileExists(program.program));
  const ownedNames = new Set(ownedNow.map((program) => program.program));
  // An owned opener whose port is already open is one distinct port, not two.
  // Re-derive the distinct count from the live target and the owned programs
  // instead of summing them (which double-counts overlapping ports).
  const knownPorts = (): number =>
    Math.min(plan.portsRequired, Math.max(liveOpenPorts, ownedNames.size));

  if (knownPorts() < plan.portsRequired) {
    // The TOR router is the darkweb prerequisite. It is a real spend, so it is
    // charged against the same reserve-derived budget as the programs: check
    // it *before* calling into the game so a shortfall parks without spending.
    let remaining = Math.max(0, plan.portPlan.budget);
    let liveMoney = ns.getPlayer().money;
    if (remaining < DARKWEB_ACCESS_FEE) {
      return parked(
        ns,
        plan,
        opened,
        skipped,
        purchased,
        spent,
        `park ${plan.target}: TOR access fee ${DARKWEB_ACCESS_FEE} exceeds budget ${remaining}`,
      );
    }
    // Re-check the spend against live money and the configured reserve; the
    // budget is a decision-time projection, live money is the source of truth.
    const torSpend = evaluateSpend({
      label: `${plan.target} TOR router`,
      balance: liveMoney,
      cost: DARKWEB_ACCESS_FEE,
      reserve: plan.reserve,
    });
    if (!torSpend.allowed) {
      return parked(ns, plan, opened, skipped, purchased, spent, torSpend.reason);
    }
    // If TOR is already owned the game returns false; that is not an error, so
    // the purchase is attempted once and program purchases make a real failure
    // visible. A successful purchase is charged against the budget.
    let torBought = false;
    try {
      torBought = ns.singularity.purchaseTor();
    } catch {
      return parked(
        ns,
        plan,
        opened,
        skipped,
        purchased,
        spent,
        `park ${plan.target}: singularity is locked (Source-File 4 required); buy TOR and port programs in the game UI`,
      );
    }
    if (torBought) {
      remaining -= DARKWEB_ACCESS_FEE;
      spent += DARKWEB_ACCESS_FEE;
      liveMoney = torSpend.balanceAfter;
    }
    for (const program of PORT_PROGRAMS) {
      if (knownPorts() >= plan.portsRequired) {
        break;
      }
      if (ownedNames.has(program.program)) {
        continue;
      }
      if (program.price > remaining) {
        return parked(
          ns,
          plan,
          opened,
          skipped,
          purchased,
          spent,
          `park ${plan.target}: cannot buy ${program.program} for ${program.price} within remaining budget ${remaining}`,
        );
      }
      const spend = evaluateSpend({
        label: `${plan.target} ${program.program}`,
        balance: liveMoney,
        cost: program.price,
        reserve: plan.reserve,
      });
      if (!spend.allowed) {
        return parked(ns, plan, opened, skipped, purchased, spent, spend.reason);
      }
      let bought = false;
      try {
        bought = ns.singularity.purchaseProgram(program.program);
      } catch {
        return parked(
          ns,
          plan,
          opened,
          skipped,
          purchased,
          spent,
          `park ${plan.target}: singularity is locked (Source-File 4 required); buy ${program.program} in the game UI`,
        );
      }
      if (!bought || !ns.fileExists(program.program)) {
        return parked(
          ns,
          plan,
          opened,
          skipped,
          purchased,
          spent,
          `park ${plan.target}: purchase of ${program.program} failed`,
        );
      }
      remaining -= program.price;
      spent += program.price;
      liveMoney = spend.balanceAfter;
      purchased.push(program.program);
      ownedNames.add(program.program);
    }
  }

  for (const program of PORT_PROGRAMS) {
    if (!ns.fileExists(program.program)) {
      continue;
    }
    if (openProgram(ns, program, plan.target)) {
      opened.push(program.program);
    } else {
      skipped.push(program.program);
    }
  }

  // Re-derive the port count from the game rather than trusting the count of
  // calls: a program whose port was already open does not add a second port.
  const afterOpening = ns.getServer(plan.target).openPortCount;
  if (afterOpening < plan.portsRequired) {
    return parked(
      ns,
      plan,
      opened,
      skipped,
      purchased,
      spent,
      `park ${plan.target}: ${afterOpening} open port(s) < ${plan.portsRequired} required`,
    );
  }

  const nuked = ns.nuke(plan.target);
  ns.print(
    `[root] ${plan.reason}; opened=${opened.length} skipped=${skipped.length} purchased=${purchased.length} spent=${spent} nuked=${nuked} budget=${plan.portPlan.budget}`,
  );
  return { target: plan.target, opened, skipped, purchased, spent, nuked };
}
