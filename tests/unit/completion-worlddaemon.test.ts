import { describe, expect, it } from "vitest";
import {
  WORLD_DAEMON,
  WORLD_DAEMON_HACKING_FLOOR,
  destroyWorldDaemon,
  findPath,
} from "../../packages/suite/src/completion/worldDaemon";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns";
import {
  LEDGER_PATH,
  createLedger,
  markBitnodeComplete,
  persistLedger,
} from "../../packages/suite/src/orchestrator/ledger";
import type { DestroyContext } from "../../packages/suite/src/orchestrator/act";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import gates from "../../packages/suite/src/completion/data/gates";

function sf4Fake(): FakeNsHandle {
  return createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
}

function rootEverywhere(fake: FakeNsHandle): void {
  const fixture = loadBn1Fixture("sf4");
  for (const server of fixture.servers) {
    fake.mutate.setServer(server.hostname, { hasAdminRights: true });
  }
}

function prepare(
  fake: FakeNsHandle,
  options: { level?: number; redPill?: boolean; rootAll?: boolean; rootTarget?: boolean } = {},
): void {
  fake.mutate.setHacking(options.level ?? WORLD_DAEMON_HACKING_FLOOR);
  if (options.redPill ?? true) {
    fake.mutate.setInstalled(["The Red Pill"]);
  }
  if (options.rootAll ?? true) {
    rootEverywhere(fake);
  }
  if (options.rootTarget ?? true) {
    fake.mutate.setServer(WORLD_DAEMON, { hasAdminRights: true });
  }
}

function context(
  fake: FakeNsHandle,
  commit: DestroyContext["commit"] = () => ({ ledger: createLedger("run", 1_000), ok: true }),
  ns: NsPort = fake.ns,
): DestroyContext {
  return { ns, observation: observe(fake.ns), now: 1_000, commit };
}

function destroyedCalls(fake: FakeNsHandle): number {
  return fake.calls.filter((call) => call.method === "singularity.destroyW0r1dD43m0n").length;
}

describe("world daemon destruction", () => {
  it("calls singularity.destroyW0r1dD43m0n after commit and follows the recorded backdoor", async () => {
    const fake = sf4Fake();
    prepare(fake);

    const outcome = await destroyWorldDaemon(WORLD_DAEMON, context(fake));

    expect(outcome.destroyed).toBe(true);
    expect(destroyedCalls(fake)).toBe(1);
    // The game's void API receives the configured next BitNode and restart router.
    expect(fake.calls).toContainEqual({
      method: "singularity.destroyW0r1dD43m0n",
      args: [gates.nextBitnode, "main.ts"],
    });
    const daemon = fake.inspect().servers.find((server) => server.hostname === WORLD_DAEMON);
    expect(daemon?.backdoorInstalled).toBe(true);
    expect(fake.inspect().bitNodeFinished).toBe(true);
  });

  it("persists completion through commit before the irreversible game call", async () => {
    const fake = sf4Fake();
    prepare(fake);
    const committedLedger = markBitnodeComplete(createLedger("run", 1_000), "1", 1_000);
    const commitCallsAtCommit: number[] = [];
    let commitCalls = 0;

    const outcome = await destroyWorldDaemon(
      WORLD_DAEMON,
      context(fake, () => {
        commitCalls += 1;
        const ok = persistLedger(fake.ns, committedLedger);
        commitCallsAtCommit.push(fake.calls.length);
        return { ledger: committedLedger, ok };
      }),
    );

    expect(outcome.destroyed).toBe(true);
    expect(commitCalls).toBe(1);
    // The commit happened while no destroy call existed yet, and the very next
    // recorded call was the void game API.
    expect(fake.calls.slice(commitCallsAtCommit[0])[0]?.method).toBe(
      "singularity.destroyW0r1dD43m0n",
    );
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      bitnodes: Record<string, { status: string; completedAt: number | null }>;
    };
    expect(onDisk.bitnodes["1"]).toEqual({
      status: "complete",
      startedAt: 1_000,
      completedAt: 1_000,
    });
  });

  it("refuses and does not call the game when the completion write fails", async () => {
    const fake = sf4Fake();
    prepare(fake);
    let commitCalls = 0;

    const outcome = await destroyWorldDaemon(
      WORLD_DAEMON,
      context(fake, () => {
        commitCalls += 1;
        return { ledger: createLedger("run", 1_000), ok: false };
      }),
    );

    expect(outcome.destroyed).toBe(false);
    expect(outcome.reason).toMatch(/persist the completion ledger/i);
    expect(commitCalls).toBe(1);
    expect(destroyedCalls(fake)).toBe(0);
    expect(fake.inspect().bitNodeFinished).toBe(false);
    expect(fake.fs.exists(LEDGER_PATH)).toBe(false);
  });

  it("leaves the durable ledger in_progress when only the completion write fails", async () => {
    const fake = sf4Fake();
    prepare(fake);
    const inProgress = createLedger("run", 1_000);
    expect(persistLedger(fake.ns, inProgress)).toBe(true);
    const completed = markBitnodeComplete(inProgress, "1", 2_000);
    let writeAttempts = 0;
    const ns = new Proxy(fake.ns, {
      get(target, prop, receiver) {
        if (prop === "write") {
          return (): void => {
            writeAttempts += 1;
            throw new Error("disk full");
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const outcome = await destroyWorldDaemon(WORLD_DAEMON, {
      ns,
      observation: observe(fake.ns),
      now: 2_000,
      commit: () => ({ ledger: completed, ok: persistLedger(ns, completed) }),
    });

    // Refused before the irreversible call; the "complete" ledger was never
    // written, so durable state must still say in_progress.
    expect(outcome.destroyed).toBe(false);
    expect(outcome.reason).toMatch(/persist the completion ledger/i);
    expect(writeAttempts).toBe(1);
    expect(destroyedCalls(fake)).toBe(0);
    expect(fake.inspect().bitNodeFinished).toBe(false);
    const onDisk = JSON.parse(fake.fs.read(LEDGER_PATH)) as {
      bitnodes: Record<string, { status: string; completedAt: number | null }>;
    };
    expect(onDisk.bitnodes["1"]).toEqual({
      status: "in_progress",
      startedAt: 1_000,
      completedAt: null,
    });
  });

  it("refuses below the hacking floor and makes no destruction call", async () => {
    const fake = sf4Fake();
    prepare(fake, { level: WORLD_DAEMON_HACKING_FLOOR - 1 });

    const outcome = await destroyWorldDaemon(WORLD_DAEMON, context(fake));

    expect(outcome.destroyed).toBe(false);
    expect(outcome.reason).toMatch(/2999.*floor|floor.*2999/);
    expect(destroyedCalls(fake)).toBe(0);
    expect(fake.inspect().bitNodeFinished).toBe(false);
  });

  it("refuses without The Red Pill installed and makes no destruction call", async () => {
    const fake = sf4Fake();
    prepare(fake, { redPill: false });

    const outcome = await destroyWorldDaemon(WORLD_DAEMON, context(fake));

    expect(outcome.destroyed).toBe(false);
    expect(outcome.reason).toMatch(/Red Pill/);
    expect(destroyedCalls(fake)).toBe(0);
  });

  it("refuses without a rooted scan path and makes no destruction call", async () => {
    const fake = sf4Fake();
    prepare(fake, { rootAll: false, rootTarget: true });

    const outcome = await destroyWorldDaemon(WORLD_DAEMON, context(fake));

    expect(outcome.destroyed).toBe(false);
    expect(outcome.reason).toMatch(/no rooted scan path/i);
    expect(destroyedCalls(fake)).toBe(0);
  });

  it("refuses when a rooted scan path exists but the target lacks admin rights", async () => {
    const fake = sf4Fake();
    prepare(fake);
    // The path itself is rooted, so the refusal must come from the target's
    // admin-rights gate, not from path discovery.
    expect(findPath(fake.ns, WORLD_DAEMON)).not.toBeNull();
    fake.mutate.setServer(WORLD_DAEMON, { hasAdminRights: false });

    const outcome = await destroyWorldDaemon(WORLD_DAEMON, context(fake));

    expect(outcome.destroyed).toBe(false);
    expect(outcome.reason).toMatch(/admin rights/);
    expect(destroyedCalls(fake)).toBe(0);
    expect(fake.inspect().bitNodeFinished).toBe(false);
    expect(
      fake.inspect().servers.find((server) => server.hostname === WORLD_DAEMON)?.backdoorInstalled,
    ).toBe(false);
  });

  it("refuses without calling the game when singularity is locked in a fresh BN1", async () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("fresh"), scriptRam: {} });
    prepare(fake);
    // A locked observation cannot see Red Pill state through singularity; seed
    // it directly so the test reaches the singularity-access gate itself.
    const lockedObservation = {
      ...observe(fake.ns),
      installedAugmentations: ["The Red Pill"],
    };

    const outcome = await destroyWorldDaemon(WORLD_DAEMON, {
      ns: fake.ns,
      observation: lockedObservation,
      now: 1_000,
      commit: () => ({ ledger: createLedger("run", 1_000), ok: true }),
    });

    expect(outcome.destroyed).toBe(false);
    expect(outcome.reason).toMatch(/Source-File 4|singularity is locked/i);
    expect(destroyedCalls(fake)).toBe(0);
    expect(fake.inspect().bitNodeFinished).toBe(false);
  });
});

describe("findPath", () => {
  const graph = new Map<string, string[]>([
    ["home", ["a"]],
    ["a", ["home", "b"]],
    ["b", ["a", "target"]],
    ["target", ["b"]],
  ]);

  function graphNs(rooted: ReadonlySet<string>): Pick<NsPort, "scan" | "getServer"> {
    return {
      scan: (host = "home") => [...(graph.get(host) ?? [])],
      getServer: (host: string) =>
        ({ hostname: host, hasAdminRights: rooted.has(host) }) as ReturnType<NsPort["getServer"]>,
    };
  }

  it("returns the path through rooted intermediates only", () => {
    const path = findPath(graphNs(new Set(["home", "a", "b", "target"])), "target");
    expect(path).toEqual(["home", "a", "b", "target"]);
  });

  it("never routes through an unrooted intermediate even when the target is rooted", () => {
    const path = findPath(graphNs(new Set(["home", "a", "target"])), "target");
    expect(path).toBeNull();
  });
});
