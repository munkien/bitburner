/**
 * The only reader of `ns.gang` and `getPlayer().money` for the gang worker.
 * It never throws: unavailable (not in a gang) and transient failures are
 * values the worker records in `/data/gang.json` and retries next cycle.
 */
import type {
  GangEquipmentObservation,
  GangMemberObservation,
  GangObservation,
  GangTaskStats,
  GangWorkerPort,
} from "./types.ts";
import { GANG_UNASSIGNED } from "./types.ts";

export function gangErrorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function tryRead<T>(read: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return { ok: false, error: gangErrorText(error) };
  }
}

/** Read everything one gang evaluation needs. Never throws. */
export function observeGang(ns: GangWorkerPort, now: number): GangObservation {
  const inGang = tryRead(() => ns.gang.inGang());
  if (!inGang.ok) {
    return { kind: "failed", at: now, reason: `inGang failed: ${inGang.error}` };
  }
  if (!inGang.value) {
    return { kind: "unavailable", at: now, reason: "not in a gang" };
  }
  const player = tryRead(() => ns.getPlayer());
  if (!player.ok) {
    return { kind: "failed", at: now, reason: `getPlayer failed: ${player.error}` };
  }
  const info = tryRead(() => ns.gang.getGangInformation());
  if (!info.ok) {
    return { kind: "failed", at: now, reason: `getGangInformation failed: ${info.error}` };
  }
  const taskNamesRead = tryRead(() => ns.gang.getTaskNames());
  if (!taskNamesRead.ok) {
    return { kind: "failed", at: now, reason: `getTaskNames failed: ${taskNamesRead.error}` };
  }
  const tasks: Record<string, GangTaskStats> = {};
  for (const name of taskNamesRead.value) {
    if (name === GANG_UNASSIGNED) {
      continue;
    }
    const stats = tryRead(() => ns.gang.getTaskStats(name));
    if (!stats.ok) {
      return { kind: "failed", at: now, reason: `getTaskStats(${name}) failed: ${stats.error}` };
    }
    tasks[name] = stats.value;
  }
  const namesRead = tryRead(() => ns.gang.getMemberNames());
  if (!namesRead.ok) {
    return { kind: "failed", at: now, reason: `getMemberNames failed: ${namesRead.error}` };
  }
  const members: GangMemberObservation[] = [];
  for (const name of namesRead.value) {
    const member = tryRead(() => ns.gang.getMemberInformation(name));
    if (!member.ok) {
      return {
        kind: "failed",
        at: now,
        reason: `getMemberInformation(${name}) failed: ${member.error}`,
      };
    }
    const ascension = tryRead(() => ns.gang.getAscensionResult(name));
    if (!ascension.ok) {
      return {
        kind: "failed",
        at: now,
        reason: `getAscensionResult(${name}) failed: ${ascension.error}`,
      };
    }
    members.push({ ...member.value, ascensionResult: ascension.value ?? null });
  }
  const equipmentNames = tryRead(() => ns.gang.getEquipmentNames());
  if (!equipmentNames.ok) {
    return {
      kind: "failed",
      at: now,
      reason: `getEquipmentNames failed: ${equipmentNames.error}`,
    };
  }
  const equipment: Record<string, GangEquipmentObservation> = {};
  for (const name of equipmentNames.value) {
    const cost = tryRead(() => ns.gang.getEquipmentCost(name));
    const type = tryRead(() => ns.gang.getEquipmentType(name));
    const stats = tryRead(() => ns.gang.getEquipmentStats(name));
    if (!cost.ok || !type.ok || !stats.ok) {
      // An unreadable equipment entry is omitted, never guessed; the decision
      // simply cannot buy what it cannot price.
      continue;
    }
    equipment[name] = { name, cost: cost.value, type: type.value, stats: stats.value };
  }
  const recruits = tryRead(() => ns.gang.getRecruitsAvailable());
  if (!recruits.ok) {
    return {
      kind: "failed",
      at: now,
      reason: `getRecruitsAvailable failed: ${recruits.error}`,
    };
  }
  return {
    kind: "available",
    at: now,
    money: player.value.money,
    faction: info.value.faction,
    isHacking: info.value.isHacking,
    respect: info.value.respect,
    wanted: info.value.wantedLevel,
    wantedPenalty: info.value.wantedPenalty,
    territory: info.value.territory,
    power: info.value.power,
    respectGainRate: info.value.respectGainRate,
    moneyGainRate: info.value.moneyGainRate,
    territoryWarfareEngaged: info.value.territoryWarfareEngaged,
    canRecruit: info.value.respect >= info.value.respectForNextRecruit,
    recruitsAvailable: recruits.value,
    respectForNextRecruit: info.value.respectForNextRecruit,
    equipmentCostMult: info.value.equipmentCostMult,
    members,
    tasks,
    equipment,
  };
}
