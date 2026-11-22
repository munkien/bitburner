import { describe, expect, it } from "vitest";
import {
  WORLD_DAEMON,
  WORLD_DAEMON_HACKING_FLOOR,
  destroyWorldDaemon,
  findPath,
} from "../../packages/suite/src/completion/worldDaemon";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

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

function context(fake: FakeNsHandle) {
  return { ns: fake.ns, observation: observe(fake.ns), now: 1_000 };
}

function destroyedCalls(fake: FakeNsHandle): number {
  return fake.calls.filter((call) => call.method === "singularity.destroyW0r1dD43mN").length;
}

describe("world daemon destruction", () => {
  it("calls singularity.destroyW0r1dD43mN and follows the recorded backdoor", async () => {
    const fake = sf4Fake();
    prepare(fake);

    const outcome = await destroyWorldDaemon(WORLD_DAEMON, context(fake));

    expect(outcome.destroyed).toBe(true);
    expect(destroyedCalls(fake)).toBe(1);
    const daemon = fake.inspect().servers.find((server) => server.hostname === WORLD_DAEMON);
    expect(daemon?.backdoorInstalled).toBe(true);
    expect(fake.inspect().bitNodeFinished).toBe(true);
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

  it("refuses when singularity returns true but the game did not mark the target backdoored", async () => {
    const fake = sf4Fake();
    prepare(fake);
    let singularityCalls = 0;
    // Return `true` without touching the server: a boolean from the API is not
    // proof the game recorded the destruction, so the post-call re-read must
    // refuse and the executor must not write completion.
    const stubNs = new Proxy(fake.ns, {
      get(target, prop, receiver) {
        if (prop === "singularity") {
          const singularity = Reflect.get(target, prop, receiver) as NsPort["singularity"];
          return {
            ...singularity,
            destroyW0r1dD43mN: async (): Promise<boolean> => {
              singularityCalls += 1;
              return true;
            },
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as NsPort;

    const outcome = await destroyWorldDaemon(WORLD_DAEMON, {
      ns: stubNs,
      observation: observe(fake.ns),
      now: 1_000,
    });

    expect(outcome.destroyed).toBe(false);
    expect(outcome.reason).toMatch(/not marked backdoored/);
    expect(singularityCalls).toBe(1);
    expect(
      fake.inspect().servers.find((server) => server.hostname === WORLD_DAEMON)?.backdoorInstalled,
    ).toBe(false);
    expect(fake.inspect().bitNodeFinished).toBe(false);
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

  it("fails loudly when Source-File 4 is missing in a fresh BN1", async () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("fresh"), scriptRam: {} });
    prepare(fake);
    // A locked observation cannot see Red Pill state through singularity; seed
    // it directly so the test reaches the gated destruction call itself.
    const lockedObservation = {
      ...observe(fake.ns),
      installedAugmentations: ["The Red Pill"],
    };

    await expect(
      destroyWorldDaemon(WORLD_DAEMON, {
        ns: fake.ns,
        observation: lockedObservation,
        now: 1_000,
      }),
    ).rejects.toThrow(/Source-File 4/);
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
