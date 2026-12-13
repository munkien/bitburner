/**
 * The only reader of `ns.sleeve`, `ns.bladeburner` and `ns.gang` (spec § 4.1).
 *
 * `observeSleeves` never throws:
 *
 * - no Sleeve API access (by `getResetInfo`, or `getNumSleeves` throwing the
 *   access error) yields `{ unavailable: reason }`; any other failed global
 *   read (`getResetInfo`, `getPlayer`, `getNumSleeves`) is transient and
 *   yields `{ failed: reason }`; either way no further sleeve call is made;
 * - a throwing `inGang`/`getGangInformation` sets `gangReadError` (gang
 *   faction unknown), so callers fail safe instead of trusting `null`;
 * - a failed per-sleeve read (`getTask`, `getSleeve`) marks that sleeve
 *   `{ readError }`;
 * - an optional read (`getSleevePurchasableAugs`, `getMemoryUpgradeCost`,
 *   `getSleeveCost`, Bladeburner counts) that throws becomes
 *   `null` (unknown), never a fabricated value.
 *
 * The Covenant cost reads are made only in BitNode 10 with The Covenant
 * joined, the only place the Covenant buys can happen (spec § 7.5).
 */
import { taskKey } from "./tasks.ts";
import type {
  AugmentPair,
  BladeburnerContractName,
  ResetInfoView,
  SleeveObservation,
  SleeveSnapshot,
  SleeveWorkerPort,
} from "./types.ts";
import { GAME_CONSTANTS } from "./types.ts";

/** The memory step the suite buys and prices: one point per Covenant buy (spec § 7.5). */
export const MEMORY_STEP = 1;

/** `canAccessBitNodeFeature(10)`: in BitNode 10, or an active Source-File 10. */
export function sleeveAccess(info: ResetInfoView): boolean {
  return (
    info.currentNode === GAME_CONSTANTS.SLEEVE_BITNODE ||
    (info.ownedSF.get(GAME_CONSTANTS.SLEEVE_BITNODE) ?? 0) > 0
  );
}

/** The spec § 7.1 unavailable reason, naming the BitNode and the SF10 level. */
export function noAccessReason(info: ResetInfoView): string {
  return `no Source-File 10 and not in BitNode 10 (getResetInfo: node=${info.currentNode}, SF10=${info.ownedSF.get(GAME_CONSTANTS.SLEEVE_BITNODE) ?? 0})`;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function tryRead<T>(read: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
}

function readContractCounts(
  ns: SleeveWorkerPort,
): Readonly<Record<BladeburnerContractName, number>> | null {
  const counts = {} as Record<BladeburnerContractName, number>;
  for (const name of GAME_CONSTANTS.BLADEBURNER_CONTRACTS) {
    const read = tryRead(() =>
      ns.bladeburner.getActionCountRemaining(GAME_CONSTANTS.BLADEBURNER_CONTRACT_ACTION_TYPE, name),
    );
    if (!read.ok || !Number.isFinite(read.value)) {
      return null;
    }
    counts[name] = read.value;
  }
  return counts;
}

/**
 * A transient global read failure (`getResetInfo`, `getPlayer`, or a
 * `getNumSleeves` throw that is not the access error): this evaluation is
 * skipped and recorded in `lastError`, but access is not known to be lost, so
 * the worker keeps running (spec § 7.1 allows exit only on lost access).
 */
export interface SleeveObservationFailed {
  readonly at: number;
  readonly failed: string;
}

/** The v3.0.1 access-error text (`NetscriptFunctions/Sleeve.ts` checkSleeveAPIAccess). */
const SLEEVE_ACCESS_ERROR = /do not have access to the Sleeve API/;

/** Read everything one evaluation needs. Never throws. */
export function observeSleeves(
  ns: SleeveWorkerPort,
  now: number,
): SleeveObservation | SleeveObservationFailed {
  const reset = tryRead(() => ns.getResetInfo());
  if (!reset.ok) {
    return { at: now, failed: `getResetInfo failed: ${reset.error}` };
  }
  const info = reset.value;
  if (!sleeveAccess(info)) {
    return { at: now, unavailable: noAccessReason(info) };
  }
  const player = tryRead(() => ns.getPlayer());
  if (!player.ok) {
    return { at: now, failed: `getPlayer failed: ${player.error}` };
  }
  const count = tryRead(() => ns.sleeve.getNumSleeves());
  if (!count.ok) {
    const reason = `getNumSleeves failed: ${count.error}`;
    // Only the game's access error means access is lost (spec § 7.1 case 4).
    return SLEEVE_ACCESS_ERROR.test(count.error)
      ? { at: now, unavailable: reason }
      : { at: now, failed: reason };
  }
  const factions = [...player.value.factions];
  const covenantMember = factions.includes(GAME_CONSTANTS.COVENANT_FACTION);
  const covenantReads = info.currentNode === GAME_CONSTANTS.SLEEVE_BITNODE && covenantMember;

  const sleeves: SleeveSnapshot[] = [];
  for (let index = 0; index < count.value; index += 1) {
    const task = tryRead(() => ns.sleeve.getTask(index));
    if (!task.ok) {
      sleeves.push({ index, readError: `getTask failed: ${task.error}` });
      continue;
    }
    const person = tryRead(() => ns.sleeve.getSleeve(index));
    if (!person.ok) {
      sleeves.push({ index, readError: `getSleeve failed: ${person.error}` });
      continue;
    }
    const augs = tryRead<AugmentPair[]>(() => ns.sleeve.getSleevePurchasableAugs(index));
    const memoryCost = covenantReads
      ? tryRead(() => ns.sleeve.getMemoryUpgradeCost(index, MEMORY_STEP))
      : null;
    sleeves.push({
      index,
      task: taskKey(task.value),
      person: person.value,
      purchasableAugs: augs.ok
        ? augs.value.map((aug) => ({ name: aug.name, cost: aug.cost }))
        : null,
      memoryUpgradeCost: memoryCost !== null && memoryCost.ok ? memoryCost.value : null,
    });
  }

  const sleeveCost = covenantReads ? tryRead(() => ns.sleeve.getSleeveCost()) : null;
  const inBladeburner = tryRead(() => ns.bladeburner.inBladeburner());
  const bladeburnerMember = inBladeburner.ok && inBladeburner.value;
  const inGang = tryRead(() => ns.gang.inGang());
  const gang =
    inGang.ok && inGang.value ? tryRead(() => ns.gang.getGangInformation().faction) : null;
  const gangReadError = !inGang.ok
    ? `gang.inGang failed: ${inGang.error}`
    : gang !== null && !gang.ok
      ? `gang.getGangInformation failed: ${gang.error}`
      : null;

  return {
    at: now,
    bitNode: info.currentNode,
    resetMarker: { lastAugReset: info.lastAugReset, lastNodeReset: info.lastNodeReset },
    money: player.value.money,
    karma: player.value.karma,
    playerFactions: factions,
    covenantMember,
    sleeves,
    sleeveCost: sleeveCost !== null && sleeveCost.ok ? sleeveCost.value : null,
    bladeburner: {
      inBladeburner: bladeburnerMember,
      contractCounts: bladeburnerMember ? readContractCounts(ns) : null,
    },
    gangFaction: gang !== null && gang.ok ? gang.value : null,
    ...(gangReadError === null ? {} : { gangReadError }),
  };
}
