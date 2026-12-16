import { describe, expect, it } from "vitest";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { GEN1 } from "./orchestrator-fixtures";

const READ_METHODS = new Set([
  "getPlayer",
  "getFavorToDonate",
  "getServer",
  "scan",
  "getHackingLevel",
  "getResetInfo",
  "singularity.getOwnedAugmentations",
  "singularity.getCurrentWork",
  "fileExists",
  "singularity.checkFactionInvitations",
  "singularity.getFactionRep",
  "singularity.getFactionFavor",
  "singularity.getAugmentationsFromFaction",
  "singularity.getAugmentationPrice",
  "singularity.getAugmentationRepReq",
  "singularity.getAugmentationPrereq",
]);

function setup() {
  return createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
}

describe("orchestrator observe", () => {
  it("builds an immutable observation of the scanned network", () => {
    const { ns } = setup();
    const observation = observe(ns, { now: 1_234, tick: 3 });

    expect(observation.now).toBe(1_234);
    expect(observation.tick).toBe(3);
    expect(observation.player).toMatchObject({
      money: 1_000,
      hackingLevel: 1,
      portOpeners: [],
    });
    expect(observation.home).toMatchObject({ maxRam: 4, cores: 1 });
    expect(observation.servers.map((server) => server.hostname)).toEqual(
      expect.arrayContaining(["home", "n00dles", "foodnstuff", "CSEC"]),
    );
    expect(observation.factions).toEqual([]);
    expect(observation.installedAugmentations).toEqual([]);
    expect(observation.ownedAugmentations).toEqual([]);

    expect(Object.isFrozen(observation)).toBe(true);
    expect(Object.isFrozen(observation.servers)).toBe(true);
    expect(Object.isFrozen(observation.servers[0])).toBe(true);
  });

  it("only calls read APIs and is deterministic for the same game state", () => {
    const fake = setup();
    const first = observe(fake.ns, { now: 1, tick: 0 });
    const second = observe(fake.ns, { now: 1, tick: 0 });
    expect(second).toEqual(first);
    for (const call of fake.calls) {
      expect(READ_METHODS.has(call.method), call.method).toBe(true);
    }
  });

  it("reports invited factions and the augmentation catalogue the game exposes", () => {
    const { ns, mutate } = setup();
    mutate.setFaction("CyberSec", { invited: true, rep: 12_345, favor: 4 });

    const observation = observe(ns);

    expect(observation.factions).toEqual([
      expect.objectContaining({
        name: "CyberSec",
        rep: 12_345,
        favor: 4,
        augmentations: ["BitWire", GEN1, "Cranial Signal Processors - Gen II", "Neurotrainer I"],
      }),
    ]);
    const gen1 = observation.augmentations.find((augmentation) => augmentation.name === GEN1);
    expect(gen1).toEqual({
      name: GEN1,
      price: 70_000_000,
      repRequirement: 10_000,
      prerequisites: [],
      factions: ["CyberSec"],
    });
  });

  it("exposes the donation favor requirement and player faction_rep multiplier", () => {
    const { ns, mutate } = setup();
    mutate.setMultiplier("faction_rep", 2);

    const observation = observe(ns);

    expect(observation.favorToDonate).toBe(150);
    expect(observation.player.factionRepMultiplier).toBe(2);
  });

  it("tracks purchased and installed augmentations separately", () => {
    const { ns, mutate } = setup();
    mutate.setMoney(1_000_000_000);
    mutate.setFaction("CyberSec", { invited: true, member: true, rep: 10_000 });
    expect(ns.singularity.purchaseAugmentation("CyberSec", GEN1)).toBe(true);

    const purchased = observe(ns);
    expect(purchased.ownedAugmentations).toEqual([GEN1]);
    expect(purchased.installedAugmentations).toEqual([]);

    ns.singularity.installAugmentations();
    const installed = observe(ns);
    expect(installed.ownedAugmentations).toEqual([GEN1]);
    expect(installed.installedAugmentations).toEqual([GEN1]);
  });

  it("derives port openers from files on home and ignores non-opener programs", () => {
    const { ns, mutate } = setup();
    mutate.giveProgram("BruteSSH.exe");
    mutate.giveProgram("Formulas.exe");

    const observation = observe(ns);

    expect(ns.fileExists("BruteSSH.exe")).toBe(true);
    expect(ns.fileExists("FTPCrack.exe")).toBe(false);
    expect(observation.player.portOpeners).toEqual(["BruteSSH.exe"]);
  });

  it("reports all five port openers in canonical order and excludes Formulas.exe", () => {
    const { ns, mutate } = setup();
    const canonical = [
      "BruteSSH.exe",
      "FTPCrack.exe",
      "relaySMTP.exe",
      "HTTPWorm.exe",
      "SQLInject.exe",
    ];
    mutate.giveProgram("Formulas.exe");
    // Seed in reverse so the observed order cannot come from the seeding order.
    for (const program of [...canonical].reverse()) {
      mutate.giveProgram(program);
    }

    const observation = observe(ns);

    expect(observation.player.portOpeners).toEqual(canonical);
    expect(observation.player.portOpeners).not.toContain("Formulas.exe");
  });

  it("gets the player payload without a programs field", () => {
    const { ns } = setup();
    const player = ns.getPlayer() as unknown as Record<string, unknown>;
    expect(player).not.toHaveProperty("programs");
  });
});
