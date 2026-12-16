import { describe, expect, it } from "vitest";
import {
  chooseWorkType,
  detectInvites,
  nextRepGoal,
  nextRepTarget,
  pickWorkFaction,
  repRemaining,
} from "../../packages/suite/src/progression/factions";
import {
  DAEDALUS,
  GEN1,
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
} from "./orchestrator-fixtures";

describe("progression factions", () => {
  it("detects only invited factions, ranked by configured priority", () => {
    const observation = makeObservation({
      factions: [
        makeFaction({ name: "Sector-03", rep: 0 }),
        makeFaction({ name: "Aevum", rep: 0 }),
      ],
    });
    const config = makeConfig({
      factions: {
        priority: ["Aevum", "Bachman Industries", "Sector-03"],
        repTargets: {},
      },
    });

    const report = detectInvites(observation, config);

    expect(report.invited.map((faction) => faction.name)).toEqual(["Aevum", "Sector-03"]);
    expect(report.awaiting).toEqual(["Bachman Industries"]);
    expect(report.unranked).toEqual([]);
  });

  it("chooses the first available work type, preferring hacking", () => {
    expect(chooseWorkType()).toBe("hacking");
    expect(chooseWorkType(["field", "security"])).toBe("field");
    expect(chooseWorkType([])).toBeUndefined();
  });

  it("reads an augmentation's rep gate from the game catalogue", () => {
    const observation = makeObservation({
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
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 500 } },
      augmentations: { priority: [GEN1] },
    });

    const goal = nextRepGoal(observation.factions[0]!, observation, config, new Set());

    expect(goal).toEqual({
      faction: "CyberSec",
      target: 10_000,
      current: 0,
      source: "game",
      augmentation: GEN1,
    });
  });

  it("falls back to the configured target while another configured augmentation is unowned", () => {
    const observation = makeObservation({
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
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 4_000 } },
      augmentations: { priority: [GEN1, "Future Augmentation"] },
    });

    const goal = nextRepGoal(observation.factions[0]!, observation, config, new Set([GEN1]));

    expect(goal).toEqual({
      faction: "CyberSec",
      target: 4_000,
      current: 0,
      source: "config",
    });
  });

  it("stops configured rep targets once every configured augmentation is owned", () => {
    const observation = makeObservation({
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
      factions: { priority: ["CyberSec"], repTargets: { CyberSec: 4_000 } },
      augmentations: { priority: [GEN1] },
    });

    expect(nextRepGoal(observation.factions[0]!, observation, config, new Set([GEN1]))).toBeUndefined();
    expect(pickWorkFaction(observation, config, new Set([GEN1]))).toBeUndefined();
    expect(nextRepTarget(observation, config, new Set([GEN1]))).toBeUndefined();
  });

  it("picks the highest-priority invited faction still below its goal", () => {
    const observation = makeObservation({
      factions: [
        makeFaction({ name: "Aevum", rep: 250 }),
        makeFaction({ name: "CyberSec", rep: 0 }),
      ],
    });
    const config = makeConfig({
      factions: {
        priority: ["Aevum", "CyberSec"],
        repTargets: { Aevum: 250, CyberSec: 1_000 },
      },
    });

    const goal = pickWorkFaction(observation, config, new Set());
    const plan = nextRepTarget(observation, config, new Set());

    expect(goal).toMatchObject({ faction: "CyberSec", target: 1_000, current: 0 });
    expect(plan).toMatchObject({
      faction: "CyberSec",
      targetRep: 1_000,
      currentRep: 0,
      workType: "hacking",
    });
    expect(plan?.reason).toMatch(/CyberSec/);
  });

  it("returns no work when every invited faction has met its target", () => {
    const observation = makeObservation({
      factions: [makeFaction({ name: DAEDALUS, rep: 10_000 })],
    });
    const config = makeConfig({
      factions: { priority: [DAEDALUS], repTargets: { [DAEDALUS]: 10_000 } },
    });

    expect(pickWorkFaction(observation, config, new Set())).toBeUndefined();
    expect(nextRepTarget(observation, config, new Set())).toBeUndefined();
  });

  it("reports the reputation still missing without going negative", () => {
    expect(
      repRemaining({ faction: "CyberSec", target: 1_000, current: 250, source: "config" }),
    ).toBe(750);
    expect(
      repRemaining({ faction: "CyberSec", target: 1_000, current: 2_000, source: "config" }),
    ).toBe(0);
  });
});
