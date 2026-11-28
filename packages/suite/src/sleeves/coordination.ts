/**
 * The main → worker coordination signal (spec § 4.3): pure, no `ns`.
 *
 * `buildCoordination` runs in `main.ts` every tick and copies `savingFor`,
 * derives the rep-target factions from the progression planner's own exports
 * (`evaluateNextAugmentation`, `detectInvites`, `nextRepGoal`), and names the
 * faction this tick's decision puts the player on. `readCoordination` runs in
 * the worker over the raw `/data/status.json` text.
 *
 * This module is imported by `main.ts`, so it must never reference
 * `ns.sleeve`, `ns.bladeburner` or `ns.gang` (spec § 4.4).
 */
import type { Config } from "../config/types.ts";
import type { Decision, Ledger, Observation } from "../orchestrator/types.ts";
import { detectInvites, evaluateNextAugmentation, nextRepGoal } from "../progression/index.ts";
import type { SleevesCoordination, SleevesRepFaction } from "./types.ts";

const MS_PER_SECOND = 1000;

/**
 * Member factions with an unmet rep goal, in planner order: the planner's
 * `needs-rep` faction first, then every invited faction (config priority,
 * then name) whose next rep goal is not yet met. De-duplicated, first wins.
 */
export function buildRepFactions(
  observation: Observation,
  config: Config,
  ledger: Ledger,
): SleevesRepFaction[] {
  const entries: SleevesRepFaction[] = [];
  const evaluation = evaluateNextAugmentation(observation, config, ledger);
  if (evaluation.state === "needs-rep" && evaluation.faction !== null) {
    entries.push({
      faction: evaluation.faction.name,
      targetRep: evaluation.augmentation?.repRequirement ?? 0,
      currentRep: evaluation.faction.rep,
      augmentation: evaluation.name,
    });
  }
  const owned = new Set([
    ...observation.ownedAugmentations,
    ...ledger.augmentations.map((augmentation) => augmentation.name),
  ]);
  for (const faction of detectInvites(observation, config).invited) {
    const goal = nextRepGoal(faction, observation, config, owned);
    if (goal !== undefined && goal.current < goal.target) {
      entries.push({
        faction: goal.faction,
        targetRep: goal.target,
        currentRep: goal.current,
        augmentation: goal.augmentation ?? null,
      });
    }
  }
  const members = new Set(
    observation.factions.filter((faction) => faction.isMember).map((faction) => faction.name),
  );
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (!members.has(entry.faction) || seen.has(entry.faction)) {
      return false;
    }
    seen.add(entry.faction);
    return true;
  });
}

/** The coordination block `main.ts` writes into `/data/status.json` this tick. */
export function buildCoordination(
  observation: Observation,
  config: Config,
  ledger: Ledger,
  decision: Decision,
): SleevesCoordination {
  const work = decision.actions.find((action) => action.type === "workForFaction");
  return {
    at: observation.now,
    savingFor:
      decision.savingFor === undefined || decision.savingFor === null
        ? null
        : { name: decision.savingFor.name, price: decision.savingFor.price },
    repFactions: buildRepFactions(observation, config, ledger),
    playerFaction: work?.type === "workForFaction" ? work.faction : null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRepFaction(value: unknown): SleevesRepFaction | null {
  if (
    !isRecord(value) ||
    typeof value["faction"] !== "string" ||
    typeof value["targetRep"] !== "number" ||
    typeof value["currentRep"] !== "number" ||
    !(value["augmentation"] === null || typeof value["augmentation"] === "string")
  ) {
    return null;
  }
  return {
    faction: value["faction"],
    targetRep: value["targetRep"],
    currentRep: value["currentRep"],
    augmentation: value["augmentation"],
  };
}

function parseCoordination(value: unknown): SleevesCoordination | null {
  if (!isRecord(value) || typeof value["at"] !== "number" || !Number.isFinite(value["at"])) {
    return null;
  }
  const saving = value["savingFor"];
  let savingFor: SleevesCoordination["savingFor"];
  if (saving === null) {
    savingFor = null;
  } else if (
    isRecord(saving) &&
    typeof saving["name"] === "string" &&
    typeof saving["price"] === "number"
  ) {
    savingFor = { name: saving["name"], price: saving["price"] };
  } else {
    return null;
  }
  const rawFactions = value["repFactions"];
  if (!Array.isArray(rawFactions)) {
    return null;
  }
  const repFactions: SleevesRepFaction[] = [];
  for (const entry of rawFactions) {
    const parsed = parseRepFaction(entry);
    if (parsed === null) {
      return null;
    }
    repFactions.push(parsed);
  }
  const playerFaction = value["playerFaction"];
  if (!(playerFaction === null || typeof playerFaction === "string")) {
    return null;
  }
  return { at: value["at"], savingFor, repFactions, playerFaction };
}

/**
 * Parse `coordination` out of the raw `/data/status.json` text. Extra fields
 * are ignored. `null` (with `why`) when the file is missing, unparseable, has
 * no or a malformed `coordination`, or the block is older than `maxAgeSec`.
 */
export function readCoordination(
  statusText: string | null,
  now: number,
  maxAgeSec: number,
): { coordination: SleevesCoordination | null; why: string | null } {
  if (statusText === null || statusText === "") {
    return { coordination: null, why: "status file missing" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(statusText);
  } catch {
    return { coordination: null, why: "status file unparseable" };
  }
  if (!isRecord(parsed) || parsed["coordination"] === undefined) {
    return { coordination: null, why: "no coordination in status file" };
  }
  const coordination = parseCoordination(parsed["coordination"]);
  if (coordination === null) {
    return { coordination: null, why: "malformed coordination in status file" };
  }
  const ageSec = (now - coordination.at) / MS_PER_SECOND;
  if (ageSec > maxAgeSec) {
    return {
      coordination: null,
      why: `coordination stale (age ${Math.round(ageSec)}s > ${maxAgeSec}s)`,
    };
  }
  return { coordination, why: null };
}
