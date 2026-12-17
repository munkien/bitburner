/**
 * S4 integration through the production loop (`runOrchestrator` with the
 * production executor, as `main.ts` runs it):
 *
 * - SC4 (spec § 9.4): a BN1 save without SF10 makes zero `ns.sleeve` /
 *   `ns.bladeburner` / `ns.gang` calls over N ticks, never execs the worker,
 *   writes `status.sleeves = unavailable` with a reason naming BN and SF10,
 *   and prints one `sleeves: unavailable` line (state change only).
 *   `sleeves.enabled: false` gives `disabled` and no coordination block.
 * - SC8, main half (spec § 9.8): in BN10 with enough home RAM, tick 1 writes
 *   `status.coordination` (stamped with the tick's `updatedAt`) and
 *   `status.sleeves.state = "launched"` and execs the worker once; the next
 *   tick sees it running. With too little RAM: `not-launched` with need/free.
 *   Coordination is checked against planner fixtures with real factions, a
 *   resumed ledger and a saving tick; the expected values are derived by hand
 *   from each fixture's catalogue and config priority.
 * - Spec § 5.2: a per-BitNode override of `sleeves.enabled` decides launch,
 *   status and coordination for the current node.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { CONFIG_PATH } from "../../packages/suite/src/config/load";
import { STATUS_PATH, createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { runOrchestrator } from "../../packages/suite/src/orchestrator/loop";
import type { Ledger, Status } from "../../packages/suite/src/orchestrator/types";
import { SLEEVES_WORKER_SCRIPT } from "../../packages/suite/src/sleeves/launch";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture, withSleeveWorld } from "../../packages/suite/src/testing/fixtures";

const WORKER_RAM = 73.2;

function world(options: { bn10: boolean; homeRam: number }): {
  fake: FakeNsHandle;
  config: Config;
} {
  const base = loadBn1Fixture("sf4");
  const fixture = options.bn10
    ? withSleeveWorld(base, { bitNode: 10, sourceFile10: 0, sleeves: [{ shock: 100 }] })
    : base;
  const fake = createFakeNs({
    fixture: {
      ...fixture,
      servers: [],
      home: { ...fixture.home, neighbors: [], maxRam: options.homeRam },
      player: { ...fixture.player, money: 0 },
    },
    scriptRam: { [SLEEVES_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(SLEEVES_WORKER_SCRIPT, "// bundled worker");
  // Keep the contracts launcher out of the picture: only sleeves are under test.
  const config = { ...base.config, contracts: { ...base.config.contracts, enabled: false } };
  return { fake, config };
}

async function run(
  fake: FakeNsHandle,
  config: Config,
  ticks: number,
  options: { initialLedger?: Ledger; afterTick?: (tick: number) => void } = {},
): Promise<Status> {
  let tick = 0;
  const result = await runOrchestrator({
    ns: fake.ns,
    config,
    runId: "sleeves-integration",
    now: () => fake.clock.now(),
    maxTicks: ticks,
    tickDelayMs: 1_000,
    executor: createActionExecutor(fake.ns, { config }),
    sleep: async (ms) => {
      tick += 1;
      options.afterTick?.(tick);
      await fake.clock.advance(ms);
    },
    ...(options.initialLedger === undefined ? {} : { initialLedger: options.initialLedger }),
  });
  return result.status;
}

/**
 * A BN10 save with Singularity where the planner has real work. `rep`:
 * NiteSec (member, rep 1k) sells X at 50k rep and CyberSec (member, rep 500)
 * sells Y at 10k; augmentation priority X, Y; faction priority CyberSec,
 * NiteSec. `saving`: CyberSec (member, rep 10k) sells GEN at $70m with 10k
 * rep, and the player has $50m.
 */
function plannerWorld(kind: "rep" | "saving"): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  const saving = kind === "saving";
  const fixture = withSleeveWorld(base, {
    bitNode: 10,
    sourceFile10: 0,
    sleeves: [{ shock: 100 }],
    factions: saving
      ? [{ name: "CyberSec", member: true, offers: ["hacking"] }]
      : [
          { name: "NiteSec", member: true, offers: ["hacking"] },
          { name: "CyberSec", member: true, offers: ["hacking"] },
        ],
  });
  const fake = createFakeNs({
    fixture: {
      ...fixture,
      servers: [],
      home: { ...fixture.home, neighbors: [], maxRam: 1024 },
      player: { ...fixture.player, money: saving ? 5e7 : 1e9 },
      factions: saving
        ? [{ name: "CyberSec", rep: 10_000, favor: 0, invited: true, augmentations: ["GEN"] }]
        : [
            { name: "NiteSec", rep: 1000, favor: 0, invited: true, augmentations: ["X"] },
            { name: "CyberSec", rep: 500, favor: 0, invited: true, augmentations: ["Y"] },
          ],
      augmentations: saving
        ? [{ name: "GEN", price: 7e7, repReq: 10_000, prereqs: [] }]
        : [
            { name: "X", price: 1e8, repReq: 50_000, prereqs: [] },
            { name: "Y", price: 1e7, repReq: 10_000, prereqs: [] },
          ],
    },
    scriptRam: { [SLEEVES_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(SLEEVES_WORKER_SCRIPT, "// bundled worker");
  const config: Config = {
    ...base.config,
    contracts: { ...base.config.contracts, enabled: false },
    spending: { ...base.config.spending, reserve: 0 },
    augmentations: {
      ...base.config.augmentations,
      priority: saving ? ["GEN"] : ["X", "Y"],
      keepReserve: 0,
    },
    factions: { ...base.config.factions, priority: ["CyberSec", "NiteSec"], repTargets: {} },
  };
  return { fake, config };
}

const withSleeves = (config: Config, sleeves: Partial<Config["sleeves"]>): Config => ({
  ...config,
  sleeves: { ...config.sleeves, ...sleeves },
});

const statusFile = (fake: FakeNsHandle): Status => JSON.parse(fake.ns.read(STATUS_PATH)) as Status;
const sleeveNamespaceCalls = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => /^(sleeve|bladeburner|gang)\./.test(call.method));
const workerExecs = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "exec" && call.args[0] === SLEEVES_WORKER_SCRIPT);

describe("SC4: no sleeve access is a silent, reasoned no-op", () => {
  it("BN1 without SF10: zero sleeve calls over 20 ticks, no exec, status unavailable, one print line", async () => {
    const { fake, config } = world({ bn10: false, homeRam: 1024 });

    await run(fake, config, 20);

    expect(sleeveNamespaceCalls(fake)).toEqual([]);
    expect(fake.counters.sleeveCalls).toBe(0);
    expect(workerExecs(fake)).toEqual([]);
    const status = statusFile(fake);
    expect(status.sleeves).toEqual({
      state: "unavailable",
      reason: "no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    });
    // Coordination is still written while the module is enabled.
    expect(status.coordination?.at).toBe(status.updatedAt);
    expect(
      fake.inspect().printLogs.filter((line) => line.startsWith("sleeves: unavailable")),
    ).toEqual([
      "sleeves: unavailable — no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    ]);
    expect(fake.inspect().tprintLogs.some((line) => line.includes("sleeves:"))).toBe(false);
  });

  it("sleeves.enabled false: status disabled, no coordination, no ps/exec", async () => {
    const { fake, config } = world({ bn10: true, homeRam: 1024 });
    const disabled = { ...config, sleeves: { ...config.sleeves, enabled: false } };

    await run(fake, disabled, 5);

    const status = statusFile(fake);
    expect(status.sleeves).toEqual({ state: "disabled", reason: "sleeves.enabled is false" });
    expect(status.coordination).toBeUndefined();
    expect(
      fake.calls.some(
        (call) => call.method === "getScriptRam" && call.args[0] === "sleeves/worker.ts",
      ),
    ).toBe(false);
    expect(sleeveNamespaceCalls(fake)).toEqual([]);
    expect(workerExecs(fake)).toEqual([]);
    expect(
      fake.inspect().printLogs.filter((line) => line.startsWith("sleeves: disabled")),
    ).toHaveLength(1);
  });
});

describe("SC8 (main half): launch and coordination in /data/status.json", () => {
  it("BN10 with RAM: tick 1 writes coordination and launched, execs once; tick 2 is running", async () => {
    const { fake, config } = world({ bn10: true, homeRam: 1024 });

    await run(fake, config, 1);

    const first = statusFile(fake);
    expect(first.sleeves).toMatchObject({ state: "launched" });
    expect(first.sleeves?.reason).toMatch(/^launched sleeves\/worker\.ts pid=\d+ ram=73\.20 GB$/);
    expect(first.coordination).toEqual({
      at: first.updatedAt,
      savingFor: null,
      repFactions: [],
      playerFaction: null,
    });
    expect(workerExecs(fake).map((call) => call.args)).toEqual([
      [SLEEVES_WORKER_SCRIPT, "home", 1],
    ]);

    await run(fake, config, 1);

    expect(statusFile(fake).sleeves).toEqual({
      state: "running",
      reason: "sleeves/worker.ts running",
    });
    expect(workerExecs(fake)).toHaveLength(1);
    expect(fake.counters.sleeveCalls).toBe(0);
  });

  it("BN10 with too little home RAM: not-launched with need/free GB, every tick, no exec", async () => {
    const { fake, config } = world({ bn10: true, homeRam: 64 });

    await run(fake, config, 2);

    expect(statusFile(fake).sleeves).toEqual({
      state: "not-launched",
      reason: "need 73.20 GB, free 64.00 GB",
    });
    expect(workerExecs(fake)).toEqual([]);
    expect(
      fake
        .inspect()
        .printLogs.filter(
          (line) => line === "sleeves: not launched — need 73.20 GB, free 64.00 GB",
        ),
    ).toHaveLength(2);
  });
});

describe("SC8 (main half): coordination reflects the planner, the ledger and savingFor", () => {
  it("rep phase: repFactions in planner order, head = playerFaction, savingFor null", async () => {
    const { fake, config } = plannerWorld("rep");

    await run(fake, config, 1);

    const status = statusFile(fake);
    expect(status.sleeves).toMatchObject({ state: "launched" });
    // Head: X (priority 1) needs 50k rep with NiteSec, which the player works.
    // Queue in faction priority: CyberSec (Y needs 10k, rep 500), NiteSec (dup).
    expect(status.coordination).toEqual({
      at: status.updatedAt,
      savingFor: null,
      repFactions: [
        { faction: "NiteSec", targetRep: 50_000, currentRep: 1000, augmentation: "X" },
        { faction: "CyberSec", targetRep: 10_000, currentRep: 500, augmentation: "Y" },
      ],
      playerFaction: "NiteSec",
    });
  });

  it("the run's ledger counts as owned: an aug bought earlier drops its faction's goal", async () => {
    const { fake, config } = plannerWorld("rep");
    const ledger: Ledger = {
      ...createLedger("earlier-run", 0),
      augmentations: [{ name: "Y", faction: "CyberSec", installedAt: null, purchasedAt: 0 }],
    };

    await run(fake, config, 1, { initialLedger: ledger });

    // Y is owned through the ledger, so CyberSec has no unmet goal left.
    expect(statusFile(fake).coordination?.repFactions).toEqual([
      { faction: "NiteSec", targetRep: 50_000, currentRep: 1000, augmentation: "X" },
    ]);
  });

  it("saving tick: savingFor copies the plan's target; no faction work → playerFaction null", async () => {
    const { fake, config } = plannerWorld("saving");

    await run(fake, config, 1);

    const status = statusFile(fake);
    // GEN's 10k rep is met at CyberSec; $50m < $70m, so the plan saves for it.
    expect(status.coordination).toEqual({
      at: status.updatedAt,
      savingFor: { name: "GEN", price: 70_000_000 },
      repFactions: [],
      playerFaction: null,
    });
  });
});

describe("spec § 5.2: the per-BitNode override of sleeves.enabled", () => {
  it("override false for BN10: disabled with the override reason, no exec, no coordination", async () => {
    const { fake, config } = plannerWorld("rep");
    const overridden = withSleeves(config, { bitnodeOverrides: { "10": { enabled: false } } });

    await run(fake, overridden, 3);

    const status = statusFile(fake);
    expect(status.sleeves).toEqual({
      state: "disabled",
      reason: "sleeves.bitnodeOverrides.10.enabled is false",
    });
    expect(status.coordination).toBeUndefined();
    expect(workerExecs(fake)).toEqual([]);
    expect(fake.counters.sleeveCalls).toBe(0);
    expect(fake.inspect().printLogs.filter((line) => line.startsWith("sleeves:"))).toEqual([
      "sleeves: disabled — sleeves.bitnodeOverrides.10.enabled is false",
    ]);
  });

  it("override true for BN10 with the base off: launches and writes coordination", async () => {
    const { fake, config } = plannerWorld("rep");
    const overridden = withSleeves(config, {
      enabled: false,
      bitnodeOverrides: { "10": { enabled: true } },
    });

    await run(fake, overridden, 1);

    const status = statusFile(fake);
    expect(status.sleeves).toMatchObject({ state: "launched" });
    expect(status.coordination?.playerFaction).toBe("NiteSec");
    expect(workerExecs(fake).map((call) => call.args)).toEqual([
      [SLEEVES_WORKER_SCRIPT, "home", 1],
    ]);
  });
});

describe("the sleeves state line is printed on change only", () => {
  it("unavailable → disabled → unavailable prints three lines over nine ticks", async () => {
    const { fake, config } = world({ bn10: false, homeRam: 1024 });
    const writeConfig = (enabled: boolean) =>
      fake.fs.seed(CONFIG_PATH, JSON.stringify(withSleeves(config, { enabled })));

    await run(fake, config, 9, {
      afterTick: (tick) => {
        if (tick === 3) {
          writeConfig(false);
        }
        if (tick === 6) {
          writeConfig(true);
        }
      },
    });

    expect(fake.inspect().printLogs.filter((line) => line.startsWith("sleeves:"))).toEqual([
      "sleeves: unavailable — no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
      "sleeves: disabled — sleeves.enabled is false",
      "sleeves: unavailable — no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    ]);
    expect(fake.counters.sleeveCalls).toBe(0);
  });
});

/**
 * A BN10 save where the planner installs augmentations on demand: CyberSec
 * (member, 10k rep) sells GEN and GEN2. Augmentation priority is empty, so the
 * planner never buys on its own, and the purchase cap is 1, so one purchased
 * augmentation makes the next tick an install tick (a reset tick: no launch
 * check, `act.ts` `resetThisTick`). `buy(name)` plays the player buying one
 * between ticks; it restores the membership the previous install reset.
 */
function installWorld(sleeves: Partial<Config["sleeves"]>): {
  fake: FakeNsHandle;
  config: Config;
  buy: (name: "GEN" | "GEN2") => void;
} {
  const base = loadBn1Fixture("sf4");
  const fixture = withSleeveWorld(base, {
    bitNode: 10,
    sourceFile10: 0,
    sleeves: [{ shock: 100 }],
    factions: [{ name: "CyberSec", member: true, offers: ["hacking"] }],
  });
  const fake = createFakeNs({
    fixture: {
      ...fixture,
      servers: [],
      home: { ...fixture.home, neighbors: [], maxRam: 1024 },
      player: { ...fixture.player, money: 1e9 },
      factions: [
        { name: "CyberSec", rep: 10_000, favor: 0, invited: true, augmentations: ["GEN", "GEN2"] },
      ],
      augmentations: [
        { name: "GEN", price: 1e6, repReq: 100, prereqs: [] },
        { name: "GEN2", price: 1e6, repReq: 100, prereqs: [] },
      ],
    },
    scriptRam: { [SLEEVES_WORKER_SCRIPT]: WORKER_RAM },
  });
  fake.fs.seed(SLEEVES_WORKER_SCRIPT, "// bundled worker");
  const config: Config = withSleeves(
    {
      ...base.config,
      contracts: { ...base.config.contracts, enabled: false },
      // These reset-tick tests need back-to-back installs independent of the
      // post-prestige Homicide objective.
      crime: { ...base.config.crime, enabled: false },
      spending: {
        ...base.config.spending,
        reserve: 0,
        augmentations: { ...base.config.spending.augmentations, cap: 1 },
      },
      augmentations: { ...base.config.augmentations, priority: [], keepReserve: 0 },
      factions: { ...base.config.factions, priority: ["CyberSec"], repTargets: {} },
    },
    sleeves,
  );
  const buy = (name: "GEN" | "GEN2"): void => {
    fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 10_000 });
    expect(fake.ns.singularity.purchaseAugmentation("CyberSec", name)).toBe(true);
  };
  return { fake, config, buy };
}

/**
 * Seven ticks: 0–2 normal, 3 and 4 install ticks (back to back, so tick 4
 * follows a tick with no launch result), 5–6 normal. Returns the status file
 * as written by each tick.
 */
async function runPastResets(
  fake: FakeNsHandle,
  config: Config,
  buy: (name: "GEN" | "GEN2") => void,
): Promise<Status[]> {
  const byTick: Status[] = [];
  await run(fake, config, 7, {
    afterTick: (tick) => {
      byTick.push(statusFile(fake));
      if (tick === 3) {
        buy("GEN");
      }
      if (tick === 4) {
        buy("GEN2");
      }
    },
  });
  return byTick;
}

const installCalls = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "singularity.installAugmentations");

describe("the launcher state carries across reset ticks (loop.ts previous.sleevesState)", () => {
  it("override-false BN10 past two install ticks: one state line, never coordination, disabled, no exec", async () => {
    const { fake, config, buy } = installWorld({ bitnodeOverrides: { "10": { enabled: false } } });

    const byTick = await runPastResets(fake, config, buy);

    expect(byTick).toHaveLength(7);
    // Ticks 3 and 4 really were reset ticks: two installs, and no launcher record.
    expect(installCalls(fake)).toHaveLength(2);
    expect(byTick[3]?.sleeves).toBeUndefined();
    expect(byTick[4]?.sleeves).toBeUndefined();
    // No coordination on any tick, including both reset ticks and after them.
    expect(byTick.map((status) => status.coordination)).toEqual(Array(7).fill(undefined));
    // Every tick with a launch check reports disabled with the override reason.
    const disabled = { state: "disabled", reason: "sleeves.bitnodeOverrides.10.enabled is false" };
    for (const index of [0, 1, 2, 5, 6]) {
      expect(byTick[index]?.sleeves).toEqual(disabled);
    }
    // Exactly one state line in total: no re-print after the resets.
    expect(fake.inspect().printLogs.filter((line) => line.startsWith("sleeves:"))).toEqual([
      "sleeves: disabled — sleeves.bitnodeOverrides.10.enabled is false",
    ]);
    expect(workerExecs(fake)).toEqual([]);
    expect(fake.counters.sleeveCalls).toBe(0);
  });

  it("override-true BN10 with the base off: coordination is written on both reset ticks and after", async () => {
    const { fake, config, buy } = installWorld({
      enabled: false,
      bitnodeOverrides: { "10": { enabled: true } },
    });

    const byTick = await runPastResets(fake, config, buy);

    expect(installCalls(fake)).toHaveLength(2);
    expect(byTick[0]?.sleeves).toMatchObject({ state: "launched" });
    expect(byTick[2]?.sleeves).toMatchObject({ state: "running" });
    expect(byTick[3]?.sleeves).toBeUndefined();
    expect(byTick[4]?.sleeves).toBeUndefined();
    // The enabled state follows the launcher, not the base `enabled: false`,
    // on every tick — the second reset tick included.
    byTick.forEach((status, index) => {
      expect(status.coordination, `tick ${index}`).toBeDefined();
      expect(status.coordination?.at, `tick ${index}`).toBe(status.updatedAt);
    });
    // Install kills the worker; the first tick after the resets relaunches it.
    expect(byTick[5]?.sleeves).toMatchObject({ state: "launched" });
    expect(workerExecs(fake)).toHaveLength(2);
    expect(
      fake.inspect().printLogs.filter((line) => /^sleeves: (disabled|unavailable)/.test(line)),
    ).toEqual([]);
  });
});
