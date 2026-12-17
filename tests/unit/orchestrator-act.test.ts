import { describe, expect, it } from "vitest";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import {
  LEDGER_PATH,
  createLedger,
  recordAugmentationPurchase,
} from "../../packages/suite/src/orchestrator/ledger";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import type { Decision } from "../../packages/suite/src/orchestrator/types";
import { createFakeNs, type FakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { GEN1, WORLD_DAEMON, makeConfig, makeObservation } from "./orchestrator-fixtures";

function setup() {
  const fixture = loadBn1Fixture("sf4");
  const fake = createFakeNs({ fixture, scriptRam: {} });
  return { fixture, fake };
}

function decision(actions: Decision["actions"], phase: Decision["phase"] = "augments"): Decision {
  return {
    phase,
    target: null,
    nextGoal: "test",
    reason: "test decision",
    actions,
    warnings: [],
    thresholds: {},
    parked: false,
  };
}

const ACTION_METHODS = new Set([
  "brutessh",
  "ftpcrack",
  "relaysmtp",
  "httpworm",
  "sqlinject",
  "nuke",
  "singularity.purchaseTor",
  "singularity.purchaseProgram",
]);

/** Game-mutating calls only; reads and logs are not actions. */
function actionCalls(fake: { readonly calls: readonly { readonly method: string }[] }): string[] {
  return fake.calls.map((call) => call.method).filter((method) => ACTION_METHODS.has(method));
}

function failingWrite(ns: FakeNs): FakeNs {
  return new Proxy(ns, {
    get(target, prop, receiver) {
      if (prop === "write") {
        return (): void => {
          throw new Error("disk full");
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as FakeNs;
}

/**
 * Fails every `write` after `successes` successful ones, mirroring a disk that
 * accepted the engaged write but rejected the completion write.
 */
function failingWriteAfter(ns: FakeNs, successes: number): FakeNs {
  let writes = 0;
  return new Proxy(ns, {
    get(target, prop, receiver) {
      if (prop === "write") {
        return (...args: [string, string, ("w" | "a")?]): void => {
          writes += 1;
          if (writes > successes) {
            throw new Error("disk full");
          }
          target.write(...args);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as FakeNs;
}

describe("orchestrator action executor", () => {
  it("buys a cloud server from a standalone purchaseCloudServer action", async () => {
    const { fake } = setup();
    fake.mutate.setMoney(1_000_000);
    const config = makeConfig({
      spending: {
        ...makeConfig().spending,
        reserve: 0,
        cloudServers: { cap: 1 },
      },
      augmentations: { keepReserve: 0 },
    });
    const executor = createActionExecutor(fake.ns, { config });

    const result = await executor.execute(
      decision([{ type: "purchaseCloudServer", reason: "cloud cap room" }], "rep"),
      { observation: makeObservation(), ledger: createLedger("run", 0), now: 9_000 },
    );

    expect(result.results[0]).toMatchObject({
      action: "purchaseCloudServer",
      ok: true,
      detail: expect.stringContaining("bought pserv-0 8GB"),
    });
    expect(fake.ns.getPurchasedServers()).toEqual(["pserv-0"]);
  });

  it("reports ok false and a warning when the game rejects an allowed cloud purchase", async () => {
    const { fake } = setup();
    fake.mutate.setMoney(1_000_000);
    const config = makeConfig({
      spending: {
        ...makeConfig().spending,
        reserve: 0,
        cloudServers: { cap: 1 },
      },
      augmentations: { keepReserve: 0 },
    });
    const rejecting = new Proxy(fake.ns, {
      get(target, prop, receiver) {
        if (prop === "cloud") {
          return new Proxy(target.cloud, {
            get(cloud, key, cloudReceiver) {
              if (key === "purchaseServer") {
                return (): string => "";
              }
              return Reflect.get(cloud, key, cloudReceiver);
            },
          });
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const executor = createActionExecutor(rejecting, { config });

    const result = await executor.execute(
      decision([{ type: "purchaseCloudServer", reason: "cloud cap room" }], "rep"),
      { observation: makeObservation(), ledger: createLedger("run", 0), now: 9_000 },
    );

    expect(result.results[0]?.ok).toBe(false);
    expect(result.results[0]?.warning).toMatch(/cloud server purchase failed after budget allowed/);
    expect(result.warnings.join(" ")).toMatch(/cloud server purchase failed after budget allowed/);
    expect(fake.ns.getPurchasedServers()).toEqual([]);
  });

  it("writes the ledger before installing augmentations", async () => {
    const { fixture, fake } = setup();
    const executor = createActionExecutor(fake.ns, { config: fixture.config });
    const observation = makeObservation({ ownedAugmentations: [GEN1] });

    const result = await executor.execute(
      decision([
        {
          type: "installAugmentations",
          names: [GEN1],
          reason: "install before the reset",
        },
      ]),
      { observation, ledger: createLedger("run", 0), now: 9_000 },
    );

    expect(result.results[0]).toMatchObject({ ok: true, action: "installAugmentations" });
    const methods = fake.calls.map((call) => call.method);
    expect(methods).toEqual(["write", "singularity.installAugmentations"]);
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      augmentations: { name: string; installedAt: number | null }[];
    };
    expect(onDisk.augmentations).toEqual([
      expect.objectContaining({ name: GEN1, installedAt: 9_000 }),
    ]);
    expect(result.events).toEqual([{ type: "augmentationInstalled", names: [GEN1], at: 9_000 }]);
  });

  it("refuses to install when the ledger write fails", async () => {
    const { fixture, fake } = setup();
    const executor = createActionExecutor(failingWrite(fake.ns), { config: fixture.config });
    const observation = makeObservation({ ownedAugmentations: [GEN1] });

    const result = await executor.execute(
      decision([{ type: "installAugmentations", names: [GEN1], reason: "install" }]),
      { observation, ledger: createLedger("run", 0), now: 9_000 },
    );

    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/durable ledger write/i);
    expect(fake.calls.some((call) => call.method === "singularity.installAugmentations")).toBe(
      false,
    );
    expect(fake.inspect().installedAugmentations).toEqual([]);
  });

  it("records a purchase in the ledger and emits an event", async () => {
    const { fake } = setup();
    fake.mutate.setMoney(1_000_000_000);
    fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 10_000 });
    const executor = createActionExecutor(fake.ns, {
      config: makeConfig({ spending: { reserve: 0 }, augmentations: { keepReserve: 0 } }),
    });
    const ledger = createLedger("run", 0);

    const result = await executor.execute(
      decision([
        {
          type: "purchaseAugmentation",
          faction: "CyberSec",
          name: GEN1,
          price: 70_000_000,
          reason: "affordable",
        },
      ]),
      {
        observation: makeObservation({
          player: { money: 1_000_000_000, hackingLevel: 1, portOpeners: [] },
        }),
        ledger,
        now: 7_000,
      },
    );

    expect(result.results[0]?.ok).toBe(true);
    expect(result.ledger.augmentations).toEqual([
      expect.objectContaining({ name: GEN1, faction: "CyberSec", installedAt: null }),
    ]);
    expect(result.events).toEqual([{ type: "augmentationPurchased", name: GEN1, at: 7_000 }]);
    expect(fake.inspect().purchasedAugmentations).toEqual([GEN1]);
    expect(JSON.parse(fake.fs.read(LEDGER_PATH))).toEqual(result.ledger);
  });

  it("does not double-buy an augmentation already recorded and owned", async () => {
    const { fixture, fake } = setup();
    fake.mutate.setMoney(1_000_000_000);
    fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 10_000 });
    const executor = createActionExecutor(fake.ns, { config: fixture.config });
    const ledger = recordAugmentationPurchase(createLedger("run", 0), GEN1, "CyberSec", 1);
    const observation = makeObservation({ ownedAugmentations: [GEN1] });

    const result = await executor.execute(
      decision([
        {
          type: "purchaseAugmentation",
          faction: "CyberSec",
          name: GEN1,
          price: 70_000_000,
          reason: "retry",
        },
      ]),
      { observation, ledger, now: 8_000 },
    );

    // The game refuses the repeat; the executor reports it instead of swallowing it.
    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/refused/i);
    expect(fake.inspect().purchasedAugmentations).toEqual([]);
  });

  it("opens owned ports and nukes the target", async () => {
    const { fixture, fake } = setup();
    fake.mutate.setHacking(54);
    fake.mutate.giveProgram("BruteSSH.exe");
    const executor = createActionExecutor(fake.ns, { config: fixture.config });
    const observation = makeObservation({
      player: { money: 1_000, hackingLevel: 54, portOpeners: ["BruteSSH.exe"] },
      servers: [
        {
          ...makeObservation().servers[0]!,
          hostname: "CSEC",
          requiredHackingSkill: 54,
          numOpenPortsRequired: 1,
        },
      ],
    });

    const result = await executor.execute(
      decision([{ type: "rootServer", target: "CSEC", reason: "one port" }], "money"),
      { observation, ledger: createLedger("run", 0), now: 1 },
    );

    expect(result.results[0]?.ok).toBe(true);
    expect(actionCalls(fake)).toEqual(["brutessh", "nuke"]);
    expect(fake.inspect().servers.find((s) => s.hostname === "CSEC")?.hasAdminRights).toBe(true);
  });

  it("opens all five port openers in canonical order before nuking", async () => {
    const { fixture, fake } = setup();
    const canonical = [
      "BruteSSH.exe",
      "FTPCrack.exe",
      "relaySMTP.exe",
      "HTTPWorm.exe",
      "SQLInject.exe",
    ];
    for (const program of canonical) {
      fake.mutate.giveProgram(program);
    }
    const executor = createActionExecutor(fake.ns, { config: fixture.config });
    const observation = makeObservation({
      player: { money: 1_000, hackingLevel: 1, portOpeners: canonical },
      servers: [
        {
          ...makeObservation().servers[0]!,
          hostname: "CSEC",
          requiredHackingSkill: 1,
          numOpenPortsRequired: 5,
        },
      ],
    });

    const result = await executor.execute(
      decision([{ type: "rootServer", target: "CSEC", reason: "five ports" }], "money"),
      { observation, ledger: createLedger("run", 0), now: 1 },
    );

    expect(result.results[0]?.ok).toBe(true);
    expect(actionCalls(fake)).toEqual([
      "brutessh",
      "ftpcrack",
      "relaysmtp",
      "httpworm",
      "sqlinject",
      "nuke",
    ]);
    expect(
      fake.calls.filter((call) => actionCalls(fake).includes(call.method)).map((call) => call.args),
    ).toEqual([["CSEC"], ["CSEC"], ["CSEC"], ["CSEC"], ["CSEC"], ["CSEC"]]);
    expect(fake.inspect().servers.find((s) => s.hostname === "CSEC")?.hasAdminRights).toBe(true);
  });

  it("acquires a missing port program within budget before rooting", async () => {
    const { fake } = setup();
    fake.mutate.setMoney(1_000_000);
    const executor = createActionExecutor(fake.ns, {
      config: makeConfig({ spending: { reserve: 0 }, augmentations: { keepReserve: 0 } }),
    });
    const observation = makeObservation({
      player: { money: 1_000_000, hackingLevel: 54, portOpeners: [] },
      servers: [
        {
          ...makeObservation().servers[0]!,
          hostname: "CSEC",
          requiredHackingSkill: 54,
          numOpenPortsRequired: 1,
          openPortCount: 0,
        },
      ],
    });

    const result = await executor.execute(
      decision([{ type: "rootServer", target: "CSEC", reason: "one port" }], "money"),
      { observation, ledger: createLedger("run", 0), now: 1 },
    );

    expect(result.results[0]?.ok).toBe(true);
    expect(actionCalls(fake)).toEqual([
      "singularity.purchaseTor",
      "singularity.purchaseProgram",
      "brutessh",
      "nuke",
    ]);
    // TOR access (200k) plus BruteSSH (500k) stays inside the 1M reserve budget.
    expect(fake.inspect().money).toBe(300_000);
    expect(fake.inspect().servers.find((s) => s.hostname === "CSEC")?.hasAdminRights).toBe(true);
  });

  it("parks the root action when a nonzero reserve leaves too little budget", async () => {
    const { fake } = setup();
    fake.mutate.setMoney(1_000_000);
    const executor = createActionExecutor(fake.ns, {
      config: makeConfig({ spending: { reserve: 600_000 }, augmentations: { keepReserve: 0 } }),
    });
    const observation = makeObservation({
      player: { money: 1_000_000, hackingLevel: 1, portOpeners: [] },
      servers: [
        {
          ...makeObservation().servers[0]!,
          hostname: "CSEC",
          requiredHackingSkill: 1,
          numOpenPortsRequired: 1,
          openPortCount: 0,
        },
      ],
    });

    const result = await executor.execute(
      decision([{ type: "rootServer", target: "CSEC", reason: "one port" }], "money"),
      { observation, ledger: createLedger("run", 0), now: 1 },
    );

    // Budget 400k < BruteSSH 500k: no darkweb, opener or nuke call happens.
    expect(result.results[0]?.ok).toBe(false);
    expect(actionCalls(fake)).toEqual([]);
    expect(fake.inspect().money).toBe(1_000_000);
    expect(fake.inspect().servers.find((s) => s.hostname === "CSEC")?.hasAdminRights).toBe(false);
  });

  it("uses the larger of spending.reserve and augmentations.keepReserve when rooting", async () => {
    const config = makeConfig({
      spending: { reserve: 0 },
      augmentations: { keepReserve: 900_000 },
    });
    const target = {
      ...makeObservation().servers[0]!,
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
      openPortCount: 0,
    };
    const rootDecision = decision(
      [{ type: "rootServer", target: "CSEC", reason: "one port" }],
      "money",
    );

    // Decision-time money 1M -> effective budget 100k: no acquisition plan,
    // even though the live balance (1.2M) could cover TOR. A bare
    // spending.reserve would compute a 1M budget and reach purchaseTor.
    const stale = setup();
    stale.fake.mutate.setMoney(1_200_000);
    const staleExecutor = createActionExecutor(stale.fake.ns, { config });
    const staleObservation = makeObservation({
      player: { money: 1_000_000, hackingLevel: 1, portOpeners: [] },
      servers: [target],
    });
    const staleResult = await staleExecutor.execute(rootDecision, {
      observation: staleObservation,
      ledger: createLedger("run", 0),
      now: 1,
    });

    expect(staleResult.results[0]?.ok).toBe(false);
    expect(actionCalls(stale.fake)).toEqual([]);
    expect(stale.fake.inspect().money).toBe(1_200_000);

    // Decision-time money 2M -> effective budget 1.1M: the plan reaches TOR,
    // but the live 900k floor refuses the program purchase. A bare
    // spending.reserve would let the program, opener and nuke through and
    // drain the balance to 500k.
    const live = setup();
    live.fake.mutate.setMoney(1_200_000);
    const liveExecutor = createActionExecutor(live.fake.ns, { config });
    const liveObservation = makeObservation({
      player: { money: 2_000_000, hackingLevel: 1, portOpeners: [] },
      servers: [target],
    });
    const liveResult = await liveExecutor.execute(rootDecision, {
      observation: liveObservation,
      ledger: createLedger("run", 0),
      now: 1,
    });

    expect(liveResult.results[0]?.ok).toBe(false);
    expect(actionCalls(live.fake)).toEqual(["singularity.purchaseTor"]);
    expect(live.fake.inspect().money).toBe(1_000_000);
    expect(live.fake.inspect().money).toBeGreaterThanOrEqual(900_000);
    expect(live.fake.inspect().servers.find((s) => s.hostname === "CSEC")?.hasAdminRights).toBe(
      false,
    );
  });

  it("refuses a purchase that would breach the configured reserve", async () => {
    const { fake } = setup();
    fake.mutate.setMoney(1_000_000_000);
    fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 10_000 });
    const executor = createActionExecutor(fake.ns, {
      config: makeConfig({ augmentations: { priority: [GEN1], keepReserve: 500_000_000_000 } }),
    });

    const result = await executor.execute(
      decision([
        {
          type: "purchaseAugmentation",
          faction: "CyberSec",
          name: GEN1,
          price: 70_000_000,
          reason: "too expensive for the reserve",
        },
      ]),
      { observation: makeObservation(), ledger: createLedger("run", 0), now: 1 },
    );

    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/below reserve/i);
    expect(fake.inspect().purchasedAugmentations).toEqual([]);
  });

  it("fails loudly when runBatches has no economy launcher", async () => {
    const { fixture, fake } = setup();
    const executor = createActionExecutor(fake.ns, { config: fixture.config });
    await expect(
      executor.execute(
        decision([{ type: "runBatches", target: "n00dles", reason: "farm" }], "money"),
        { observation: makeObservation(), ledger: createLedger("run", 0), now: 1 },
      ),
    ).rejects.toThrow(/batch launcher/i);
  });

  it("does not complete or emit an event when the destruction boundary refuses", async () => {
    const { fixture, fake } = setup();
    fake.mutate.setHacking(3_000);
    fake.mutate.setInstalled(["The Red Pill"]);
    for (const server of fixture.servers) {
      fake.mutate.setServer(server.hostname, { hasAdminRights: true });
    }
    let destroyCalls = 0;
    const executor = createActionExecutor(fake.ns, {
      config: fixture.config,
      destroyWorldDaemon: () => {
        destroyCalls += 1;
        return { destroyed: false, reason: "the game refused the final hack" };
      },
    });
    const ledger = createLedger("run", 0);

    const result = await executor.execute(
      decision(
        [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates met" }],
        "worlddaemon",
      ),
      { observation: observe(fake.ns), ledger, now: 12_000 },
    );

    // The boundary refused without committing: no completion write and no event.
    expect(destroyCalls).toBe(1);
    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/the game refused the final hack/);
    expect(result.events).toEqual([]);
    expect(result.ledger.bitnodes["1"]).toMatchObject({
      status: "in_progress",
      completedAt: null,
    });
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      bitnodes: Record<string, { status: string; completedAt: number | null }>;
    };
    expect(onDisk.bitnodes["1"]?.status).toBe("in_progress");
    expect(onDisk.bitnodes["1"]?.completedAt).toBeNull();
    expect(fake.inspect().bitNodeFinished).toBe(false);
  });

  it("persists completion before destruction and records it exactly once", async () => {
    const { fixture, fake } = setup();
    const order: string[] = [];
    let ledgerAtDestroy: string | undefined;
    const ns = new Proxy(fake.ns, {
      get(target, prop, receiver) {
        if (prop === "write") {
          return (...args: [string, string, ("w" | "a")?]): void => {
            order.push("ledger-write");
            target.write(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const executor = createActionExecutor(ns, {
      config: fixture.config,
      destroyWorldDaemon: (_target, context) => {
        order.push(`commit:${context.commit().ok}`);
        ledgerAtDestroy = fake.fs.read(LEDGER_PATH);
        order.push("destroy");
      },
    });
    const observation = makeObservation();

    const result = await executor.execute(
      decision(
        [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates met" }],
        "worlddaemon",
      ),
      { observation, ledger: createLedger("run", 0), now: 12_000 },
    );

    // Engaged write, then the completion write from commit(), then the game.
    expect(order).toEqual(["ledger-write", "ledger-write", "commit:true", "destroy"]);
    const persistedAtDestroy = JSON.parse(ledgerAtDestroy ?? "{}") as {
      bitnodes: Record<string, { status: string; completedAt: number | null }>;
    };
    expect(persistedAtDestroy.bitnodes["1"]).toEqual({
      status: "complete",
      startedAt: 0,
      completedAt: 12_000,
    });
    expect(result.ledger.bitnodes["1"]).toEqual({
      status: "complete",
      startedAt: 0,
      completedAt: 12_000,
    });
    expect(result.events.map((event) => event.type)).toEqual([
      "worldDaemonDestroyed",
      "bitnodeCompleted",
    ]);
    // Calling commit() inside the hook plus the executor's safety call must not
    // double-write or duplicate milestones.
    expect(result.ledger.milestones.filter((m) => m.id === "world_daemon_destroyed")).toHaveLength(
      1,
    );
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      bitnodes: Record<string, { status: string }>;
    };
    expect(onDisk.bitnodes["1"]?.status).toBe("complete");
  });

  it("returns the pre-commit ledger when the completion write fails so the next decide does not report completion", async () => {
    const { fixture, fake } = setup();
    fake.mutate.setHacking(3_000);
    fake.mutate.setInstalled(["The Red Pill"]);
    for (const server of fixture.servers) {
      fake.mutate.setServer(server.hostname, { hasAdminRights: true });
    }
    // The engaged write succeeds; the completion write is the failing one.
    const executor = createActionExecutor(failingWriteAfter(fake.ns, 1), {
      config: fixture.config,
    });

    const result = await executor.execute(
      decision(
        [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates met" }],
        "worlddaemon",
      ),
      { observation: observe(fake.ns), ledger: createLedger("run", 0), now: 12_000 },
    );

    // A refused, never-persisted completion must not leak a "complete" ledger.
    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/persist the completion ledger/i);
    expect(result.events).toEqual([]);
    expect(result.ledger.bitnodes["1"]).toMatchObject({
      status: "in_progress",
      completedAt: null,
    });
    expect(result.ledger.milestones.some((m) => m.id === "world_daemon_destroyed")).toBe(false);
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      bitnodes: Record<string, { status: string; completedAt: number | null }>;
    };
    expect(onDisk.bitnodes["1"]).toMatchObject({ status: "in_progress", completedAt: null });
    expect(fake.inspect().bitNodeFinished).toBe(false);
    expect(fake.calls.filter((call) => call.method === "singularity.destroyW0r1dD43m0n")).toEqual(
      [],
    );

    // The next tick re-derives from the same durable state: it must try the
    // destruction again, not idle because the in-memory ledger claimed success.
    const next = decide(observe(fake.ns), fixture.config, result.ledger);
    expect(next.reason).not.toMatch(/BitNode 1 as complete/i);
    expect(next.actions).toContainEqual(expect.objectContaining({ type: "hackWorldDaemon" }));
  });

  it("returns the pre-commit ledger when a custom hook reports success and its completion write fails", async () => {
    const { fixture, fake } = setup();
    fake.mutate.setHacking(3_000);
    fake.mutate.setInstalled(["The Red Pill"]);
    for (const server of fixture.servers) {
      fake.mutate.setServer(server.hostname, { hasAdminRights: true });
    }
    // The engaged write succeeds; the completion write (issued by the executor
    // because this hook never calls commit) is the failing one.
    const executor = createActionExecutor(failingWriteAfter(fake.ns, 1), {
      config: fixture.config,
      destroyWorldDaemon: () => ({ destroyed: true, reason: "custom boundary" }),
    });

    const result = await executor.execute(
      decision(
        [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates met" }],
        "worlddaemon",
      ),
      { observation: observe(fake.ns), ledger: createLedger("run", 0), now: 12_000 },
    );

    // The hook claimed success but the completion never reached disk: the
    // returned ledger must match disk, not the in-memory completion `commit()`
    // built before its failed write.
    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(
      /not recording a BitNode completion that is not durable/i,
    );
    expect(result.events).toEqual([]);
    expect(result.ledger.bitnodes["1"]).toMatchObject({
      status: "in_progress",
      completedAt: null,
    });
    expect(result.ledger.milestones.some((m) => m.id === "world_daemon_destroyed")).toBe(false);
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      bitnodes: Record<string, { status: string; completedAt: number | null }>;
    };
    expect(onDisk.bitnodes["1"]).toMatchObject({ status: "in_progress", completedAt: null });

    // The next tick re-derives from the durable state and retries instead of
    // idling on a completion the disk never recorded.
    const next = decide(observe(fake.ns), fixture.config, result.ledger);
    expect(next.reason).not.toMatch(/BitNode 1 as complete/i);
    expect(next.actions).toContainEqual(expect.objectContaining({ type: "hackWorldDaemon" }));
  });

  it("writes exactly one completion when a custom hook signals success without committing", async () => {
    const { fixture, fake } = setup();
    const writes: string[] = [];
    const ns = new Proxy(fake.ns, {
      get(target, prop, receiver) {
        if (prop === "write") {
          return (...args: [string, string, ("w" | "a")?]): void => {
            writes.push(args[0]);
            target.write(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const executor = createActionExecutor(ns, {
      config: fixture.config,
      // A hook that only signals success: the executor must persist completion
      // itself, exactly once, without claiming a completion that failed.
      destroyWorldDaemon: () => ({ destroyed: true, reason: "custom boundary" }),
    });

    const result = await executor.execute(
      decision(
        [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates met" }],
        "worlddaemon",
      ),
      { observation: makeObservation(), ledger: createLedger("run", 0), now: 12_000 },
    );

    // Engaged write + one completion write. No double completion.
    expect(writes).toEqual([LEDGER_PATH, LEDGER_PATH]);
    expect(result.results[0]).toMatchObject({ ok: true, action: "hackWorldDaemon" });
    expect(result.ledger.bitnodes["1"]).toEqual({
      status: "complete",
      startedAt: 0,
      completedAt: 12_000,
    });
    expect(result.events.map((event) => event.type)).toEqual([
      "worldDaemonDestroyed",
      "bitnodeCompleted",
    ]);
    expect(result.ledger.milestones.filter((m) => m.id === "world_daemon_destroyed")).toHaveLength(
      1,
    );
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      bitnodes: Record<string, { status: string; completedAt: number | null }>;
    };
    expect(onDisk.bitnodes["1"]).toEqual({
      status: "complete",
      startedAt: 0,
      completedAt: 12_000,
    });
  });

  it("joins a faction, then works it through the executor", async () => {
    const { fixture, fake } = setup();
    fake.mutate.setFaction("CyberSec", { invited: true });
    fake.mutate.setHacking(975);
    const executor = createActionExecutor(fake.ns, { config: fixture.config });

    const joined = await executor.execute(
      decision([{ type: "joinFaction", faction: "CyberSec", reason: "invited" }], "rep"),
      { observation: makeObservation(), ledger: createLedger("run", 0), now: 1 },
    );
    expect(joined.results[0]).toMatchObject({ ok: true, action: "joinFaction" });
    expect(fake.calls).toContainEqual({
      method: "singularity.joinFaction",
      args: ["CyberSec"],
    });

    const result = await executor.execute(
      decision(
        [
          {
            type: "workForFaction",
            faction: "CyberSec",
            workType: "hacking",
            reason: "grind rep",
          },
        ],
        "rep",
      ),
      { observation: makeObservation(), ledger: createLedger("run", 0), now: 1 },
    );

    expect(result.results[0]).toMatchObject({ ok: true, action: "workForFaction" });
    expect(fake.calls).toContainEqual({
      method: "singularity.workForFaction",
      args: ["CyberSec", "hacking"],
    });
    await fake.clock.advance(5_000);
    // 25 cycles at hacking/975 = 25 reputation at level 975.
    expect(fake.inspect().factions.find((f) => f.name === "CyberSec")?.rep).toBeCloseTo(25, 9);
  });

  it("does not restart faction work when the player is already on the same faction and work type", async () => {
    const { fixture, fake } = setup();
    fake.mutate.setFaction("CyberSec", { invited: true, member: true });
    const executor = createActionExecutor(fake.ns, { config: fixture.config });
    const observation = makeObservation({
      player: {
        money: 1_000,
        hackingLevel: 1,
        portOpeners: [],
        currentWork: {
          type: "FACTION",
          factionName: "CyberSec",
          factionWorkType: "hacking",
        },
      },
    });

    const result = await executor.execute(
      decision(
        [
          {
            type: "workForFaction",
            faction: "CyberSec",
            workType: "hacking",
            reason: "grind rep",
          },
        ],
        "rep",
      ),
      { observation, ledger: createLedger("run", 0), now: 1 },
    );

    expect(result.results[0]).toMatchObject({ ok: true, action: "workForFaction" });
    expect(fake.calls.some((call) => call.method === "singularity.workForFaction")).toBe(false);
  });

  it("carries one running balance across a multi-purchase decision", async () => {
    const { fake } = setup();
    fake.mutate.setMoney(400_000_000);
    fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 10_000 });
    fake.mutate.setFaction("Daedalus", { invited: true, member: true, rep: 15_000 });
    const executor = createActionExecutor(fake.ns, {
      config: makeConfig({ spending: { reserve: 100_000_000 }, augmentations: { keepReserve: 0 } }),
    });

    const result = await executor.execute(
      decision([
        {
          type: "purchaseAugmentation",
          faction: "CyberSec",
          name: GEN1,
          price: 70_000_000,
          reason: "first purchase",
        },
        {
          type: "purchaseAugmentation",
          faction: "Daedalus",
          name: "Embedded Netburner Module",
          price: 250_000_000,
          reason: "second purchase",
        },
      ]),
      {
        observation: makeObservation({
          player: { money: 400_000_000, hackingLevel: 1, portOpeners: [] },
        }),
        ledger: createLedger("run", 0),
        now: 1,
      },
    );

    expect(result.results[0]).toMatchObject({ ok: true });
    expect(result.results[1]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/below reserve/i);
    expect(fake.inspect().purchasedAugmentations).toEqual([GEN1]);
  });

  it("refuses a purchase action that has no authoritative price", async () => {
    const { fake } = setup();
    fake.mutate.setMoney(1_000_000_000);
    fake.mutate.setFaction("CyberSec", { invited: true, member: true, rep: 10_000 });
    const executor = createActionExecutor(fake.ns, {
      config: makeConfig({ spending: { reserve: 0 }, augmentations: { keepReserve: 0 } }),
    });
    const unpriced = {
      type: "purchaseAugmentation",
      faction: "CyberSec",
      name: GEN1,
      reason: "forgot the price",
    } as unknown as Decision["actions"][number];

    const result = await executor.execute(decision([unpriced]), {
      observation: makeObservation({
        player: { money: 1_000_000_000, hackingLevel: 1, portOpeners: [] },
      }),
      ledger: createLedger("run", 0),
      now: 1,
    });

    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/no authoritative price/i);
    expect(fake.inspect().purchasedAugmentations).toEqual([]);
    expect(fake.calls.some((call) => call.method === "singularity.purchaseAugmentation")).toBe(
      false,
    );
  });

  it("refuses to destroy the world daemon when the ledger cannot be persisted", async () => {
    const { fixture, fake } = setup();
    let destroyed = false;
    const executor = createActionExecutor(failingWrite(fake.ns), {
      config: fixture.config,
      destroyWorldDaemon: () => {
        destroyed = true;
      },
    });
    const ledger = createLedger("run", 0);

    const result = await executor.execute(
      decision(
        [{ type: "hackWorldDaemon", target: WORLD_DAEMON, reason: "gates met" }],
        "worlddaemon",
      ),
      { observation: makeObservation(), ledger, now: 12_000 },
    );

    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/durable ledger write/i);
    expect(destroyed).toBe(false);
    expect(fake.calls.some((call) => call.method === "hack")).toBe(false);
    expect(result.ledger).toEqual(ledger);
    expect(result.events).toEqual([]);
  });
});
