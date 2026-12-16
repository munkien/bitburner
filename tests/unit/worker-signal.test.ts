/**
 * Main → module-worker signal and pause behavior.
 *
 * The orchestrator writes `savingFor` and `bitnodeComplete` into
 * `/data/status.json`; both dedicated workers read it without writing that
 * file. Hacknet pauses buys (hash overflow still runs by strategy), and stocks
 * pauses new entries/access while still allowing exits.
 */
import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "../../packages/suite/src/config/load";
import { DEFAULTS } from "../../packages/suite/src/config/defaults";
import type { Config } from "../../packages/suite/src/config/types";
import { loadHacknetStatus } from "../../packages/suite/src/hacknet/state";
import { runHacknetWorker } from "../../packages/suite/src/hacknet/worker";
import { parseMainSignal, STATUS_PATH } from "../../packages/suite/src/orchestrator/signal";
import { loadStocksFile } from "../../packages/suite/src/stocks/state";
import { runStocksWorker } from "../../packages/suite/src/stocks/worker";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture, loadStockFixture } from "../../packages/suite/src/testing/fixtures";

function seedStatus(
  fake: ReturnType<typeof createFakeNs>,
  savingFor: { name: string; price: number } | null,
  bitnodeComplete = false,
): void {
  fake.fs.seed(
    STATUS_PATH,
    JSON.stringify({ updatedAt: 1_000, savingFor, bitnodeComplete, phase: "money" }),
  );
}

function stockConfig(): Config {
  const base = structuredClone(DEFAULTS);
  return {
    ...base,
    augmentations: { ...base.augmentations, keepReserve: 0 },
    spending: { ...base.spending, reserve: 1_000_000_000 },
    hacknet: { ...base.hacknet, enabled: false },
  };
}

function stockFake() {
  const base = loadBn1Fixture("fresh");
  const stock = loadStockFixture("rally-one");
  const fake = createFakeNs({
    fixture: {
      ...base,
      servers: [],
      factions: [],
      home: { ...base.home, neighbors: [] },
      player: { ...base.player, money: stock.balance },
      stock: { ...stock, balance: stock.balance },
    },
    scriptRam: {},
  });
  fake.fs.seed(CONFIG_PATH, JSON.stringify(stockConfig()));
  return fake;
}

function hacknetFake(config: Config) {
  const base = loadBn1Fixture("sf4");
  const fake = createFakeNs({
    fixture: {
      ...base,
      servers: [],
      home: { ...base.home, neighbors: [] },
      player: { ...base.player, money: 12_000_000 },
    },
    scriptRam: {},
  });
  fake.fs.seed(CONFIG_PATH, JSON.stringify(config));
  seedStatus(fake, null);
  return fake;
}

describe("main signal parsing", () => {
  it("reads top-level savingFor/bitnodeComplete and falls back to legacy coordination", () => {
    expect(parseMainSignal(null)).toEqual({
      savingFor: null,
      bitnodeComplete: false,
      updatedAt: null,
      economyTarget: null,
      bladeburnerActive: false,
    });
    expect(
      parseMainSignal(
        JSON.stringify({
          updatedAt: 55,
          savingFor: { name: "The Red Pill", price: 0 },
          bitnodeComplete: true,
          economyTarget: "n00dles",
          bladeburnerActive: true,
        }),
      ),
    ).toEqual({
      savingFor: { name: "The Red Pill", price: 0 },
      bitnodeComplete: true,
      updatedAt: 55,
      economyTarget: "n00dles",
      bladeburnerActive: true,
    });
    expect(
      parseMainSignal(
        JSON.stringify({
          updatedAt: 56,
          coordination: { at: 56, savingFor: { name: "GEN1", price: 7e7 } },
          economyTarget: "",
          bladeburnerActive: "yes",
        }),
      ),
    ).toMatchObject({
      savingFor: { name: "GEN1", price: 7e7 },
      economyTarget: null,
      bladeburnerActive: false,
    });
    expect(parseMainSignal("not json")).toEqual({
      savingFor: null,
      bitnodeComplete: false,
      updatedAt: null,
      economyTarget: null,
      bladeburnerActive: false,
    });
  });
});

describe("hacknet worker honors the saving signal", () => {
  function serverHacknetFake(updatedAt: number): FakeNsHandle {
    const base = loadBn1Fixture("sf4");
    base.player.money = 0;
    const fake = createFakeNs({ fixture: base, scriptRam: {} });
    fake.fs.seed(CONFIG_PATH, JSON.stringify(base.config));
    fake.mutate.setServer("n00dles", { hasAdminRights: true });
    fake.mutate.setHacknetMode("servers");
    fake.mutate.setHacknetNodes([{ level: 100, ram: 64, cores: 8, cache: 1 }]);
    fake.mutate.setHashCapacity(1024);
    fake.mutate.setHashes(100);
    fake.fs.seed(
      STATUS_PATH,
      JSON.stringify({
        updatedAt,
        savingFor: null,
        bitnodeComplete: false,
        economyTarget: "n00dles",
        bladeburnerActive: true,
      }),
    );
    return fake;
  }

  it("uses fresh signal fields and ignores stale economyTarget/bladeburnerActive", async () => {
    const fresh = serverHacknetFake(1_000);
    await runHacknetWorker(fresh.ns, {
      maxCycles: 1,
      now: () => 1_000,
      sleep: async () => undefined,
    });
    // Fresh: Bladeburner branch takes priority over economy, but 100 hashes
    // cannot afford Bladeburner Rank (250), so no stale economy target is used.
    expect(fresh.inspect().hacknet.hashSpends).toEqual([]);
    expect(
      fresh
        .inspect()
        .logs.some((line) => line.includes('Exchange for Bladeburner Rank')),
    ).toBe(true);

    const economyFresh = serverHacknetFake(1_000);
    economyFresh.fs.seed(
      STATUS_PATH,
      JSON.stringify({
        updatedAt: 1_000,
        savingFor: null,
        bitnodeComplete: false,
        economyTarget: "n00dles",
        bladeburnerActive: false,
      }),
    );
    await runHacknetWorker(economyFresh.ns, {
      maxCycles: 1,
      now: () => 1_000,
      sleep: async () => undefined,
    });
    expect(economyFresh.inspect().hacknet.hashSpends).toEqual([
      { upgrade: "Increase Maximum Money", target: "n00dles", count: 1 },
      { upgrade: "Reduce Minimum Security", target: "n00dles", count: 1 },
    ]);

    const stale = serverHacknetFake(1_000);
    const signalMaxAgeMs = DEFAULTS.hacknet.signalMaxAgeMs;
    await runHacknetWorker(stale.ns, {
      maxCycles: 1,
      now: () => 1_000 + signalMaxAgeMs + 1,
      sleep: async () => undefined,
    });
    // Stale: both fields are dropped, so neither stale Bladeburner nor the
    // stale economy target is used (target-required entries report unavailable).
    expect(stale.inspect().hacknet.hashSpends).toEqual([]);
    expect(
      stale
        .inspect()
        .printLogs.some((line) =>
          line.includes('unavailable "Increase Maximum Money": no current economy target'),
        ),
    ).toBe(true);
  });

  it("pauses buys while savingFor is set in status.json and resumes when cleared", async () => {
    const config = loadBn1Fixture("sf4").config;
    const fake = hacknetFake(config);

    await runHacknetWorker(fake.ns, {
      maxCycles: 1,
      now: () => 1_000,
      sleep: async () => undefined,
    });
    const firstBuys = fake.inspect().hacknet.writes.length;
    expect(firstBuys).toBeGreaterThan(0);

    seedStatus(fake, { name: "Cranial Signal Processors - Gen I", price: 7e7 });
    await runHacknetWorker(fake.ns, {
      maxCycles: 1,
      now: () => 2_000,
      sleep: async () => undefined,
    });
    expect(fake.inspect().hacknet.writes.length).toBe(firstBuys);
    expect(loadHacknetStatus(fake.ns)?.lastReason).toBe(
      "paused: saving for Cranial Signal Processors - Gen I at 7e7",
    );
    expect(fake.inspect().printLogs).toContain(
      "hacknet: paused: saving for Cranial Signal Processors - Gen I at 7e7",
    );

    seedStatus(fake, null);
    await runHacknetWorker(fake.ns, {
      maxCycles: 1,
      now: () => 3_000,
      sleep: async () => undefined,
    });
    expect(fake.inspect().hacknet.writes.length).toBeGreaterThan(firstBuys);
    expect(loadHacknetStatus(fake.ns)?.lastReason).not.toMatch(/^paused/);
  });
});

describe("stocks worker honors the saving signal", () => {
  it("holds new entries/access while savingFor is set and resumes when cleared", async () => {
    const fake = stockFake();
    seedStatus(fake, { name: "Neurotrainer I", price: 4e6 });

    await runStocksWorker(fake.ns, {
      maxCycles: 1,
      now: () => 1_000,
      sleep: async () => undefined,
    });
    expect(fake.stock.inspect().trades).toEqual([]);
    expect(loadStocksFile(fake.ns).status?.reason).toMatch(
      /^paused: saving for Neurotrainer I at 4000000/,
    );
    expect(fake.inspect().logs.some((line) => line.startsWith("stocks: decision"))).toBe(true);

    seedStatus(fake, null);
    await runStocksWorker(fake.ns, {
      maxCycles: 1,
      now: () => 7_000,
      sleep: async () => undefined,
    });
    expect(fake.stock.inspect().trades).toHaveLength(1);
    expect(loadStocksFile(fake.ns).status?.reason).not.toMatch(/^paused/);
  });
});
