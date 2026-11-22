/**
 * S7: auto-tuning (spec § 7.7).
 *
 * Oracles are the pinned formulas, never the implementation's own output:
 *
 * - realized edge = `(exit - entry) / entry` long, `(entry - exit) / entry` short
 * - `edge <- alpha × sample + (1 - alpha) × previousEdge`, starting at 0
 * - one step per symbol per cycle = 5% of each configured range
 * - `|edge| >= threshold` lowers the threshold and raises minFraction; a smaller
 *   |edge| moves both the other way
 * - every value stays inside the configured bounds, and tuning never touches a
 *   cap, the reserve or a loss limit
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import type { Config } from "../../packages/suite/src/config/types.ts";
import {
  MAX_TUNING_SYMBOLS,
  applyTuningSample,
  applyTuningSamples,
  ewmaEdge,
  pruneTuning,
  realizedEdge,
  tuningStepSizes,
  type TuningMap,
} from "../../packages/suite/src/stocks/tuning.ts";
import type { TuningState } from "../../packages/suite/src/stocks/types.ts";

function stockConfig(overrides: Partial<Config["stocks"]["tuning"]> = {}): Config {
  const base = structuredClone(DEFAULTS);
  return {
    ...base,
    stocks: {
      ...base.stocks,
      tuning: { ...base.stocks.tuning, ...overrides },
    },
  };
}

function state(overrides: Partial<TuningState> = {}): TuningState {
  return {
    edge: 0,
    threshold: 0.1,
    minFraction: 0.02,
    samples: 0,
    updatedAt: 1,
    ...overrides,
  };
}

describe("realized edge and EWMA", () => {
  it("computes the signed return for both sides from entry and exit price", () => {
    expect(realizedEdge("long", 10, 12)).toBeCloseTo(0.2, 12);
    expect(realizedEdge("long", 10, 8)).toBeCloseTo(-0.2, 12);
    expect(realizedEdge("short", 10, 8)).toBeCloseTo(0.2, 12);
    expect(realizedEdge("short", 10, 12)).toBeCloseTo(-0.2, 12);
  });

  it("refuses to fabricate an edge from an invalid entry price", () => {
    expect(realizedEdge("long", 0, 12)).toBeUndefined();
    expect(realizedEdge("short", Number.NaN, 8)).toBeUndefined();
    expect(realizedEdge("long", 10, Number.POSITIVE_INFINITY)).toBeUndefined();
  });

  it("applies the exact EWMA formula, starting from an implicit zero", () => {
    // alpha 0.2 over a first sample of 0.5: 0.2 * 0.5 + 0.8 * 0 = 0.1
    expect(ewmaEdge(0, 0.5, 0.2)).toBeCloseTo(0.1, 12);
    // 0.2 * -0.1 + 0.8 * 0.1 = 0.06
    expect(ewmaEdge(0.1, -0.1, 0.2)).toBeCloseTo(0.06, 12);
    // A corrupt previous value behaves like no history, not like a new edge.
    expect(ewmaEdge(Number.NaN, 0.5, 0.2)).toBeCloseTo(0.1, 12);
  });

  it("derives each step from 5% of the configured range", () => {
    const config = stockConfig();
    const steps = tuningStepSizes(config);
    // threshold range 0.25 - 0.05 = 0.20 -> step 0.01
    expect(steps.threshold).toBeCloseTo(0.01, 12);
    // fraction range 0.10 - 0.01 = 0.09 -> step 0.0045
    expect(steps.minFraction).toBeCloseTo(0.0045, 12);
  });
});

describe("direction of adjustment", () => {
  it("lowers the threshold and raises minFraction after an improving edge", () => {
    const config = stockConfig();
    const update = applyTuningSample(
      { ECP: state() },
      config,
      { symbol: "ECP", realizedEdge: 0.5 },
      1_000,
    );

    // New EWMA edge = 0.1, which is exactly the current gate: improve.
    expect(update.tuning.ECP?.edge).toBeCloseTo(0.1, 12);
    expect(update.tuning.ECP?.threshold).toBeCloseTo(0.09, 12);
    expect(update.tuning.ECP?.minFraction).toBeCloseTo(0.0245, 12);
    expect(update.tuning.ECP?.samples).toBe(1);
    expect(update.tuning.ECP?.updatedAt).toBe(1_000);
    expect(update.adjusted).toBe(true);
  });

  it("raises the threshold and lowers minFraction after a decaying edge", () => {
    const config = stockConfig();
    const update = applyTuningSample(
      { ECP: state() },
      config,
      { symbol: "ECP", realizedEdge: -0.01 },
      2_000,
    );

    // New EWMA edge = 0.2 * -0.01 = -0.002, below the 0.1 gate: tighten.
    expect(update.tuning.ECP?.edge).toBeCloseTo(-0.002, 12);
    expect(update.tuning.ECP?.threshold).toBeCloseTo(0.11, 12);
    expect(update.tuning.ECP?.minFraction).toBeCloseTo(0.0155, 12);
    expect(update.tuning.ECP?.samples).toBe(1);
  });

  it("gates on the persisted per-symbol threshold, not the config entry default", () => {
    const config = stockConfig();
    // The config default is 0.1, but this symbol has learnt a 0.06 gate.
    expect(config.stocks.entryThreshold).toBeCloseTo(0.1, 12);
    const update = applyTuningSample(
      { ECP: state({ threshold: 0.06 }) },
      config,
      { symbol: "ECP", realizedEdge: 0.4 },
      1_000,
    );

    // EWMA edge = 0.2 * 0.4 + 0.8 * 0 = 0.08. Against the persisted 0.06 gate
    // that is an improvement; against the 0.1 config default it would not be.
    expect(update.tuning.ECP?.edge).toBeCloseTo(0.08, 12);
    expect(update.tuning.ECP?.threshold).toBeCloseTo(0.05, 12);
    expect(update.tuning.ECP?.minFraction).toBeCloseTo(0.0245, 12);
    expect(update.tuning.ECP?.samples).toBe(1);
    // A config-default comparison would instead have raised the 0.06 gate to
    // 0.07 and cut minFraction to 0.0155.
    expect(update.tuning.ECP?.threshold).not.toBeCloseTo(0.07, 12);
    expect(update.tuning.ECP?.minFraction).not.toBeCloseTo(0.0155, 12);
    expect(update.logs).toHaveLength(1);
    const line = update.logs[0] ?? "";
    expect(line).toMatch(/symbol=ECP .*rule=lower-gate/);
    expect(line).toMatch(/edge=0\.08 /);
    expect(line).toMatch(/threshold=0\.06->0\.05/);
    expect(line).toMatch(/minFraction=0\.02->0\.0245/);
  });

  it("tightens against a persisted threshold that the config default would have passed", () => {
    const config = stockConfig();
    expect(config.stocks.entryThreshold).toBeCloseTo(0.1, 12);
    const update = applyTuningSample(
      { ECP: state({ threshold: 0.2 }) },
      config,
      { symbol: "ECP", realizedEdge: 0.75 },
      2_000,
    );

    // EWMA edge = 0.2 * 0.75 + 0.8 * 0 = 0.15. Below the persisted 0.2 gate it
    // tightens, even though the 0.1 config default would have called it good.
    expect(update.tuning.ECP?.edge).toBeCloseTo(0.15, 12);
    expect(update.tuning.ECP?.threshold).toBeCloseTo(0.21, 12);
    expect(update.tuning.ECP?.minFraction).toBeCloseTo(0.0155, 12);
    expect(update.tuning.ECP?.samples).toBe(1);
    // A config-default comparison would instead have eased the 0.2 gate to
    // 0.19 and raised minFraction to 0.0245.
    expect(update.tuning.ECP?.threshold).not.toBeCloseTo(0.19, 12);
    expect(update.tuning.ECP?.minFraction).not.toBeCloseTo(0.0245, 12);
    expect(update.logs).toHaveLength(1);
    const line = update.logs[0] ?? "";
    expect(line).toMatch(/symbol=ECP .*rule=raise-gate/);
    expect(line).toMatch(/edge=0\.15 /);
    expect(line).toMatch(/threshold=0\.2->0\.21/);
    expect(line).toMatch(/minFraction=0\.02->0\.0155/);
  });

  it("reverses direction when a later sample flips the EWMA across the gate", () => {
    const config = stockConfig();
    const improved = applyTuningSample(
      { ECP: state() },
      config,
      { symbol: "ECP", realizedEdge: 0.5 },
      1_000,
    );
    const reversed = applyTuningSample(
      improved.tuning,
      config,
      { symbol: "ECP", realizedEdge: -0.5 },
      2_000,
    );

    // edge = 0.2 * -0.5 + 0.8 * 0.1 = -0.02, below the 0.09 gate.
    expect(reversed.tuning.ECP?.edge).toBeCloseTo(-0.02, 12);
    expect(reversed.tuning.ECP?.threshold).toBeCloseTo(0.1, 12);
    expect(reversed.tuning.ECP?.minFraction).toBeCloseTo(0.02, 12);
  });

  it("makes at most one adjustment per symbol per stock cycle", () => {
    const config = stockConfig();
    const update = applyTuningSamples(
      { ECP: state() },
      config,
      [
        { symbol: "ECP", realizedEdge: 0.5 },
        { symbol: "ECP", realizedEdge: 0.5 },
      ],
      1_000,
    );

    // EWMA moves twice (0.1 then 0.18) but the gate moves exactly one step.
    expect(update.tuning.ECP?.edge).toBeCloseTo(0.18, 12);
    expect(update.tuning.ECP?.samples).toBe(2);
    expect(update.tuning.ECP?.threshold).toBeCloseTo(0.09, 12);
    expect(update.tuning.ECP?.minFraction).toBeCloseTo(0.0245, 12);
    expect(update.logs).toHaveLength(1);
  });
});

describe("clamping and bounds", () => {
  it("stops at minThreshold and minFractionCeiling on repeated wins", () => {
    const config = stockConfig();
    let tuning: TuningMap = {};
    for (let sample = 0; sample < 30; sample += 1) {
      tuning = applyTuningSample(
        tuning,
        config,
        { symbol: "ECP", realizedEdge: 0.5 },
        1_000 + sample,
      ).tuning;
    }

    expect(tuning.ECP?.threshold).toBeCloseTo(config.stocks.tuning.minThreshold, 12);
    expect(tuning.ECP?.minFraction).toBeCloseTo(config.stocks.tuning.minFractionCeiling, 12);
    expect(tuning.ECP?.samples).toBe(30);
  });

  it("stops at maxThreshold and minFractionFloor on repeated losses", () => {
    const config = stockConfig();
    let tuning: TuningMap = {};
    for (let sample = 0; sample < 30; sample += 1) {
      tuning = applyTuningSample(
        tuning,
        config,
        { symbol: "ECP", realizedEdge: -0.01 },
        1_000 + sample,
      ).tuning;
    }

    expect(tuning.ECP?.threshold).toBeCloseTo(config.stocks.tuning.maxThreshold, 12);
    expect(tuning.ECP?.minFraction).toBeCloseTo(config.stocks.tuning.minFractionFloor, 12);
    expect(tuning.ECP?.samples).toBe(30);
  });

  it("clamps a corrupt persisted state before stepping it", () => {
    const config = stockConfig();
    const update = applyTuningSample(
      { ECP: state({ threshold: 9, minFraction: -4, edge: Number.NaN, samples: Number.NaN }) },
      config,
      { symbol: "ECP", realizedEdge: 0.5 },
      1_000,
    );

    expect(update.tuning.ECP?.threshold).toBeLessThanOrEqual(config.stocks.tuning.maxThreshold);
    expect(update.tuning.ECP?.minFraction).toBeGreaterThanOrEqual(
      config.stocks.tuning.minFractionFloor,
    );
    expect(update.tuning.ECP?.edge).toBeCloseTo(0.1, 12);
    expect(update.tuning.ECP?.samples).toBe(1);
  });
});

describe("logging", () => {
  it("logs exactly one line per adjusted symbol with before and after values", () => {
    const config = stockConfig();
    const update = applyTuningSample(
      { ECP: state() },
      config,
      { symbol: "ECP", realizedEdge: 0.5 },
      1_000,
    );

    expect(update.logs).toHaveLength(1);
    const line = update.logs[0] ?? "";
    expect(line).toMatch(/^stocks: tuning symbol=ECP /);
    expect(line).toMatch(/rule=lower-gate/);
    expect(line).toMatch(/edge=0\.1 /);
    expect(line).toMatch(/threshold=0\.1->0\.09/);
    expect(line).toMatch(/minFraction=0\.02->0\.0245/);
    expect(line).toMatch(/samples=1/);
  });

  it("does not log a change when a clamp makes another step impossible", () => {
    const config = stockConfig({ minThreshold: 0.1, maxThreshold: 0.1 });
    const update = applyTuningSample(
      { ECP: state({ threshold: 0.1, minFraction: 0.1 }) },
      config,
      { symbol: "ECP", realizedEdge: 0.5 },
      1_000,
    );

    expect(update.adjusted).toBe(false);
    expect(update.logs).toEqual([]);
    // The sample still persists: the policy has learnt even though the gate
    // cannot move.
    expect(update.tuning.ECP?.samples).toBe(1);
    expect(update.tuning.ECP?.edge).toBeCloseTo(0.1, 12);
  });

  it("logs one line for each of several adjusted symbols", () => {
    const config = stockConfig();
    const update = applyTuningSamples(
      {},
      config,
      [
        { symbol: "ECP", realizedEdge: 0.5 },
        { symbol: "MGCP", realizedEdge: -0.01 },
      ],
      1_000,
    );

    expect(update.logs).toHaveLength(2);
    expect(update.logs.some((line) => /symbol=ECP .*rule=lower-gate/.test(line))).toBe(true);
    expect(update.logs.some((line) => /symbol=MGCP .*rule=raise-gate/.test(line))).toBe(true);
  });
});

describe("pruning", () => {
  it("keeps the 200 most recently updated symbols", () => {
    const tuning: Record<string, TuningState> = {};
    for (let index = 1; index <= 205; index += 1) {
      tuning[`SYM${index}`] = state({ updatedAt: index });
    }

    const pruned = pruneTuning(tuning);
    expect(Object.keys(pruned)).toHaveLength(MAX_TUNING_SYMBOLS);
    for (let index = 1; index <= 5; index += 1) {
      expect(pruned[`SYM${index}`]).toBeUndefined();
    }
    for (let index = 6; index <= 205; index += 1) {
      expect(pruned[`SYM${index}`]).toBeDefined();
    }
  });

  it("applies the prune after recording a sample so the map cannot grow past 200", () => {
    const config = stockConfig();
    const tuning: Record<string, TuningState> = {};
    for (let index = 1; index <= 200; index += 1) {
      tuning[`SYM${index}`] = state({ updatedAt: index });
    }

    const update = applyTuningSample(tuning, config, { symbol: "NEW", realizedEdge: 0.5 }, 10_000);

    expect(Object.keys(update.tuning)).toHaveLength(MAX_TUNING_SYMBOLS);
    expect(update.tuning.NEW).toBeDefined();
    // The oldest entry (updatedAt 1) is the one evicted.
    expect(update.tuning.SYM1).toBeUndefined();
  });

  it("returns the same map when nothing has to be pruned", () => {
    const tuning = { ECP: state() };
    expect(pruneTuning(tuning)).toBe(tuning);
  });
});

describe("hard limits and persistence", () => {
  it("never changes a cap, the reserve or a loss limit", () => {
    const config = stockConfig();
    const before = JSON.stringify(config);
    let tuning: TuningMap = {};
    for (let sample = 0; sample < 50; sample += 1) {
      tuning = applyTuningSamples(
        tuning,
        config,
        [{ symbol: "ECP", realizedEdge: sample % 2 === 0 ? 0.5 : -0.01 }],
        1_000 + sample,
      ).tuning;
    }

    expect(JSON.stringify(config)).toBe(before);
    expect(tuning.ECP?.threshold).toBeGreaterThanOrEqual(config.stocks.tuning.minThreshold);
    expect(tuning.ECP?.threshold).toBeLessThanOrEqual(config.stocks.tuning.maxThreshold);
    expect(tuning.ECP?.minFraction).toBeGreaterThanOrEqual(config.stocks.tuning.minFractionFloor);
    expect(tuning.ECP?.minFraction).toBeLessThanOrEqual(config.stocks.tuning.minFractionCeiling);
  });

  it("survives a JSON ledger round-trip and continues from the persisted EWMA", () => {
    const config = stockConfig();
    const first = applyTuningSample({}, config, { symbol: "ECP", realizedEdge: 0.5 }, 1_000);
    const serialised = JSON.stringify({ stocks: { tuning: first.tuning } });
    const loaded = (JSON.parse(serialised) as { stocks: { tuning: TuningMap } }).stocks.tuning;

    const second = applyTuningSample(loaded, config, { symbol: "ECP", realizedEdge: 0.5 }, 2_000);

    expect(second.tuning.ECP?.samples).toBe(2);
    // 0.2 * 0.5 + 0.8 * 0.1 = 0.18, proving the persisted edge was the seed.
    expect(second.tuning.ECP?.edge).toBeCloseTo(0.18, 12);
    expect(second.tuning.ECP?.updatedAt).toBe(2_000);
  });

  it("does nothing when tuning is disabled", () => {
    const config = stockConfig({ enabled: false });
    const tuning = { ECP: state() };
    const update = applyTuningSample(tuning, config, { symbol: "ECP", realizedEdge: 0.5 }, 1_000);

    expect(update.tuning).toBe(tuning);
    expect(update.changed).toBe(false);
    expect(update.logs).toEqual([]);
  });

  it("ignores invalid samples instead of poisoning the average", () => {
    const config = stockConfig();
    const update = applyTuningSamples(
      { ECP: state() },
      config,
      [
        { symbol: "ECP", realizedEdge: Number.NaN },
        { symbol: "", realizedEdge: 0.5 },
      ],
      1_000,
    );

    expect(update.tuning.ECP?.edge).toBe(0);
    expect(update.tuning.ECP?.samples).toBe(0);
    expect(update.changed).toBe(false);
    expect(update.logs).toEqual([]);
  });
});
