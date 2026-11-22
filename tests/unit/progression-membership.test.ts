import { describe, expect, it } from "vitest";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import {
  DAEDALUS,
  GEN1,
  INSTALLED_30,
  RED_PILL,
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
} from "./orchestrator-fixtures";

function cyberSecObservation(isMember: boolean, rep: number) {
  return makeObservation({
    player: { money: 1_000_000_000, hackingLevel: 100, portOpeners: [] },
    factions: [
      makeFaction({
        name: "CyberSec",
        rep,
        isMember,
        augmentations: [GEN1],
      }),
    ],
    augmentations: [
      makeAugmentation({
        name: GEN1,
        price: 70_000_000,
        repRequirement: 10_000,
        factions: ["CyberSec"],
      }),
    ],
  });
}

const config = makeConfig({
  spending: { reserve: 0 },
  factions: { priority: ["CyberSec"], repTargets: { CyberSec: 10_000 } },
  augmentations: { priority: [GEN1], keepReserve: 0 },
});

describe("production progression joins a faction before using it", () => {
  it("joins before working when the faction only invited the player", () => {
    const decision = decide(
      cyberSecObservation(false, 0),
      config,
      createLedger("run-join-work", 0),
    );

    expect(decision.actions[0]).toMatchObject({
      type: "joinFaction",
      faction: "CyberSec",
    });
  });

  it("joins before purchasing when the faction only invited the player", () => {
    const decision = decide(
      cyberSecObservation(false, 10_000),
      config,
      createLedger("run-join-buy", 0),
    );

    expect(decision.actions[0]).toMatchObject({
      type: "joinFaction",
      faction: "CyberSec",
    });
  });

  it("works or purchases directly once membership is observed", () => {
    const work = decide(cyberSecObservation(true, 0), config, createLedger("run-member-work", 0));
    expect(work.actions[0]).toMatchObject({ type: "workForFaction", faction: "CyberSec" });

    const buy = decide(
      cyberSecObservation(true, 10_000),
      config,
      createLedger("run-member-buy", 0),
    );
    expect(buy.actions[0]).toMatchObject({
      type: "purchaseAugmentation",
      faction: "CyberSec",
      name: GEN1,
    });
  });

  it("joins Daedalus before buying The Red Pill", () => {
    const observation = makeObservation({
      player: { money: 1_000_000_000, hackingLevel: 2_500, portOpeners: [] },
      installedAugmentations: INSTALLED_30,
      ownedAugmentations: INSTALLED_30,
      factions: [
        makeFaction({
          name: DAEDALUS,
          rep: 2_500_000,
          isMember: false,
          augmentations: [RED_PILL],
        }),
      ],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price: 0,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
    });

    const decision = decide(
      observation,
      makeConfig({ spending: { reserve: 0 }, augmentations: { keepReserve: 0 } }),
      createLedger("run-join-daedalus", 0),
    );

    expect(decision.actions[0]).toMatchObject({ type: "joinFaction", faction: DAEDALUS });
  });
});
