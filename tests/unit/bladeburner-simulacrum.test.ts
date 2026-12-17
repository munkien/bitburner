/**
 * The Blade's Simulacrum removes Bladeburner's action-slot exclusivity.
 * Observation reads the worker's home status + reset info ownedAugs; decide
 * defers regular faction work only while an exclusive Bladeburner action is
 * active (no Simulacrum).
 */
import { describe, expect, it } from "vitest";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import {
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
} from "./orchestrator-fixtures";

function setup() {
  const fixture = loadBn1Fixture("sf4");
  const fake = createFakeNs({ fixture, scriptRam: {} });
  fake.fs.seed(
    "/data/bladeburner.json",
    JSON.stringify({
      at: 0,
      state: "running",
      inDivision: true,
      currentAction: { type: "Contracts", name: "Tracking" },
      chosenAction: null,
    }),
  );
  return fake;
}

function workSetup(extraPlayer: Record<string, unknown> = {}) {
  const config = makeConfig({
    factions: { priority: ["CyberSec"], repTargets: { CyberSec: 100_000 } },
    augmentations: { priority: ["Neurotrainer I"], keepReserve: 0 },
    spending: { ...makeConfig().spending, reserve: 0 },
  });
  const observation = makeObservation({
    player: { money: 100, hackingLevel: 100, portOpeners: [], ...extraPlayer },
    factions: [
      makeFaction({
        name: "CyberSec",
        rep: 0,
        augmentations: ["Neurotrainer I"],
        isMember: true,
      }),
    ],
    augmentations: [
      makeAugmentation({
        name: "Neurotrainer I",
        price: 4_000_000,
        repRequirement: 1_000,
        factions: ["CyberSec"],
      }),
    ],
    servers: [{ ...makeObservation().servers[0]!, hasAdminRights: true }],
  });
  return { config, observation };
}

describe("Bladeburner exclusivity and The Blade's Simulacrum", () => {
  it("observation flags an active Bladeburner action as exclusive without the augmentation", () => {
    const fake = setup();
    const obs = observe(fake.ns);
    expect(obs.player.bladeburnerExclusive).toBe(true);
    expect(obs.player.bladeburnerActive).toBe(true);
    expect(obs.player.bladesSimulacrum).toBeUndefined();
  });

  it("with The Blade's Simulacrum installed from reset info, Bladeburner is not exclusive", () => {
    const fake = setup();
    fake.mutate.setInstalled(["The Blade's Simulacrum"]);
    const obs = observe(fake.ns);
    expect(obs.player.bladesSimulacrum).toBe(true);
    expect(obs.player.bladeburnerExclusive).toBeUndefined();
  });

  it("decide farms instead of starting faction work while an exclusive Bladeburner action is active", () => {
    const { config, observation } = workSetup({ bladeburnerExclusive: true });
    const decision = decide(observation, config, createLedger("run", 0));
    expect(decision.actions.some((action) => action.type === "workForFaction")).toBe(false);
    expect(decision.actions.some((action) => action.type === "runBatches")).toBe(true);
  });

  it("with Simulacrum, faction work runs alongside the Bladeburner action", () => {
    const { config, observation } = workSetup({
      bladesSimulacrum: true,
      bladeburnerExclusive: undefined,
    });
    const decision = decide(observation, config, createLedger("run", 0));
    expect(decision.actions).toEqual([
      expect.objectContaining({ type: "workForFaction", faction: "CyberSec" }),
      expect.objectContaining({ type: "purchaseCloudServer" }),
    ]);
  });
});
