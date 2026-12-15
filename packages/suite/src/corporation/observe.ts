/**
 * The only reader of `ns.corporation` for the corporation worker. All reads
 * are wrapped: an unavailable API is a value, never a worker crash.
 */
import { hasCorporationAccess } from "./rules.ts";
import {
  CORP_INDUSTRIES,
  type CorpCityName,
  type CorpMaterial,
  type CorporationDivisionObservation,
  type CorporationObservation,
  type CorporationWorkerPort,
} from "./types.ts";

export function corpErrorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function tryRead<T>(read: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return { ok: false, error: corpErrorText(error) };
  }
}

export function observeCorporation(
  ns: CorporationWorkerPort,
  now: number,
  city?: CorpCityName,
): CorporationObservation {
  const reset = tryRead(() => ns.getResetInfo());
  if (!reset.ok) {
    return { kind: "failed", at: now, reason: `getResetInfo failed: ${reset.error}` };
  }
  const player = tryRead(() => ns.getPlayer());
  if (!player.ok) {
    return { kind: "failed", at: now, reason: `getPlayer failed: ${player.error}` };
  }
  const hasAccess = hasCorporationAccess(reset.value);
  const hasCorp = tryRead(() => ns.corporation.hasCorporation());
  if (!hasCorp.ok) {
    return { kind: "failed", at: now, reason: `hasCorporation failed: ${hasCorp.error}` };
  }
  if (!hasCorp.value) {
    return {
      kind: "no-corporation",
      at: now,
      playerMoney: player.value.money,
      bitNode: reset.value.currentNode,
      hasAccess,
    };
  }
  const corporation = tryRead(() => ns.corporation.getCorporation());
  if (!corporation.ok) {
    return { kind: "failed", at: now, reason: `getCorporation failed: ${corporation.error}` };
  }
  const offer = tryRead(() => ns.corporation.getInvestmentOffer());
  if (!offer.ok) {
    return { kind: "failed", at: now, reason: `getInvestmentOffer failed: ${offer.error}` };
  }
  const officeUnlock = tryRead(() => ({
    owned: ns.corporation.hasUnlock("Office API"),
    cost: ns.corporation.getUnlockCost("Office API"),
  }));
  const warehouseUnlock = tryRead(() => ({
    owned: ns.corporation.hasUnlock("Warehouse API"),
    cost: ns.corporation.getUnlockCost("Warehouse API"),
  }));
  if (!officeUnlock.ok || !warehouseUnlock.ok) {
    return { kind: "failed", at: now, reason: "unlock reads failed" };
  }
  const divisions: CorporationDivisionObservation[] = [];
  for (const divisionName of corporation.value.divisions) {
    const div = tryRead(() => ns.corporation.getDivision(divisionName));
    if (!div.ok) {
      return {
        kind: "failed",
        at: now,
        reason: `getDivision(${divisionName}) failed: ${div.error}`,
      };
    }
    const info = div.value;
    const cityName =
      city !== undefined && info.cities.includes(city) ? city : info.cities[0];
    const office = officeUnlock.value.owned && cityName !== undefined
      ? tryRead(() => ns.corporation.getOffice(divisionName, cityName))
      : null;
    if (office !== null && !office.ok) {
      return {
        kind: "failed",
        at: now,
        reason: `getOffice(${divisionName}) failed: ${office.error}`,
      };
    }
    const warehouse =
      warehouseUnlock.value.owned && cityName !== undefined
        ? tryRead(() => ns.corporation.getWarehouse(divisionName, cityName))
        : null;
    if (warehouse !== null && !warehouse.ok) {
      return {
        kind: "failed",
        at: now,
        reason: `getWarehouse(${divisionName}) failed: ${warehouse.error}`,
      };
    }
    const materials: Record<string, CorpMaterial> = {};
    if (warehouse !== null && warehouse.ok) {
      const industry = CORP_INDUSTRIES[info.industry];
      const names = new Set<string>([
        ...Object.keys(industry?.requiredMaterials ?? {}),
        ...(industry?.producedMaterials ?? []),
      ]);
      for (const materialName of names) {
        const material = tryRead(() =>
          ns.corporation.getMaterial(divisionName, cityName as CorpCityName, materialName),
        );
        if (!material.ok) {
          return {
            kind: "failed",
            at: now,
            reason: `getMaterial(${divisionName},${materialName}) failed: ${material.error}`,
          };
        }
        materials[materialName] = material.value;
      }
    }
    divisions.push({
      info,
      office: office !== null && office.ok ? office.value : null,
      warehouse: warehouse !== null && warehouse.ok ? warehouse.value : null,
      materials,
    });
  }
  return {
    kind: "available",
    at: now,
    playerMoney: player.value.money,
    bitNode: reset.value.currentNode,
    hasAccess,
    corporation: corporation.value,
    investmentOffer: offer.value,
    unlocks: {
      "Office API": officeUnlock.value,
      "Warehouse API": warehouseUnlock.value,
    },
    divisions,
  };
}
