/**
 * Shared harness for the sleeves runtime tests (S3): a fake NS sleeve world
 * whose `ns.sleeve` calls are recorded with the money before and after each,
 * plus a config builder over the balanced defaults.
 *
 * Every recorded value comes from the fake (the game side), never from the
 * module under test.
 */
import { deepMerge } from "bitburner4-config-schema";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { STATUS_PATH } from "../../packages/suite/src/orchestrator/ledger.ts";
import type {
  SleevesConfigOverlay,
  SleevesCoordination,
  SleeveWorkerPort,
} from "../../packages/suite/src/sleeves/types.ts";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs.ts";
import {
  loadBn1Fixture,
  withSleeveWorld,
  type FixtureSleeveWorld,
} from "../../packages/suite/src/testing/fixtures.ts";

export interface RecordedCall {
  readonly call: string;
  readonly args: readonly unknown[];
  /** The value returned, or `throw: <message>`. */
  readonly result: unknown;
  readonly moneyBefore: number;
  readonly moneyAfter: number;
}

export interface SleeveHarness {
  readonly fake: FakeNsHandle;
  readonly ns: SleeveWorkerPort;
  /** Every `ns.sleeve.*` / `ns.bladeburner.*` call in order. */
  readonly calls: RecordedCall[];
  money(): number;
}

const BLADEBURNER_PREFIX = "bladeburner.";

/** A fake sleeve world with every sleeve/bladeburner call recorded. */
export function sleeveHarness(world: FixtureSleeveWorld, money: number): SleeveHarness {
  const fake = createFakeNs({ fixture: withSleeveWorld(loadBn1Fixture("fresh"), world) });
  fake.mutate.setMoney(money);
  const calls: RecordedCall[] = [];
  const moneyNow = (): number => fake.ns.getPlayer().money;
  const record = <T extends object>(target: T, prefix: string): T =>
    new Proxy(target, {
      get(obj, prop, receiver) {
        const member: unknown = Reflect.get(obj, prop, receiver);
        if (typeof prop !== "string" || typeof member !== "function") {
          return member;
        }
        return (...args: unknown[]): unknown => {
          const moneyBefore = moneyNow();
          try {
            const result = (member as (...a: unknown[]) => unknown).apply(obj, args);
            calls.push({ call: prefix + prop, args, result, moneyBefore, moneyAfter: moneyNow() });
            return result;
          } catch (error) {
            calls.push({
              call: prefix + prop,
              args,
              result: `throw: ${error instanceof Error ? error.message : String(error)}`,
              moneyBefore,
              moneyAfter: moneyNow(),
            });
            throw error;
          }
        };
      },
    });
  const sleeve = record(fake.ns.sleeve, "");
  const bladeburner = record(fake.ns.bladeburner, BLADEBURNER_PREFIX);
  const ns = new Proxy(fake.ns as unknown as SleeveWorkerPort, {
    get(target, prop, receiver) {
      if (prop === "sleeve") return sleeve;
      if (prop === "bladeburner") return bladeburner;
      if (prop === "sleep") return (ms: number) => fake.clock.advance(ms);
      return Reflect.get(target, prop, receiver);
    },
  });
  return { fake, ns, calls, money: moneyNow };
}

/** The balanced defaults with a `sleeves` overlay (arrays and overrides replace wholesale). */
export function sleevesConfig(overlay: SleevesConfigOverlay = {}): Config {
  const base = structuredClone(DEFAULTS) as Config;
  const sleeves = deepMerge(base.sleeves, overlay);
  if (overlay.bitnodeOverrides !== undefined) {
    (sleeves as { bitnodeOverrides: unknown }).bitnodeOverrides = overlay.bitnodeOverrides;
  }
  return { ...base, sleeves };
}

/** Write `/data/status.json` with a coordination block, as `main.ts` does each tick. */
export function seedCoordination(
  fake: FakeNsHandle,
  coordination: Partial<SleevesCoordination> & { at: number },
): void {
  fake.fs.seed(
    STATUS_PATH,
    JSON.stringify({
      updatedAt: coordination.at,
      coordination: {
        savingFor: null,
        repFactions: [],
        playerFaction: null,
        ...coordination,
      },
    }),
  );
}

export const WRITE_CALLS: ReadonlySet<string> = new Set([
  "setToShockRecovery",
  "setToSynchronize",
  "setToCommitCrime",
  "setToFactionWork",
  "setToGymWorkout",
  "travel",
  "setToBladeburnerAction",
]);

export const PURCHASE_CALLS: ReadonlySet<string> = new Set([
  "purchaseSleeveAug",
  "upgradeMemory",
  "purchaseSleeve",
]);

/** True when a recorded purchase/travel call succeeded on the game side. */
export function succeeded(call: RecordedCall): boolean {
  return (
    call.result === true ||
    (typeof call.result === "object" &&
      call.result !== null &&
      (call.result as { success?: unknown }).success === true)
  );
}
