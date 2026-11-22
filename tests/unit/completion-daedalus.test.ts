import { describe, expect, it } from "vitest";
import { evaluateDaedalusGate } from "../../packages/suite/src/completion/daedalus";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import type { Observation } from "../../packages/suite/src/orchestrator/types";
import { makeObservation } from "./orchestrator-fixtures";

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
