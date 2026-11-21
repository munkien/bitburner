import { describe, expect, it } from "vitest";
import { runtimeOptions } from "../../packages/suite/src/main";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns";

/**
 * In-game failure: "runBatches has no batch launcher; the economy module is not
 * wired" — main.ts started the loop without one. This pins the wiring.
 */
describe("in-game runtime wiring", () => {
  it("always supplies a batch launcher", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const options = runtimeOptions(fake.ns as unknown as NsPort, fixture.config);

    expect(options.batchLauncher).toBeTypeOf("function");
    expect(options.ns).toBe(fake.ns);
    expect(options.config).toBe(fixture.config);
    expect(options.tickDelayMs).toBeGreaterThan(0);
  });

  it("the launcher returns a launch result rather than throwing", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const options = runtimeOptions(fake.ns as unknown as NsPort, fixture.config);
    const launcher = options.batchLauncher;
    if (launcher === undefined) {
      throw new Error("no launcher");
    }

    const result = launcher({ target: "n00dles", phase: "money", reason: "test" }, {
      observation: {
        tick: 0,
        now: 0,
        player: { money: 1_000, hackingLevel: 1, portOpeners: [] },
        home: { hostname: "home", maxRam: 8, usedRam: 0, cores: 1 },
        servers: [],
        factions: [],
        augmentations: [],
        installedAugmentations: [],
        ownedAugmentations: [],
        singularityAvailable: false,
      },
    } as never);

    expect(result).toHaveProperty("launched");
  });
});
