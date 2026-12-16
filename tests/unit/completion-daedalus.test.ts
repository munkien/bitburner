import { describe, expect, it } from "vitest";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import { evaluateDaedalusGate, planRedPill } from "../../packages/suite/src/completion/daedalus";
import { effectiveReserve } from "../../packages/suite/src/orchestrator/budget";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import type { Observation } from "../../packages/suite/src/orchestrator/types";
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

/** The v3.0.1 Daedalus invitation gates, written as literals on purpose. */
const INSTALLED_GATE = 30;
const MONEY_GATE = 100_000_000_000;
const HACKING_GATE = 2_500;

const AUGMENTATIONS = Array.from(
  { length: INSTALLED_GATE },
  (_unused, index) => `Fixture Augmentation ${index + 1}`,
);

function observationWith(options: {
  readonly installed: number;
  readonly money: number;
  readonly hacking: number;
}): Observation {
  return makeObservation({
    player: { money: options.money, hackingLevel: options.hacking, portOpeners: [] },
    installedAugmentations: AUGMENTATIONS.slice(0, options.installed),
  });
}

describe("evaluateDaedalusGate", () => {
  it.each([
    {
      name: "installed augmentations",
      installed: INSTALLED_GATE - 1,
      money: MONEY_GATE,
      hacking: HACKING_GATE,
      missing: [`installed augmentations ${INSTALLED_GATE - 1}/${INSTALLED_GATE}`],
      installedCount: INSTALLED_GATE - 1,
    },
    {
      name: "money",
      installed: INSTALLED_GATE,
      money: MONEY_GATE - 1,
      hacking: HACKING_GATE,
      missing: [`money ${MONEY_GATE - 1}/${MONEY_GATE}`],
      installedCount: INSTALLED_GATE,
    },
    {
      name: "hacking level",
      installed: INSTALLED_GATE,
      money: MONEY_GATE,
      hacking: HACKING_GATE - 1,
      missing: [`hacking level ${HACKING_GATE - 1}/${HACKING_GATE}`],
      installedCount: INSTALLED_GATE,
    },
  ])("reports only the unmet $name precondition with current/required values", (row) => {
    const gate = evaluateDaedalusGate(
      observationWith({ installed: row.installed, money: row.money, hacking: row.hacking }),
      createLedger("run", 0),
    );

    expect(gate.met).toBe(false);
    expect(gate.installedCount).toBe(row.installedCount);
    // Exactly the one unmet line: a wrong constant substitution in any of the
    // three gate values changes this string.
    expect(gate.missing).toEqual(row.missing);
  });

  it("is met only when all three preconditions hold", () => {
    const gate = evaluateDaedalusGate(
      observationWith({ installed: INSTALLED_GATE, money: MONEY_GATE, hacking: HACKING_GATE }),
      createLedger("run", 0),
    );

    expect(gate).toEqual({ met: true, missing: [], installedCount: INSTALLED_GATE });
  });
});

describe("planRedPill", () => {
  it("buys the $0 v3.0.1 Red Pill even with money far below the balanced $1t reserve", () => {
    const config = makeConfig();
    expect(config.preset).toBe("balanced");
    expect(effectiveReserve(config)).toBe(1_000_000_000_000);
    const daedalus = makeFaction({
      name: DAEDALUS,
      rep: 2_500_000,
      isMember: true,
      augmentations: [RED_PILL],
    });
    const observation = makeObservation({
      player: { money: 12_000_000, hackingLevel: 2_500, portOpeners: [] },
      installedAugmentations: INSTALLED_30,
      factions: [daedalus],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price: 0,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
    });

    const step = planRedPill(observation, config, createLedger("run", 0), daedalus);

    expect(step).toEqual({ kind: "purchase", price: 0, reason: `allow ${RED_PILL}: zero cost` });
  });

  it("donates Daedalus reputation when the policy allows it", () => {
    const daedalus = makeFaction({
      name: DAEDALUS,
      rep: 0,
      favor: 200,
      isMember: true,
      augmentations: [RED_PILL],
    });
    const observation = makeObservation({
      player: { money: 3_000_000_000_000, hackingLevel: 2_500, portOpeners: [] },
      installedAugmentations: INSTALLED_30,
      factions: [daedalus],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price: 0,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
    });
    const config = makeConfig({
      spending: { ...makeConfig().spending, reserve: 0 },
      augmentations: { ...makeConfig().augmentations, keepReserve: 0 },
    });

    const step = planRedPill(observation, config, createLedger("run", 0), daedalus);
    const decision = decide(observation, config, createLedger("run", 0));

    expect(step).toMatchObject({
      kind: "donate",
      targetRep: 2_500_000,
      amount: 2_500_000_000_000,
    });
    expect(decision.phase).toBe("redpill");
    expect(decision.actions[0]).toMatchObject({
      type: "donateToFaction",
      faction: DAEDALUS,
      amount: 2_500_000_000_000,
      targetRep: 2_500_000,
    });
  });

  it("joins Daedalus first and reserves the donation amount when invited but not a member", () => {
    const daedalus = makeFaction({
      name: DAEDALUS,
      rep: 0,
      favor: 200,
      isMember: false,
      augmentations: [RED_PILL],
    });
    const observation = makeObservation({
      player: { money: 3_000_000_000_000, hackingLevel: 2_500, portOpeners: [] },
      installedAugmentations: INSTALLED_30,
      factions: [daedalus],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price: 0,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
    });
    const config = makeConfig({
      spending: { ...makeConfig().spending, reserve: 0 },
      augmentations: { ...makeConfig().augmentations, keepReserve: 0 },
    });

    const decision = decide(observation, config, createLedger("run", 0));

    expect(decision.phase).toBe("redpill");
    expect(decision.actions[0]).toMatchObject({ type: "joinFaction", faction: DAEDALUS });
    expect(decision.savingFor).toEqual({
      name: `donation to ${DAEDALUS}`,
      price: 2_500_000_000_000,
    });
  });

  it("installs The Red Pill together with every pending augmentation once purchased", () => {
    const config = makeConfig();
    const daedalus = makeFaction({
      name: DAEDALUS,
      rep: 2_500_000,
      isMember: true,
      augmentations: [RED_PILL],
    });
    const observation = makeObservation({
      player: { money: 12_000_000, hackingLevel: 2_500, portOpeners: [] },
      installedAugmentations: INSTALLED_30,
      ownedAugmentations: [...INSTALLED_30, RED_PILL, GEN1],
      factions: [daedalus],
      augmentations: [
        makeAugmentation({
          name: RED_PILL,
          price: 0,
          repRequirement: 2_500_000,
          factions: [DAEDALUS],
        }),
      ],
    });

    const step = planRedPill(observation, config, createLedger("run", 0), daedalus);

    expect(step).toMatchObject({ kind: "install" });
    if (step.kind === "install") {
      expect(step.names).toEqual(expect.arrayContaining([RED_PILL, GEN1]));
      expect(step.names).toHaveLength(2);
    }
  });
});
