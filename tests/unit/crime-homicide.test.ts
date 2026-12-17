import { describe, expect, it } from "vitest";
import {
  ConfigError,
  DEFAULTS as SCHEMA_DEFAULTS,
  validateConfig,
} from "../../packages/config-schema/src/index.ts";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import { mergeConfig } from "../../packages/suite/src/config/load.ts";
import {
  HOMICIDE_CRIME,
  buildCrimeStatus,
  crimeKillsWarning,
  homicideRequired,
  observationAfterExecution,
  parseCrimeSignal,
} from "../../packages/suite/src/crime/signal.ts";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act.ts";
import { decide } from "../../packages/suite/src/orchestrator/decide.ts";
import {
  createLedger,
  recordAugmentationPurchase,
} from "../../packages/suite/src/orchestrator/ledger.ts";
import { runOrchestrator, runTick } from "../../packages/suite/src/orchestrator/loop.ts";
import { STATUS_PATH } from "../../packages/suite/src/orchestrator/signal.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture, withSleeveWorld } from "../../packages/suite/src/testing/fixtures.ts";
import {
  GEN1,
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
  makeServer,
} from "./orchestrator-fixtures.ts";

describe("crime config", () => {
  it("defaults to enabled with a 30-kill target and merges partial overrides", () => {
    expect(DEFAULTS.crime).toEqual({
      enabled: true,
      targetKills: 30,
      signalMaxAgeMs: 60_000,
    });
    const { config, warnings } = mergeConfig({ crime: { targetKills: 12 } });
    expect(warnings).toEqual([]);
    expect(config.crime).toEqual({
      enabled: true,
      targetKills: 12,
      signalMaxAgeMs: 60_000,
    });
    expect(validateConfig(config)).toEqual(config);
  });

  it("rejects an out-of-bounds or unknown crime setting", () => {
    expect(() =>
      validateConfig({
        ...SCHEMA_DEFAULTS,
        crime: { ...SCHEMA_DEFAULTS.crime, targetKills: -1 },
      }),
    ).toThrow(ConfigError);
    expect(() =>
      validateConfig({
        ...SCHEMA_DEFAULTS,
        crime: { ...SCHEMA_DEFAULTS.crime, surprise: true },
      }),
    ).toThrow(ConfigError);
  });
});

describe("crime signal", () => {
  it("derives required and active flags from the player's kills and work", () => {
    const base = makeObservation({
      player: {
        money: 1_000,
        hackingLevel: 1,
        portOpeners: [],
        numPeopleKilled: 7,
        currentWork: { type: "CRIME", crimeType: HOMICIDE_CRIME },
      },
    });
    expect(buildCrimeStatus(base, DEFAULTS)).toEqual({
      required: true,
      crime: HOMICIDE_CRIME,
      kills: 7,
      targetKills: 30,
      active: true,
    });
    expect(buildCrimeStatus(base, {
      ...DEFAULTS,
      crime: { ...DEFAULTS.crime, enabled: false },
    }).required).toBe(false);
    expect(buildCrimeStatus(
      {
        ...base,
        player: { ...base.player, numPeopleKilled: 30, currentWork: null },
      },
      DEFAULTS,
    )).toEqual({
      required: false,
      crime: HOMICIDE_CRIME,
      kills: 30,
      targetKills: 30,
      active: false,
    });
    expect(
      buildCrimeStatus(
        { ...base, player: { ...base.player, numPeopleKilled: 0 }, singularityAvailable: false },
        DEFAULTS,
      ).required,
    ).toBe(false);
  });

  it("parses fresh signals and treats missing, malformed or stale ones as no deferral", () => {
    const status = JSON.stringify({
      updatedAt: 1_000,
      crime: {
        required: true,
        crime: HOMICIDE_CRIME,
        kills: 3,
        targetKills: 30,
        active: true,
      },
    });
    expect(parseCrimeSignal(status, 2_000, 60_000)).toEqual({
      required: true,
      signal: {
        required: true,
        crime: HOMICIDE_CRIME,
        kills: 3,
        targetKills: 30,
        active: true,
      },
      why: null,
    });
    expect(parseCrimeSignal(status, 70_000, 60_000)).toMatchObject({
      required: false,
      why: expect.stringContaining("stale"),
    });
    expect(parseCrimeSignal(JSON.stringify({ updatedAt: 1_000 }), 1_000, 60_000)).toMatchObject({
      required: false,
      why: expect.stringContaining("no crime signal"),
    });
    expect(parseCrimeSignal(JSON.stringify({
      updatedAt: 1_000,
      crime: { required: "yes" },
    }), 1_000, 60_000)).toMatchObject({
      required: false,
      why: expect.stringContaining("malformed"),
    });
    expect(parseCrimeSignal(null, 0, 60_000)).toMatchObject({ required: false });
    expect(homicideRequired(undefined, DEFAULTS.crime)).toBe(false);
    expect(homicideRequired(0, DEFAULTS.crime)).toBe(true);
    expect(homicideRequired(30, DEFAULTS.crime)).toBe(false);

    const unknownKills = makeObservation({
      player: { money: 1_000, hackingLevel: 1, portOpeners: [] },
    });
    expect(crimeKillsWarning(unknownKills, DEFAULTS)).toMatch(/numPeopleKilled unavailable/);
    expect(
      crimeKillsWarning(
        { ...unknownKills, singularityAvailable: false },
        DEFAULTS,
      ),
    ).toBeUndefined();
  });

  it("projects executed crime changes into the post-tick status state", () => {
    const idle = makeObservation({
      player: { money: 1_000, hackingLevel: 1, portOpeners: [], numPeopleKilled: 0, currentWork: null },
    });
    const committed = observationAfterExecution(
      idle,
      [{ type: "commitCrime", crime: HOMICIDE_CRIME, reason: "test" }],
      [{ action: "commitCrime", ok: true, detail: "ok" }],
    );
    expect(committed.player.currentWork).toEqual({ type: "CRIME", crimeType: HOMICIDE_CRIME });
    expect(buildCrimeStatus(committed, DEFAULTS)).toMatchObject({
      required: true,
      kills: 0,
      active: true,
    });

    const working = makeObservation({
      player: {
        money: 1_000,
        hackingLevel: 1,
        portOpeners: [],
        numPeopleKilled: 30,
        currentWork: { type: "CRIME", crimeType: HOMICIDE_CRIME },
      },
    });
    const stopped = observationAfterExecution(
      working,
      [{ type: "stopAction", reason: "target met" }],
      [{ action: "stopAction", ok: true, detail: "target met" }],
    );
    expect(buildCrimeStatus(stopped, DEFAULTS)).toMatchObject({
      required: false,
      active: false,
    });

    const reset = observationAfterExecution(
      working,
      [{ type: "installAugmentations", names: [GEN1], reason: "install" }],
      [{ action: "installAugmentations", ok: true, detail: "installed" }],
    );
    expect(reset.player).toMatchObject({ numPeopleKilled: 0, currentWork: null });
    expect(buildCrimeStatus(reset, DEFAULTS)).toMatchObject({
      required: true,
      kills: 0,
      active: false,
    });
    expect(
      buildCrimeStatus(reset, DEFAULTS, { bitnodeComplete: true }).required,
    ).toBe(false);
  });
});

describe("orchestrator Homicide decision", () => {
  const repSetup = () => {
    const observation = makeObservation({
      player: {
        money: 1_000_000_000,
        hackingLevel: 10,
        portOpeners: [],
        numPeopleKilled: 0,
      },
      factions: [makeFaction({ name: "CyberSec", rep: 0, augmentations: [GEN1] })],
      augmentations: [
        makeAugmentation({
          name: GEN1,
          price: 70_000_000,
          repRequirement: 10_000,
          factions: ["CyberSec"],
        }),
      ],
    });
    const config = makeConfig({
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 10_000 } },
      augmentations: { priority: [GEN1], keepReserve: 0 },
    });
    return { observation, config };
  };

  it("replaces faction work with Homicide until the configured kill target is met", () => {
    const { observation, config } = repSetup();
    const decision = decide(observation, config, createLedger("run", 0));

    expect(decision.phase).toBe("rep");
    expect(decision.actions[0]).toMatchObject({ type: "commitCrime", crime: HOMICIDE_CRIME });
    expect(decision.actions.some((action) => action.type === "workForFaction")).toBe(false);
    expect(decision.nextGoal).toContain("30");
    expect(decision.nextGoal).toContain(HOMICIDE_CRIME);
    expect(decision.reason).toContain("crime.targetKills=30");

    const met = decide(
      {
        ...observation,
        player: { ...observation.player, numPeopleKilled: 30 },
      },
      config,
      createLedger("run", 0),
    );
    expect(met.actions[0]).toMatchObject({ type: "workForFaction", faction: "CyberSec" });
    expect(met.actions.some((action) => action.type === "commitCrime")).toBe(false);

    const disabled = decide(observation, {
      ...config,
      crime: { ...config.crime, enabled: false },
    }, createLedger("run", 0));
    expect(disabled.actions[0]).toMatchObject({ type: "workForFaction" });
  });

  it("keeps economic actions running alongside Homicide", () => {
    const observation = makeObservation({
      player: {
        money: 1_000,
        hackingLevel: 1,
        portOpeners: [],
        numPeopleKilled: 0,
      },
      servers: [
        makeServer({
          hostname: "n00dles",
          hasAdminRights: true,
          moneyAvailable: 1_750_000,
          moneyMax: 1_750_000,
        }),
      ],
    });
    const decision = decide(observation, makeConfig(), createLedger("run", 0));
    expect(decision.actions.map((action) => action.type)).toEqual(
      expect.arrayContaining(["runBatches", "upgradeCapacity", "commitCrime"]),
    );
  });

  it("does not add Homicide when singularity is locked", () => {
    const locked = makeObservation({
      player: {
        money: 1_000,
        hackingLevel: 1,
        portOpeners: [],
        numPeopleKilled: 0,
      },
      singularityAvailable: false,
    });
    expect(
      decide(locked, makeConfig(), createLedger("run", 0)).actions.some(
        (action) => action.type === "commitCrime",
      ),
    ).toBe(false);
  });

  it("withholds install and world-daemon destruction until the kill target is met", () => {
    const installObservation = makeObservation({
      player: {
        money: 1_000_000_000,
        hackingLevel: 10,
        portOpeners: [],
        numPeopleKilled: 0,
      },
      ownedAugmentations: [GEN1],
    });
    const installConfig = makeConfig({
      spending: { ...makeConfig().spending, augmentations: { cap: 1 } },
      augmentations: { priority: [GEN1], keepReserve: 0 },
    });
    const ledger = recordAugmentationPurchase(
      createLedger("run", 0),
      GEN1,
      "CyberSec",
      1_000,
    );
    const installBlocked = decide(installObservation, installConfig, ledger);
    expect(installBlocked.actions[0]).toMatchObject({
      type: "commitCrime",
      crime: HOMICIDE_CRIME,
    });
    expect(installBlocked.actions.some((action) => action.type === "installAugmentations")).toBe(
      false,
    );
    const installAllowed = decide(
      { ...installObservation, player: { ...installObservation.player, numPeopleKilled: 30 } },
      installConfig,
      ledger,
    );
    expect(installAllowed.actions).toEqual([
      expect.objectContaining({ type: "installAugmentations" }),
    ]);

    const daemonObservation = makeObservation({
      player: {
        money: 0,
        hackingLevel: 3_000,
        portOpeners: [],
        numPeopleKilled: 0,
      },
      servers: [
        makeServer({
          hostname: "w0r1d_d43m0n",
          hasAdminRights: true,
          requiredHackingSkill: 3_000,
        }),
      ],
      installedAugmentations: ["The Red Pill"],
      ownedAugmentations: ["The Red Pill"],
    });
    const daemonConfig = makeConfig();
    const daemonLedger = createLedger("run", 0);
    const daemonBlocked = decide(daemonObservation, daemonConfig, daemonLedger);
    expect(daemonBlocked.actions[0]).toMatchObject({
      type: "commitCrime",
      crime: HOMICIDE_CRIME,
    });
    expect(daemonBlocked.actions.some((action) => action.type === "hackWorldDaemon")).toBe(false);
    const daemonAllowed = decide(
      { ...daemonObservation, player: { ...daemonObservation.player, numPeopleKilled: 30 } },
      daemonConfig,
      daemonLedger,
    );
    expect(daemonAllowed.actions).toEqual([
      expect.objectContaining({ type: "hackWorldDaemon" }),
    ]);
  });

  it("stops an active Homicide after the target is reached or the objective is disabled", () => {
    const farmObservation = makeObservation({
      player: {
        money: 1_000,
        hackingLevel: 1,
        portOpeners: [],
        numPeopleKilled: 30,
        currentWork: { type: "CRIME", crimeType: HOMICIDE_CRIME },
      },
      servers: [
        makeServer({
          hostname: "n00dles",
          hasAdminRights: true,
          moneyAvailable: 1_750_000,
          moneyMax: 1_750_000,
        }),
      ],
    });
    const config = makeConfig();
    const met = decide(farmObservation, config, createLedger("run", 0));
    expect(met.actions).toContainEqual(
      expect.objectContaining({ type: "stopAction" }),
    );
    const disabled = decide(
      { ...farmObservation, player: { ...farmObservation.player, numPeopleKilled: 0 } },
      { ...config, crime: { ...config.crime, enabled: false } },
      createLedger("run", 0),
    );
    expect(disabled.actions).toContainEqual(
      expect.objectContaining({ type: "stopAction" }),
    );
    const below = decide(
      { ...farmObservation, player: { ...farmObservation.player, numPeopleKilled: 0 } },
      config,
      createLedger("run", 0),
    );
    expect(below.actions.some((action) => action.type === "stopAction")).toBe(false);
    expect(below.actions).toContainEqual(
      expect.objectContaining({ type: "commitCrime", crime: HOMICIDE_CRIME }),
    );
  });
});

describe("Homicide action execution and reset cycle", () => {
  it("commits Homicide once and never restarts an already active Homicide", async () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setPeopleKilled(0);
    const executor = createActionExecutor(fake.ns, { config: fixture.config });
    const observation = makeObservation({
      player: {
        money: 1_000,
        hackingLevel: 1,
        portOpeners: [],
        numPeopleKilled: 0,
        currentWork: null,
      },
    });
    const action = {
      type: "commitCrime",
      crime: HOMICIDE_CRIME,
      reason: "test",
    } as const;

    const first = await executor.execute(
      {
        phase: "money",
        target: null,
        nextGoal: "test",
        reason: "test",
        actions: [action],
        warnings: [],
        thresholds: {},
        parked: false,
      },
      { observation, ledger: createLedger("run", 0), now: 1_000 },
    );
    expect(first.results[0]).toMatchObject({ ok: true, action: "commitCrime" });
    expect(
      fake.calls.filter((call) => call.method === "singularity.commitCrime").map((call) => call.args),
    ).toEqual([[HOMICIDE_CRIME]]);
    expect(fake.ns.singularity.getCurrentWork()).toMatchObject({
      type: "CRIME",
      crimeType: HOMICIDE_CRIME,
    });

    const second = await executor.execute(
      {
        phase: "money",
        target: null,
        nextGoal: "test",
        reason: "test",
        actions: [action],
        warnings: [],
        thresholds: {},
        parked: false,
      },
      {
        observation: { ...observation, player: { ...observation.player, currentWork: { type: "CRIME", crimeType: HOMICIDE_CRIME } } },
        ledger: createLedger("run", 0),
        now: 2_000,
      },
    );
    expect(second.results[0]).toMatchObject({ ok: true, action: "commitCrime" });
    expect(second.results[0]?.detail).toMatch(/already committing Homicide/);
    expect(fake.calls.filter((call) => call.method === "singularity.commitCrime")).toHaveLength(1);
  });

  it("warns in status when the player kill counter cannot be read", async () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const ns = new Proxy(fake.ns, {
      get(target, prop, receiver) {
        if (prop === "getPlayer") {
          return () => {
            const player = { ...(target.getPlayer() as unknown as Record<string, unknown>) };
            delete player["numPeopleKilled"];
            return player;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as typeof fake.ns;
    const config = fixture.config;
    const result = await runTick({
      ns,
      config,
      ledger: createLedger("run", 0),
      runId: "crime-warning",
      tick: 0,
      now: 1_000,
      executor: createActionExecutor(ns, {
        config,
        batchLauncher: () => ({ launched: 0 }),
      }),
    });
    expect(result.status.warnings.join(" ")).toMatch(/numPeopleKilled unavailable/);
  });

  it("credits kills over time, stops when work changes, and resets kills on prestige", () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setPeopleKilled(0);
    fake.mutate.setFaction("CyberSec", { member: true, invited: true });
    fake.mutate.giveProgram("BruteSSH.exe");
    expect(fake.ns.singularity.commitCrime(HOMICIDE_CRIME)).toBe(3_000);
    fake.clock.advance(3_000);
    expect(fake.ns.getPlayer().numPeopleKilled).toBe(1);
    fake.clock.advance(6_000);
    expect(fake.ns.getPlayer().numPeopleKilled).toBe(3);
    expect(() => fake.ns.singularity.commitCrime("Not a crime")).toThrow(/Invalid crime/);

    // Fixture CyberSec offers hacking; switching work cancels the crime progress.
    expect(fake.ns.singularity.workForFaction("CyberSec", "hacking")).toBe(true);
    expect(fake.ns.singularity.getCurrentWork()).toMatchObject({ type: "FACTION" });
    fake.clock.advance(30_000);
    expect(fake.ns.getPlayer().numPeopleKilled).toBe(3);

    fake.ns.singularity.installAugmentations();
    expect(fake.ns.getPlayer().numPeopleKilled).toBe(0);
    expect(fake.ns.singularity.getCurrentWork()).toBeNull();

    // stopAction clears an active crime and returns false when already idle.
    expect(fake.ns.singularity.commitCrime(HOMICIDE_CRIME)).toBe(3_000);
    expect(fake.ns.singularity.stopAction()).toBe(true);
    expect(fake.ns.singularity.getCurrentWork()).toBeNull();
    expect(fake.ns.singularity.stopAction()).toBe(false);
  });

  it("re-engages Homicide after the target and again after an augmentation reset", async () => {
    const base = withSleeveWorld(loadBn1Fixture("sf4"), {
      bitNode: 1,
      sourceFile10: 0,
      sleeves: [],
      factions: [{ name: "CyberSec", member: true, offers: ["hacking", "field", "security"] }],
    });
    const fake = createFakeNs({ fixture: base, scriptRam: {} });
    fake.mutate.setPeopleKilled(0);
    fake.mutate.setFaction("CyberSec", { member: true, invited: true, rep: 0 });
    const config = {
      ...base.config,
      crime: { ...base.config.crime, targetKills: 2 },
      factions: {
        ...base.config.factions,
        priority: ["CyberSec"],
        repTargets: { CyberSec: 1_000 },
      },
      augmentations: {
        ...base.config.augmentations,
        priority: ["Neurotrainer I"],
        keepReserve: 0,
      },
    };

    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "crime-cycle",
      now: () => fake.clock.now(),
      maxTicks: 8,
      tickDelayMs: 1_000,
      sleep: async (ms) => {
        await fake.clock.advance(ms);
      },
    });

    expect(fake.calls.filter((call) => call.method === "singularity.commitCrime")).toHaveLength(1);
    expect(
      fake.calls
        .filter((call) => call.method === "singularity.commitCrime")
        .map((call) => call.args),
    ).toEqual([[HOMICIDE_CRIME]]);
    const afterTarget = JSON.parse(fake.ns.read(STATUS_PATH)) as {
      crime?: { required: boolean; kills: number };
      nextGoal: string;
    };
    expect(fake.ns.getPlayer().numPeopleKilled).toBe(2);
    expect(afterTarget.crime?.required).toBe(false);
    expect(fake.calls.filter((call) => call.method === "singularity.workForFaction")).toHaveLength(1);

    // Prestige resets kills to zero; the very next tick must resume Homicide.
    fake.ns.singularity.installAugmentations();
    expect(fake.ns.getPlayer().numPeopleKilled).toBe(0);
    await runOrchestrator({
      ns: fake.ns,
      config,
      runId: "crime-cycle-after-reset",
      now: () => fake.clock.now(),
      maxTicks: 1,
      tickDelayMs: 0,
    });
    expect(fake.calls.filter((call) => call.method === "singularity.commitCrime")).toHaveLength(2);
    const afterReset = JSON.parse(fake.ns.read(STATUS_PATH)) as {
      crime?: { required: boolean; kills: number; active: boolean };
    };
    expect(afterReset.crime).toMatchObject({
      required: true,
      kills: 0,
      targetKills: 2,
      active: true,
    });
  });
});
