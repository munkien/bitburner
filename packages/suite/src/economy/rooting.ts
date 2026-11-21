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

import type { Config } from "bitburner4-config-schema";
import { effectiveReserve } from "../orchestrator/budget";
import type { NsPort } from "../orchestrator/ns";
import type { ServerObservation } from "../orchestrator/types";

export type PortAction = "brutessh" | "ftpcrack" | "relaysmtp" | "httpworm" | "sqlinject";

export interface PortProgram {
  readonly program: string;
  readonly price: number;
  readonly action: PortAction;
}

function portProgram(program: string, price: number, action: PortAction): PortProgram {
  return { program, price, action };
}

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
  /** Owned plus affordable two-be-acquired programs, cheapest first. */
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
  const openPrograms = PORT_PROGRAMS.filter(
    (program) => ownedSet.has(program.program) || acquisitions.includes(program),
  ).map((program) => program.program);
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
}

export interface RootingPlan {
  readonly target: string;
  readonly canNuke: boolean;
  readonly portsRequired: number;
  readonly portsAvailable: number;
  readonly portPlan: PortPlan;
  readonly reason: string;
}

/** Decide whether the target can be rooted, and with which programs. */
export function planRooting(input: RootingInput): RootingPlan {
  const portPlan = planPortAcquisition(input.owned, input.budget);
  const required = input.target.numOpenPortsRequired;
  const available = portPlan.openPrograms.length;
  if (input.target.hasAdminRights) {
    return {
      target: input.target.hostname,
      canNuke: true,
      portsRequired: required,
      portsAvailable: available,
      portPlan,
      reason: `${input.target.hostname} already has admin rights`,
    };
  }
  const levelOk = input.hackingLevel >= input.target.requiredHackingSkill;
  const canNuke = levelOk && available >= required;
  const reason = levelOk
    ? available >= required
      ? `root ${input.target.hostname}: ${available} port program(s) cover ${required} required, spending ${portPlan.spent}/${portPlan.budget}`
      : `cannot root ${input.target.hostname}: ${available} port program(s) < ${required} required within budget ${portPlan.budget}`
    : `cannot root ${input.target.hostname}: hacking ${input.hackingLevel} < ${input.target.requiredHackingSkill}`;
  return {
    target: input.target.hostname,
    canNuke,
    portsRequired: required,
    portsAvailable: available,
    portPlan,
    reason,
  };
}

export interface RootingResult {
  readonly target: string;
  readonly opened: readonly string[];
  readonly skipped: readonly string[];
  readonly nuked: boolean;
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

/**
 * Open the planned programs in cheapest order and nuke. Programs that are
 * planned but not actually present on home are reported as skipped rather than
 * silently ignored; nuke is still attempted and its real result is returned.
 */
export function rootWithPlan(ns: NsPort, plan: RootingPlan): RootingResult {
  if (!plan.canNuke) {
    ns.print(`[root] ${plan.reason}; budget=${plan.portPlan.budget}`);
    return { target: plan.target, opened: [], skipped: [], nuked: false };
  }
  if (plan.portsRequired === 0) {
    const nuked = ns.nuke(plan.target);
    ns.print(`[root] ${plan.reason}; opened=0 skipped=0 nuked=${nuked}`);
    return { target: plan.target, opened: [], skipped: [], nuked };
  }
  const opened: string[] = [];
  const skipped: string[] = [];
  for (const name of plan.portPlan.openPrograms) {
    const program = PORT_PROGRAMS.find((candidate) => candidate.program === name);
    if (program === undefined) {
      continue;
    }
    if (!ns.fileExists(program.program)) {
      skipped.push(program.program);
      continue;
    }
    if (openProgram(ns, program, plan.target)) {
      opened.push(program.program);
    } else {
      skipped.push(program.program);
    }
  }
  const nuked = ns.nuke(plan.target);
  ns.print(
    `[root] ${plan.reason}; opened=${opened.length} skipped=${skipped.length} nuked=${nuked} budget=${plan.portPlan.budget}`,
  );
  return { target: plan.target, opened, skipped, nuked };
}
