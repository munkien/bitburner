/**
 * S2: the coordination signal (spec § 4.3, § 14.6).
 *
 * `buildCoordination` is checked against real `decide()` output. Expected
 * `repFactions` are derived here by hand from each fixture's catalogue and
 * config priority, never by calling the progression helpers.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { decide } from "../../packages/suite/src/orchestrator/decide.ts";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger.ts";
import type { Observation } from "../../packages/suite/src/orchestrator/types.ts";
import {
  buildCoordination,
  readCoordination,
} from "../../packages/suite/src/sleeves/coordination.ts";
import {
  GEN1,
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
} from "./orchestrator-fixtures.ts";

const ledger = createLedger("run", 0);

/**
 * NiteSec (member, rep 1k) sells X at 50k rep, CyberSec (member, rep 500)
 * sells Y at 10k, Sector-12 (member) sells only the owned Z, BitRunners (not a
 * member) sells W at 1k. Augmentation priority X, Y, Z, W; faction priority
 * CyberSec, BitRunners, NiteSec, Sector-12.
 */
function repFixture(): { observation: Observation; config: Config } {
  const observation = makeObservation({
    now: 123_000,
    player: { money: 1e9, hackingLevel: 100, portOpeners: [] },
    factions: [
      makeFaction({ name: "NiteSec", rep: 1000, augmentations: ["X"] }),
      makeFaction({ name: "CyberSec", rep: 500, augmentations: ["Y"] }),
      makeFaction({ name: "Sector-12", rep: 9000, augmentations: ["Z"] }),
      makeFaction({ name: "BitRunners", rep: 0, augmentations: ["W"], isMember: false }),
    ],
    augmentations: [
      makeAugmentation({ name: "X", price: 1e8, repRequirement: 50_000, factions: ["NiteSec"] }),
      makeAugmentation({ name: "Y", price: 1e7, repRequirement: 10_000, factions: ["CyberSec"] }),
      makeAugmentation({ name: "Z", price: 1e7, repRequirement: 1000, factions: ["Sector-12"] }),
      makeAugmentation({ name: "W", price: 1e7, repRequirement: 1000, factions: ["BitRunners"] }),
    ],
    ownedAugmentations: ["Z"],
    installedAugmentations: ["Z"],
  });
  const config = makeConfig({
    augmentations: { priority: ["X", "Y", "Z", "W"], keepReserve: 0 },
    factions: { priority: ["CyberSec", "BitRunners", "NiteSec", "Sector-12"], repTargets: {} },
    spending: { reserve: 0 },
  });
  return { observation, config };
}

describe("buildCoordination against real decide()", () => {
  it("rep-phase tick: the head is the planner's needs-rep faction and equals playerFaction", () => {
    const { observation, config } = repFixture();
    const decision = decide(observation, config, ledger);
    expect(decision.actions[0]).toMatchObject({ type: "workForFaction", faction: "NiteSec" });

    const coordination = buildCoordination(observation, config, ledger, decision);
    expect(coordination.at).toBe(123_000);
    expect(coordination.playerFaction).toBe("NiteSec");
    expect(coordination.savingFor).toBeNull();
    expect(coordination.repFactions[0]?.faction).toBe(coordination.playerFaction);
    // Head: X needs 50k with NiteSec. Queue in faction priority: CyberSec (Y 10k,
    // rep 500), BitRunners (not a member, dropped), NiteSec (duplicate),
    // Sector-12 (Z owned, no config target: no goal).
    expect(coordination.repFactions).toEqual([
      { faction: "NiteSec", targetRep: 50_000, currentRep: 1000, augmentation: "X" },
      { faction: "CyberSec", targetRep: 10_000, currentRep: 500, augmentation: "Y" },
    ]);
  });

  it("a second unmet-rep member faction appears at repFactions[1]; a config rep target has augmentation null", () => {
    const { observation, config } = repFixture();
    const withTarget: Config = {
      ...config,
      factions: { ...config.factions, repTargets: { "Sector-12": 20_000 } },
    };
    const decision = decide(observation, withTarget, ledger);
    const coordination = buildCoordination(observation, withTarget, ledger, decision);
    expect(coordination.repFactions.map((entry) => entry.faction)).toEqual([
      "NiteSec",
      "CyberSec",
      "Sector-12",
    ]);
    expect(coordination.repFactions[1]?.faction).toBe("CyberSec");
    expect(coordination.repFactions[2]).toEqual({
      faction: "Sector-12",
      targetRep: 20_000,
      currentRep: 9000,
      augmentation: null,
    });
  });

  it("savingFor tick (H3 fixture): copies decision.savingFor; no workForFaction → playerFaction null", () => {
    const observation = makeObservation({
      player: { money: 100_000_000, hackingLevel: 1, portOpeners: [] },
      factions: [makeFaction({ name: "CyberSec", rep: 10_000, augmentations: [GEN1] })],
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
      spending: { reserve: 0 },
      augmentations: { priority: [GEN1], keepReserve: 0 },
      factions: { repTargets: {} },
    });
    const decision = decide(observation, config, ledger);
    expect(decision.savingFor).toEqual({ name: GEN1, price: 70_000_000 });

    const coordination = buildCoordination(observation, config, ledger, decision);
    expect(coordination.savingFor).toEqual({ name: GEN1, price: 70_000_000 });
    expect(coordination.playerFaction).toBeNull();
    // CyberSec's only goal (GEN1 at 10k) is met: nothing to build rep for.
    expect(coordination.repFactions).toEqual([]);
  });

  it("without Singularity (no factions observed) the list is empty", () => {
    const { config } = repFixture();
    const observation = makeObservation({ singularityAvailable: false });
    const decision = decide(observation, config, ledger);
    expect(buildCoordination(observation, config, ledger, decision).repFactions).toEqual([]);
  });
});

describe("readCoordination", () => {
  const coordination = {
    at: 1_000_000,
    savingFor: { name: "Neurotrophic", price: 5e9 },
    repFactions: [{ faction: "CyberSec", targetRep: 10, currentRep: 1, augmentation: null }],
    playerFaction: null,
  };
  const status = (extra: object = {}) =>
    JSON.stringify({ updatedAt: 1, phase: "money", hacknet: { x: 1 }, coordination, ...extra });

  it("reads a fresh coordination block and ignores extra status fields", () => {
    expect(readCoordination(status(), 1_000_000 + 119_000, 120)).toEqual({
      coordination,
      why: null,
    });
  });

  it("returns null with a reason when missing, unparseable, absent, malformed or stale", () => {
    expect(readCoordination(null, 0, 120)).toEqual({
      coordination: null,
      why: "status file missing",
    });
    expect(readCoordination("{nope", 0, 120)).toEqual({
      coordination: null,
      why: "status file unparseable",
    });
    expect(readCoordination(JSON.stringify({ phase: "money" }), 0, 120)).toEqual({
      coordination: null,
      why: "no coordination in status file",
    });
    expect(
      readCoordination(
        JSON.stringify({ coordination: { ...coordination, repFactions: "x" } }),
        0,
        120,
      ),
    ).toEqual({ coordination: null, why: "malformed coordination in status file" });
    expect(readCoordination(status(), 1_000_000 + 121_000, 120)).toEqual({
      coordination: null,
      why: "coordination stale (age 121s > 120s)",
    });
  });
});
