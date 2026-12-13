/**
 * S4 (spec § 4.2, § 4.3, § 7.1): the sleeves slices `main.ts` writes into
 * `/data/status.json` each tick, and the one `sleeves: <state>` print line.
 *
 * - `sleevesStateLine` prints `disabled`/`unavailable` only when the state
 *   changes, and stays quiet on a reset tick (no launch check).
 * - `sleevesStatusSlices` carries the launcher record, writes coordination only
 *   while the module is enabled (judged by the launcher, which applies the
 *   per-BitNode override; on a reset tick by the previous tick's state), and
 *   turns a `buildCoordination` failure into a warning instead of a throw.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { decide } from "../../packages/suite/src/orchestrator/decide.ts";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger.ts";
import {
  sleevesStateLine,
  sleevesStatusSlices,
} from "../../packages/suite/src/orchestrator/loop.ts";
import type { Observation } from "../../packages/suite/src/orchestrator/types.ts";
import type { SleevesLaunchResult } from "../../packages/suite/src/sleeves/launch.ts";
import {
  makeAugmentation,
  makeConfig,
  makeFaction,
  makeObservation,
} from "./orchestrator-fixtures.ts";

const UNAVAILABLE: SleevesLaunchResult = {
  state: "unavailable",
  reason: "no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
};
const DISABLED: SleevesLaunchResult = { state: "disabled", reason: "sleeves.enabled is false" };
const OVERRIDE_DISABLED: SleevesLaunchResult = {
  state: "disabled",
  reason: "sleeves.bitnodeOverrides.10.enabled is false",
};
const RUNNING: SleevesLaunchResult = { state: "running", reason: "sleeves/worker.ts running" };

describe("sleevesStateLine", () => {
  it("prints unavailable/disabled on the first tick and on every state change", () => {
    expect(sleevesStateLine(UNAVAILABLE, undefined)).toBe(
      "sleeves: unavailable — no Source-File 10 and not in BitNode 10 (getResetInfo: node=1, SF10=0)",
    );
    expect(sleevesStateLine(DISABLED, "unavailable")).toBe(
      "sleeves: disabled — sleeves.enabled is false",
    );
    expect(sleevesStateLine(UNAVAILABLE, "disabled")).toMatch(/^sleeves: unavailable — /);
    expect(sleevesStateLine(OVERRIDE_DISABLED, "running")).toBe(
      "sleeves: disabled — sleeves.bitnodeOverrides.10.enabled is false",
    );
  });

  it("is quiet while the state is unchanged", () => {
    expect(sleevesStateLine(UNAVAILABLE, "unavailable")).toBeUndefined();
    expect(sleevesStateLine(DISABLED, "disabled")).toBeUndefined();
  });

  it("is quiet on a reset tick (no launch check), whatever the previous state", () => {
    expect(sleevesStateLine(undefined, undefined)).toBeUndefined();
    expect(sleevesStateLine(undefined, "unavailable")).toBeUndefined();
    expect(sleevesStateLine(undefined, "running")).toBeUndefined();
  });

  it("leaves running/launched/not-launched to the launcher's own lines", () => {
    expect(sleevesStateLine(RUNNING, "unavailable")).toBeUndefined();
    expect(sleevesStateLine({ state: "launched", reason: "x", pid: 3 }, undefined)).toBeUndefined();
    expect(sleevesStateLine({ state: "not-launched", reason: "need" }, "running")).toBeUndefined();
  });
});

/** NiteSec (member) sells X at 50k rep; CyberSec (member) sells Y at 10k. */
function repWorld(): { observation: Observation; config: Config } {
  const observation = makeObservation({
    now: 77_000,
    player: { money: 1e9, hackingLevel: 100, portOpeners: [] },
    factions: [
      makeFaction({ name: "NiteSec", rep: 1000, augmentations: ["X"] }),
      makeFaction({ name: "CyberSec", rep: 500, augmentations: ["Y"] }),
    ],
    augmentations: [
      makeAugmentation({ name: "X", price: 1e8, repRequirement: 50_000, factions: ["NiteSec"] }),
      makeAugmentation({ name: "Y", price: 1e7, repRequirement: 10_000, factions: ["CyberSec"] }),
    ],
  });
  const config = makeConfig({
    augmentations: { priority: ["X", "Y"], keepReserve: 0 },
    factions: { priority: ["CyberSec", "NiteSec"], repTargets: {} },
    spending: { reserve: 0 },
  });
  return { observation, config };
}

const ledger = createLedger("run", 0);
const EXPECTED_COORDINATION = {
  at: 77_000,
  savingFor: null,
  repFactions: [
    { faction: "NiteSec", targetRep: 50_000, currentRep: 1000, augmentation: "X" },
    { faction: "CyberSec", targetRep: 10_000, currentRep: 500, augmentation: "Y" },
  ],
  playerFaction: "NiteSec",
};

describe("sleevesStatusSlices", () => {
  it("enabled: the launcher record plus the coordination built from this tick", () => {
    const { observation, config } = repWorld();
    const decision = decide(observation, config, ledger);

    expect(sleevesStatusSlices(observation, config, ledger, decision, RUNNING)).toEqual({
      record: { state: "running", reason: "sleeves/worker.ts running" },
      coordination: EXPECTED_COORDINATION,
    });
  });

  it("launcher disabled (base or per-BitNode override): the record only, no coordination", () => {
    const { observation, config } = repWorld();
    const decision = decide(observation, config, ledger);

    expect(sleevesStatusSlices(observation, config, ledger, decision, OVERRIDE_DISABLED)).toEqual({
      record: { state: "disabled", reason: "sleeves.bitnodeOverrides.10.enabled is false" },
    });
    // The base config being on does not matter once the launcher says disabled.
    expect(config.sleeves.enabled).toBe(true);
  });

  it("reset tick (no launch result): follows the previous tick's launcher state", () => {
    const { observation, config } = repWorld();
    const decision = decide(observation, config, ledger);

    expect(
      sleevesStatusSlices(observation, config, ledger, decision, undefined, "disabled"),
    ).toEqual({});
    // An override-enabled node whose base config is off keeps its coordination.
    const baseOff: Config = { ...config, sleeves: { ...config.sleeves, enabled: false } };
    expect(
      sleevesStatusSlices(observation, baseOff, ledger, decision, undefined, "running"),
    ).toEqual({ coordination: EXPECTED_COORDINATION });
    // Before any launch check, main's base config decides.
    expect(sleevesStatusSlices(observation, baseOff, ledger, decision, undefined)).toEqual({});
    expect(sleevesStatusSlices(observation, config, ledger, decision, undefined)).toEqual({
      coordination: EXPECTED_COORDINATION,
    });
  });

  it("a throwing buildCoordination becomes a warning; the record is kept and nothing throws", () => {
    const { observation, config } = repWorld();
    const decision = decide(observation, config, ledger);
    const broken = Object.defineProperty({ ...observation }, "factions", {
      get(): never {
        throw new Error("factions unreadable");
      },
    });

    expect(sleevesStatusSlices(broken, config, ledger, decision, RUNNING)).toEqual({
      record: { state: "running", reason: "sleeves/worker.ts running" },
      warning: "sleeves: coordination unavailable: factions unreadable",
    });
  });
});
