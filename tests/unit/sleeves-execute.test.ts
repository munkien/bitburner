/**
 * `executeSleeves` guards, one deterministic case each (spec § 7.5, § 7.6).
 * The executor is handed a plan and must re-check every money and Covenant
 * rule itself against the observation and live game state. Money values are
 * hand-computed: Powerhouse Gym reservation = $120/s × 20 × 60 s = $144,000
 * (`ClassWork.tsx:53-71`, `LocationsMetadata.ts:324-327`).
 */
import { describe, expect, it } from "vitest";
import { executeSleeves } from "../../packages/suite/src/sleeves/execute.ts";
import { observeSleeves } from "../../packages/suite/src/sleeves/observe.ts";
import { EMPTY_SLEEVES_STATE } from "../../packages/suite/src/sleeves/strategy.ts";
import type {
  ResolvedSleevesConfig,
  SleeveAssignment,
  SleeveObservationAvailable,
  SleevePurchase,
  SleevesConfigOverlay,
} from "../../packages/suite/src/sleeves/types.ts";
import type { FixtureSleeve } from "../../packages/suite/src/testing/fixtures.ts";
import { sleeveHarness, sleevesConfig, type SleeveHarness } from "./sleeves-runtime-harness.ts";

const RESERVATION = 144_000;
const FRESH = {
  coordination: { at: 0, savingFor: null, repFactions: [], playerFaction: null },
  why: null,
};

interface Setup {
  readonly h: SleeveHarness;
  readonly obs: SleeveObservationAvailable;
  readonly config: ResolvedSleevesConfig;
  readonly lines: string[];
  rereads: number;
  execute(
    purchases: readonly SleevePurchase[],
    assignments?: readonly SleeveAssignment[],
    options?: { paused?: boolean; obs?: Partial<SleeveObservationAvailable> },
  ): ReturnType<typeof executeSleeves>;
}

function setup(
  sleeves: FixtureSleeve[],
  money: number,
  overlay: SleevesConfigOverlay = {},
  world: { covenantMember?: boolean; covenantSleevesBought?: number } = {},
): Setup {
  const h = sleeveHarness({ bitNode: 10, sourceFile10: 0, sleeves, ...world }, money);
  const obs = observeSleeves(h.ns, 0);
  if ("unavailable" in obs) throw new Error(obs.unavailable);
  const config = sleevesConfig(overlay).sleeves as unknown as ResolvedSleevesConfig;
  const lines: string[] = [];
  const result: Setup = {
    h,
    obs,
    config,
    lines,
    rereads: 0,
    execute(purchases, assignments = [], options = {}) {
      return executeSleeves(
        {
          assignments,
          writeOrder: assignments.map((a) => a.sleeve),
          purchases,
          budget: { reserve: 0, cap: Number.POSITIVE_INFINITY, plannedSpend: 0 },
          paused: null,
          nextState: EMPTY_SLEEVES_STATE,
          configWarnings: [],
          reason: "test",
          events: [],
        },
        h.ns,
        config,
        {
          obs: { ...obs, ...options.obs },
          now: 0,
          coordination: null,
          rereadCoordination: () => {
            result.rereads += 1;
            return options.paused === true
              ? { coordination: null, why: "coordination stale (age 600s > 120s)" }
              : FRESH;
          },
          log: (line) => lines.push(line),
        },
      );
    },
  };
  return result;
}

const gym = (sleeve: number): SleeveAssignment => ({
  sleeve,
  phase: "gym",
  desired: "CLASS:Powerhouse Gym:dex",
  write: null,
  reason: "test",
});
const augBuys = (h: SleeveHarness): unknown[] =>
  h.calls.filter((c) => c.call === "purchaseSleeveAug").map((c) => c.args[1]);

describe("executeSleeves: money guards", () => {
  // money 2e7, reserve 1e7, share 0.1 → cap = 1e6.
  it("counts gym reservations toward the cap", () => {
    const sleeves = [
      {
        shock: 0,
        purchasableAugs: [
          { name: "Big", cost: 800_000 },
          { name: "Small", cost: 700_000 },
        ],
      },
      { shock: 0 },
      { shock: 0 },
    ];
    const tooBig = setup(sleeves, 2e7);
    const result = tooBig.execute(
      [{ kind: "aug", sleeve: 0, aug: "Big", cost: 800_000 }],
      [gym(1), gym(2)],
    );
    expect(augBuys(tooBig.h)).toEqual([]); // 288,000 + 800,000 > 1,000,000
    expect(result.budget).toEqual({ reserve: 1e7, cap: 1e6, spent: 2 * RESERVATION });
    const fits = setup(sleeves, 2e7);
    fits.execute([{ kind: "aug", sleeve: 0, aug: "Small", cost: 700_000 }], [gym(1), gym(2)]);
    expect(augBuys(fits.h)).toEqual(["Small"]); // 288,000 + 700,000 ≤ 1,000,000
  });

  it("re-reads live money: a spend by another module after observe is respected", () => {
    const s = setup([{ shock: 0, purchasableAugs: [{ name: "A", cost: 1e6 }] }], 1e9, {
      maxSpendShare: 1,
    });
    s.h.fake.mutate.setMoney(1.05e7); // live: $10.5m; $1m would leave $9.5m < $10m reserve
    s.execute([{ kind: "aug", sleeve: 0, aug: "A", cost: 1e6 }]);
    expect(augBuys(s.h)).toEqual([]);
    expect(s.lines.some((l) => l.includes("would fall below reserve 10000000"))).toBe(true);
  });

  it("prices a buy from the observation, not from the plan", () => {
    const s = setup([{ shock: 0, purchasableAugs: [{ name: "A", cost: 5e8 }] }], 1e9);
    s.execute([{ kind: "aug", sleeve: 0, aug: "A", cost: 0 }]); // the plan claims $0
    expect(augBuys(s.h)).toEqual([]); // $5e8 > cap $9.9e7
    expect(s.h.money()).toBe(1e9);
  });

  it("never sends a negative, NaN or infinite cost to the game", () => {
    const s = setup(
      [
        {
          shock: 0,
          purchasableAugs: [
            { name: "Neg", cost: -5 },
            { name: "Nan", cost: Number.NaN },
            { name: "Inf", cost: Number.POSITIVE_INFINITY },
          ],
        },
      ],
      1e12,
    );
    s.execute(
      ["Neg", "Nan", "Inf"].map((aug) => ({ kind: "aug", sleeve: 0, aug, cost: 1 }) as const),
    );
    expect(augBuys(s.h)).toEqual([]);
    expect(s.lines.filter((l) => l.includes("invalid cost"))).toHaveLength(3);
  });
});

describe("executeSleeves: pause and the zero-cost rule", () => {
  it("re-reads coordination once before the first spend; paused → only $0 buys, even below reserve", () => {
    const s = setup(
      [
        {
          shock: 0,
          purchasableAugs: [
            { name: "Free", cost: 0 },
            { name: "Paid", cost: 1e3 },
          ],
        },
      ],
      5e6,
    );
    s.execute(
      [
        { kind: "aug", sleeve: 0, aug: "Free", cost: 0 },
        { kind: "aug", sleeve: 0, aug: "Paid", cost: 1e3 },
      ],
      [],
      { paused: true },
    );
    expect(augBuys(s.h)).toEqual(["Free"]);
    expect(s.rereads).toBe(1);
    expect(s.lines).toContain(
      "sleeves: purchase aborted — paused: coordination unavailable (coordination stale (age 600s > 120s))",
    );
  });

  it("stops at maxBuysPerCycle, $0 buys included", () => {
    const augs = ["A", "B", "C"].map((name) => ({ name, cost: 0 }));
    const s = setup([{ shock: 0, purchasableAugs: augs }], 1e9, { maxBuysPerCycle: 2 });
    s.execute(augs.map((a) => ({ kind: "aug", sleeve: 0, aug: a.name, cost: 0 }) as const));
    expect(augBuys(s.h)).toEqual(["A", "B"]);
  });

  it("refuses an aug for a shocked sleeve or one in a manual window", () => {
    const s = setup(
      [
        { shock: 5, purchasableAugs: [{ name: "A", cost: 0 }] },
        { shock: 0, task: "CRIME:Mug", purchasableAugs: [{ name: "B", cost: 0 }] },
      ],
      1e9,
    );
    s.execute(
      [
        { kind: "aug", sleeve: 0, aug: "A", cost: 0 },
        { kind: "aug", sleeve: 1, aug: "B", cost: 0 },
      ],
      [{ sleeve: 1, phase: "manual", desired: null, write: null, reason: "manual" }],
    );
    expect(augBuys(s.h)).toEqual([]);
  });
});

describe("executeSleeves: Covenant guards", () => {
  const covenant = { covenantMember: true };

  it("never upgrades memory at or above memoryCap", () => {
    const s = setup(
      [{ shock: 0, memory: 20 }],
      1e15,
      { covenant: { memoryCap: 20, memoryFloor: 5 } },
      covenant,
    );
    s.execute([{ kind: "memory", sleeve: 0, cost: 1, tier: "cap" }]);
    expect(s.h.calls.filter((c) => c.call === "upgradeMemory")).toEqual([]);
  });

  it("strict: a refused first Covenant candidate uses the evaluation's one Covenant buy", () => {
    // Memory 1 → 2 costs 1e12 (Sleeve.ts(person):198-213); cap = 0.1 × (5e12 − 1e7) < 1e12.
    const s = setup([{ shock: 0, memory: 1 }], 5e12, {}, { ...covenant, covenantSleevesBought: 4 });
    s.execute([
      { kind: "memory", sleeve: 0, cost: 1e12, tier: "floor" },
      { kind: "sleeve", cost: 1e16 },
      { kind: "memory", sleeve: 0, cost: 1e12, tier: "floor" },
    ]);
    expect(
      s.h.calls.filter((c) => c.call === "upgradeMemory" || c.call === "purchaseSleeve"),
    ).toEqual([]);
    expect(s.lines.filter((l) => l.includes("one Covenant buy per evaluation"))).toHaveLength(2);
  });

  it("makes no Covenant call without The Covenant, or with buySleeves off", () => {
    // Observed as a member in BN10 (costs known), then handed an observation that is not.
    const outsider = setup([{ shock: 0, memory: 1 }], 1e15, {}, covenant);
    outsider.execute([{ kind: "memory", sleeve: 0, cost: 1e12, tier: "floor" }], [], {
      obs: { covenantMember: false },
    });
    const otherNode = setup([{ shock: 0, memory: 1 }], 1e15, {}, covenant);
    otherNode.execute([{ kind: "sleeve", cost: 1e13 }], [], { obs: { bitNode: 4 } });
    const noSleeves = setup(
      [{ shock: 0, memory: 50 }],
      1e15,
      { covenant: { buySleeves: false } },
      covenant,
    );
    noSleeves.execute([{ kind: "sleeve", cost: 1e13 }]);
    for (const s of [outsider, otherNode, noSleeves]) {
      expect(
        s.h.calls.filter((c) => c.call === "upgradeMemory" || c.call === "purchaseSleeve"),
      ).toEqual([]);
    }
  });

  it("treats {success:false} as a failure and stops purchases for the evaluation", () => {
    // Observed at 0 bought (cost 10e12); the game then refuses: the count hit the maximum meanwhile.
    const s = setup(
      [{ shock: 0, memory: 50, purchasableAugs: [{ name: "A", cost: 0 }] }],
      1e15, // cap ≈ 1e14 ≥ the observed first-sleeve cost 10e12
      {},
      { ...covenant, covenantSleevesBought: 0 },
    );
    s.h.fake.mutate.setSleeveWorld({ covenantSleevesBought: 5 });
    s.execute([
      { kind: "sleeve", cost: 1e13 },
      { kind: "aug", sleeve: 0, aug: "A", cost: 0 },
    ]);
    expect(s.h.calls.find((c) => c.call === "purchaseSleeve")?.result).toEqual({
      success: false,
      message: "You already have the maximum amount of sleeves purchasable from The Covenant.",
    });
    expect(augBuys(s.h)).toEqual([]);
    expect(
      s.lines.some((l) => l.startsWith("WARN sleeves: buy sleeve failed: You already have")),
    ).toBe(true);
  });
});
