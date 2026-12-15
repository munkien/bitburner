/**
 * A7 corporation acceptance: a mock-NS corporation simulation reaches a
 * profitable division using the real worker path, within configured reserve
 * and spending caps.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { CORPORATION_WORKER_SCRIPT } from "../../packages/suite/src/corporation/launch.ts";
import { runCorporationOnce } from "../../packages/suite/src/corporation/run.ts";
import { CORPORATION_PATH } from "../../packages/suite/src/corporation/status.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withCorporationWorld } from "../../packages/suite/src/testing/fixtures.ts";

function setup(configOverrides: Partial<Config["corporation"]> = {}) {
  const base = loadBn1Fixture("fresh");
  const fixture = withCorporationWorld(base, { bitNode: 3, sourceFile3: 3 });
  const fake = createFakeNs({
    fixture,
    scriptRam: { [CORPORATION_WORKER_SCRIPT]: 48 },
  });
  fake.mutate.setMoney(1_000_000_000_000);
  const config: Config = {
    ...base.config,
    corporation: {
      ...base.config.corporation,
      reserve: 1_000_000_000,
      playerReserve: 1_000_000_000,
      officeSizeTarget: 6,
      maxEmployees: 6,
      materialStockTarget: 100,
      fundingRounds: 1,
      ...configOverrides,
    },
  };
  return { fake, config };
}

describe("A7 corporation: profitable division", () => {
  it("creates, funds, staffs and runs a profitable Agriculture division", () => {
    const { fake, config } = setup();
    let profitableAt = -1;
    const fundsTrace: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      fake.clock.advance(60_000);
      const cycle = runCorporationOnce(fake.ns, config, fake.clock.now());
      fake.advanceCorporation(60);
      const corp = fake.inspect().corporation;
      if (corp?.corporation !== null && corp?.corporation !== undefined) {
        fundsTrace.push(corp.corporation.funds);
      }
      const division = cycle.status.divisionProfit;
      if (division > 0) {
        profitableAt = i;
        break;
      }
    }
    const corp = fake.inspect().corporation!.corporation!;
    const division = corp.divisions[0]!;
    expect(corp.name).toBe("BitburnerCorp");
    expect(corp.unlocks).toEqual(["Office API", "Warehouse API"]);
    expect(corp.fundingRound).toBe(1);
    expect(corp.divisions).toHaveLength(1);
    expect(division.industry).toBe("Agriculture");
    expect(division.offices[0]?.numEmployees).toBe(6);
    expect(profitableAt).toBeGreaterThan(0);
    expect(division.lastCycleRevenue).toBeGreaterThan(division.lastCycleExpenses);
    expect(division.lastCycleRevenue).toBeGreaterThan(0);
    // Steady-state funds stay above the configured corporation reserve after creation.
    expect(corp.funds).toBeGreaterThan(config.corporation.reserve);
    expect(Math.min(...fundsTrace.slice(1))).toBeGreaterThanOrEqual(config.corporation.reserve);
    expect(fake.fs.read(CORPORATION_PATH)).toContain('"state": "running"');
  });

  it("does not create a corporation when the player reserve would be breached", () => {
    const { fake, config } = setup({ playerReserve: 1e12 });
    fake.clock.advance(60_000);
    const before = fake.peek.money();
    const cycle = runCorporationOnce(fake.ns, config, fake.clock.now());
    expect(cycle.status.state).toBe("unavailable");
    expect(fake.ns.corporation.hasCorporation()).toBe(false);
    expect(fake.peek.money()).toBe(before);
  });

  it("writes disabled status and makes no corporation writes when disabled", () => {
    const { fake, config } = setup({ enabled: false });
    fake.clock.advance(60_000);
    const cycle = runCorporationOnce(fake.ns, config, fake.clock.now());
    expect(cycle.status.state).toBe("disabled");
    expect(fake.fs.read(CORPORATION_PATH)).toContain('"state": "disabled"');
    expect(fake.inspect().corporation?.writes).toEqual([]);
  });
});
