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
  SleevesCoordination,
  SleeveWorkerPort,
} from "../../packages/suite/src/sleeves/types.ts";
import type {
  FixtureSleeve,
  FixtureSleeveFaction,
} from "../../packages/suite/src/testing/fixtures.ts";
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
    options?: {
      paused?: boolean;
      obs?: Partial<SleeveObservationAvailable>;
      ns?: SleeveWorkerPort;
    },
  ): ReturnType<typeof executeSleeves>;
}

function setup(
  sleeves: FixtureSleeve[],
  money: number,
  overlay: SleevesConfigOverlay = {},
  world: {
    covenantMember?: boolean;
    covenantSleevesBought?: number;
    factions?: FixtureSleeveFaction[];
  } = {},
): Setup {
  const h = sleeveHarness({ bitNode: 10, sourceFile10: 0, sleeves, ...world }, money);
  const obs = observeSleeves(h.ns, 0);
  if ("unavailable" in obs) throw new Error(obs.unavailable);
  if ("failed" in obs) throw new Error(obs.failed);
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
        options.ns ?? h.ns,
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

const gymWrite = (sleeve: number): SleeveAssignment => ({
  sleeve,
  phase: "gym",
  desired: "CLASS:Powerhouse Gym:dex",
  write: { call: "setToGymWorkout", gym: "Powerhouse Gym", stat: "dex" },
  reason: "test",
});
const callsOf = (h: SleeveHarness, call: string): (readonly unknown[])[] =>
  h.calls.filter((c) => c.call === call).map((c) => c.args);

describe("executeSleeves: gym reservations are re-admitted live (Iron Law 6)", () => {
  // A fresh sleeve (stats 1, money objective): the best crime is Shoplift
  // (`Crimes.ts:6-21`, highest money/s at stats 1), its degrade target.
  it("paused at the re-read (plan not paused): no setToGymWorkout; the sleeve commits its best crime", () => {
    const s = setup([{ shock: 0 }], 2e7);
    const result = s.execute([], [gymWrite(0)], { paused: true });
    expect(callsOf(s.h, "setToGymWorkout")).toEqual([]);
    expect(callsOf(s.h, "setToCommitCrime")).toEqual([[0, "Shoplift"]]);
    expect(result.gymReservations).toEqual([]);
    expect(result.budget.spent).toBe(0);
    expect(s.lines).toContain(
      "sleeves: sleeve=0 gym skipped: paused: coordination unavailable (coordination stale (age 600s > 120s))",
    );
  });

  it("saving for an augmentation at the re-read: an incumbent gym sleeve (no planned write) stops training", () => {
    const s = setup([{ shock: 0, task: "CLASS:Powerhouse Gym:dex" }], 2e7);
    const saving = {
      coordination: {
        at: 0,
        savingFor: { name: "NeuroFlux", price: 5e9 },
        repFactions: [],
        playerFaction: null,
      },
      why: null,
    };
    const result = executeSleeves(
      {
        assignments: [gym(0)],
        writeOrder: [],
        purchases: [],
        budget: { reserve: 0, cap: Number.POSITIVE_INFINITY, plannedSpend: 0 },
        paused: null,
        nextState: EMPTY_SLEEVES_STATE,
        configWarnings: [],
        reason: "test",
        events: [],
      },
      s.h.ns,
      s.config,
      {
        obs: s.obs,
        now: 0,
        coordination: null,
        rereadCoordination: () => saving,
        log: (line) => s.lines.push(line),
      },
    );
    expect(callsOf(s.h, "setToCommitCrime")).toEqual([[0, "Shoplift"]]);
    expect(result.gymReservations).toEqual([]);
    expect(s.lines).toContain("sleeves: sleeve=0 gym skipped: paused: saving for NeuroFlux at 5e9");
  });

  /** Executes one gym plan with a given decision pause, start coordination and re-read. */
  function runCoordinationCase(
    decisionPaused: { reason: string } | null,
    start: SleevesCoordination | null,
    reread: SleevesCoordination,
  ): { s: Setup; result: ReturnType<typeof executeSleeves> } {
    const s = setup([{ shock: 0 }], 2e7);
    const result = executeSleeves(
      {
        assignments: [gymWrite(0)],
        writeOrder: [0],
        purchases: [],
        budget: { reserve: 0, cap: Number.POSITIVE_INFINITY, plannedSpend: 0 },
        paused: decisionPaused,
        nextState: EMPTY_SLEEVES_STATE,
        configWarnings: [],
        reason: "test",
        events: [],
      },
      s.h.ns,
      s.config,
      {
        obs: s.obs,
        now: 0,
        coordination: start,
        rereadCoordination: () => {
          s.rereads += 1;
          return { coordination: reread, why: null };
        },
        log: (line) => s.lines.push(line),
      },
    );
    return { s, result };
  }

  it("re-read unpaused, plan unpaused but re-read changed: coordination is the start read the decision used", () => {
    const start: SleevesCoordination = {
      at: 0,
      savingFor: null,
      repFactions: [{ faction: "CyberSec", targetRep: 5e3, currentRep: 0, augmentation: null }],
      playerFaction: null,
    };
    const reread: SleevesCoordination = {
      at: 1,
      savingFor: null,
      repFactions: [{ faction: "NiteSec", targetRep: 1e4, currentRep: 0, augmentation: null }],
      playerFaction: "NiteSec",
    };
    const { s, result } = runCoordinationCase(null, start, reread);
    expect(s.rereads).toBe(1);
    expect(callsOf(s.h, "setToGymWorkout")).toEqual([[0, "Powerhouse Gym", "dex"]]);
    expect(result.paused).toBeNull();
    expect(result.coordination).toBe(start);
  });

  it("re-read unpaused while the plan was paused: stays paused with the plan's reason and the plan's coordination", () => {
    const start: SleevesCoordination = {
      at: 0,
      savingFor: { name: "NeuroFlux", price: 5e9 },
      repFactions: [],
      playerFaction: null,
    };
    const reread: SleevesCoordination = {
      at: 1,
      savingFor: null,
      repFactions: [],
      playerFaction: null,
    };
    const { s, result } = runCoordinationCase(
      { reason: "paused: saving for NeuroFlux at 5e9" },
      start,
      reread,
    );
    expect(s.rereads).toBe(1);
    // The plan's pause still governs: the gym degrades to the best crime.
    expect(callsOf(s.h, "setToGymWorkout")).toEqual([]);
    expect(callsOf(s.h, "setToCommitCrime")).toEqual([[0, "Shoplift"]]);
    expect(result.paused).toEqual({ reason: "paused: saving for NeuroFlux at 5e9" });
    // paused, pauseReason and coordination describe the same (start) snapshot.
    expect(result.coordination).toBe(start);
    expect(result.coordination?.savingFor?.name).toBe("NeuroFlux");
  });

  it("over the cap (gym-only plan): money 1.1e7, reserve 1e7, share 0.1 → cap 1e5 < 144,000", () => {
    const s = setup([{ shock: 0 }], 1.1e7);
    const result = s.execute([], [gymWrite(0)]);
    expect(callsOf(s.h, "setToGymWorkout")).toEqual([]);
    expect(callsOf(s.h, "setToCommitCrime")).toEqual([[0, "Shoplift"]]);
    expect(result.budget).toEqual({ reserve: 1e7, cap: 1e5, spent: 0 });
  });

  it("live money fell after observe: the reservation would leave less than the reserve", () => {
    const s = setup([{ shock: 0 }], 1e9);
    s.h.fake.mutate.setMoney(1e7 + 1e5); // 1.01e7 − 144,000 < 1e7
    s.execute([], [gymWrite(0)]);
    expect(callsOf(s.h, "setToGymWorkout")).toEqual([]);
    expect(callsOf(s.h, "setToCommitCrime")).toEqual([[0, "Shoplift"]]);
  });

  it("admitted: the gym write is made and the reservation counts toward spent", () => {
    const s = setup([{ shock: 0 }], 2e7);
    const result = s.execute([], [gymWrite(0)]);
    expect(callsOf(s.h, "setToGymWorkout")).toEqual([[0, "Powerhouse Gym", "dex"]]);
    expect(result.gymReservations).toEqual([0]);
    expect(result.budget.spent).toBe(RESERVATION);
  });
});

describe("executeSleeves: spend accounting and strict stop", () => {
  // money 2e7, reserve 1e7, share 0.1 → cap = 1e6.
  it("a successful travel counts $200k toward the cap: a later $900k aug no longer fits", () => {
    const s = setup(
      [
        { shock: 0, city: "Aevum" },
        { shock: 0, purchasableAugs: [{ name: "A", cost: 900_000 }] },
      ],
      2e7,
    );
    const result = s.execute(
      [{ kind: "aug", sleeve: 1, aug: "A", cost: 900_000 }],
      [
        {
          sleeve: 0,
          phase: "travel",
          desired: "CLASS:Powerhouse Gym:dex",
          write: { call: "travel", city: "Sector-12" },
          reason: "test",
        },
      ],
    );
    expect(callsOf(s.h, "travel")).toEqual([[0, "Sector-12"]]);
    expect(augBuys(s.h)).toEqual([]); // 200,000 + 900,000 > 1,000,000
    expect(result.budget.spent).toBe(200_000);
    expect(result.purchases.map((p) => [p.kind, p.cost, p.ok])).toEqual([
      ["travel", 200_000, true],
    ]);
  });

  it("strict priority: once a buy is over the cap, a cheaper later buy is not substituted", () => {
    const s = setup(
      [
        {
          shock: 0,
          purchasableAugs: [
            { name: "Big", cost: 1.5e6 },
            { name: "Small", cost: 1e5 },
          ],
        },
      ],
      2e7,
    );
    const result = s.execute([
      { kind: "aug", sleeve: 0, aug: "Big", cost: 1.5e6 },
      { kind: "aug", sleeve: 0, aug: "Small", cost: 1e5 },
    ]);
    expect(augBuys(s.h)).toEqual([]);
    expect(result.spendStop).toMatch(/^hold: buy aug "Big" sleeve=0 cost .* over cap/);
    expect(
      s.lines.filter((l) => l.includes('buy aug "Small"') && l.includes("over cap")),
    ).toHaveLength(1);
  });

  it("a positive cost refused on the live reserve stops later positive buys, but a $0 buy still goes through", () => {
    const s = setup(
      [
        {
          shock: 0,
          purchasableAugs: [
            { name: "A", cost: 1e6 },
            { name: "B", cost: 1e5 },
            { name: "Free", cost: 0 },
          ],
        },
      ],
      1e9,
    );
    s.h.fake.mutate.setMoney(1.05e7); // A would leave 9.5e6 < 1e7; B alone would fit (1.04e7)
    const result = s.execute([
      { kind: "aug", sleeve: 0, aug: "A", cost: 1e6 },
      { kind: "aug", sleeve: 0, aug: "B", cost: 1e5 },
      { kind: "aug", sleeve: 0, aug: "Free", cost: 0 },
    ]);
    expect(augBuys(s.h)).toEqual(["Free"]);
    expect(result.spendStop).toMatch(/^hold: .*would fall below reserve 10000000/);
  });

  it.each([0.5, 1])(
    "shock %s (> 0, however small) blocks an aug; shock exactly 0 allows it",
    (shock) => {
      const s = setup(
        [
          { shock, purchasableAugs: [{ name: "A", cost: 0 }] },
          { shock: 0, purchasableAugs: [{ name: "B", cost: 0 }] },
        ],
        1e9,
      );
      s.execute([
        { kind: "aug", sleeve: 0, aug: "A", cost: 0 },
        { kind: "aug", sleeve: 1, aug: "B", cost: 0 },
      ]);
      expect(augBuys(s.h)).toEqual(["B"]);
      expect(s.lines).toContain(`sleeves: buy aug "A" sleeve=0 refused: shock ${shock} > 0`);
    },
  );
});

describe("executeSleeves: write guards", () => {
  it("writes only on change: a desired task equal to the live task makes no call", () => {
    const s = setup(
      [
        { shock: 0, task: "CRIME:Shoplift" },
        { shock: 0, task: "CRIME:Mug" },
      ],
      1e9,
    );
    const crime = (sleeve: number): SleeveAssignment => ({
      sleeve,
      phase: "crime",
      desired: "CRIME:Shoplift",
      write: { call: "setToCommitCrime", crime: "Shoplift" },
      reason: "test",
    });
    s.execute([], [crime(0), crime(1)]);
    expect(callsOf(s.h, "setToCommitCrime")).toEqual([[1, "Shoplift"]]);
  });

  const cyberSec: FixtureSleeveFaction[] = [
    { name: "CyberSec", member: true, offers: ["hacking"] },
  ];
  const factionWrite = (sleeve: number): SleeveAssignment => ({
    sleeve,
    phase: "faction",
    desired: "FACTION:CyberSec:hacking",
    write: { call: "setToFactionWork", faction: "CyberSec", workType: "hacking" },
    reason: "test",
  });

  it("pre-check: a faction another sleeve is decided onto (not yet live) is never written", () => {
    const s = setup([{ shock: 0 }, { shock: 0 }], 1e9, {}, { factions: cyberSec });
    s.execute([], [factionWrite(0), factionWrite(1)]);
    expect(callsOf(s.h, "setToFactionWork")).toEqual([]);
    expect(s.h.fake.counters.factionWorkThrows).toBe(0);
    expect(s.lines).toContain(
      "sleeves: sleeve=0 setToFactionWork skipped: faction conflict: sleeve 1 is assigned CyberSec",
    );
  });

  it("gang faction unknown (gangReadError): no setToFactionWork at all", () => {
    const s = setup([{ shock: 0 }], 1e9, {}, { factions: cyberSec });
    s.execute([], [factionWrite(0)], { obs: { gangReadError: "gang.inGang failed: x" } });
    expect(callsOf(s.h, "setToFactionWork")).toEqual([]);
    expect(s.lines).toContain(
      "sleeves: sleeve=0 setToFactionWork skipped: faction conflict: gang faction unknown (gang.inGang failed: x)",
    );
  });
});

describe("executeSleeves: cumulative reserve headroom across admissions (Iron Law 5)", () => {
  // Observed at $1e9 (cap = 0.1 × (1e9 − 1e7) = 9.9e7, never binding here);
  // another module then spends, so live money is just above the $1e7 reserve.
  // Gym reservations are not charged by the game during the evaluation, so
  // live money alone never shows them: headroom must be cumulative.
  const fresh = (augCost: number): FixtureSleeve[] => [
    { shock: 0, purchasableAugs: [{ name: "A", cost: augCost }] },
    { shock: 0 },
  ];

  it("live 1.02e7: two $144k gyms + a $100k aug (388k) never all pass a 200k headroom", () => {
    const s = setup(fresh(100_000), 1e9);
    s.h.fake.mutate.setMoney(1.02e7);
    const result = s.execute(
      [{ kind: "aug", sleeve: 0, aug: "A", cost: 100_000 }],
      [gymWrite(0), gymWrite(1)],
    );
    // Gym 0: 1.02e7 − 144k = 1.0056e7 ≥ 1e7. Gym 1: 1.0056e7 − 144k < 1e7 → crime.
    expect(callsOf(s.h, "setToGymWorkout")).toEqual([[0, "Powerhouse Gym", "dex"]]);
    expect(callsOf(s.h, "setToCommitCrime")).toEqual([[1, "Shoplift"]]);
    // Aug: 1.0056e7 − 100k < 1e7 → not bought (the old per-item check bought it).
    expect(augBuys(s.h)).toEqual([]);
    expect(result.budget.spent).toBe(RESERVATION);
    expect(s.h.money() - RESERVATION).toBeGreaterThanOrEqual(1e7);
  });

  it("live 1.1e7: a $144k gym then a $900k aug would end at 9.956e6 < reserve, so the aug is refused", () => {
    const s = setup(fresh(900_000), 1e9);
    s.h.fake.mutate.setMoney(1.1e7);
    s.execute([{ kind: "aug", sleeve: 0, aug: "A", cost: 900_000 }], [gymWrite(1)]);
    expect(callsOf(s.h, "setToGymWorkout")).toEqual([[1, "Powerhouse Gym", "dex"]]);
    expect(augBuys(s.h)).toEqual([]);
    expect(s.h.money()).toBe(1.1e7);
  });

  it("live 1.1e7: a $144k gym then an $800k aug fits (1.0056e7 left) and both go through", () => {
    const s = setup(fresh(800_000), 1e9);
    s.h.fake.mutate.setMoney(1.1e7);
    s.execute([{ kind: "aug", sleeve: 0, aug: "A", cost: 800_000 }], [gymWrite(1)]);
    expect(callsOf(s.h, "setToGymWorkout")).toEqual([[1, "Powerhouse Gym", "dex"]]);
    expect(augBuys(s.h)).toEqual(["A"]);
    expect(s.h.money() - RESERVATION).toBe(1.1e7 - 800_000 - RESERVATION);
    expect(s.h.money() - RESERVATION).toBeGreaterThanOrEqual(1e7);
  });

  it("starting-money headroom (obs.money − charged − uncharged) binds when live money lags a charge", () => {
    // Observed $1.2e7, reserve $1e7. maxSpendShare 2 is out of schema bounds,
    // so the cap (2 × 2e6 = 4e6) does not bind here: only the starting-money
    // term can stop the second buy. getPlayer() keeps reporting $1.2e7 after
    // the first charge (a stale live read). A: 1.2e7 − 1.5e6 = 1.05e7 ≥ 1e7,
    // bought. B by live money alone: 1.2e7 − 1e6 ≥ 1e7; by starting money:
    // 1.2e7 − 1.5e6 − 1e6 = 9.5e6 < 1e7 → refused.
    const s = setup(
      [
        { shock: 0, purchasableAugs: [{ name: "A", cost: 1.5e6 }] },
        { shock: 0, purchasableAugs: [{ name: "B", cost: 1e6 }] },
      ],
      1.2e7,
      { maxSpendShare: 2 },
    );
    const real = s.h.ns;
    const stale = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === "getPlayer") {
          return () => ({ ...target.getPlayer(), money: 1.2e7 });
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const result = s.execute(
      [
        { kind: "aug", sleeve: 0, aug: "A", cost: 1.5e6 },
        { kind: "aug", sleeve: 1, aug: "B", cost: 1e6 },
      ],
      [],
      { ns: stale },
    );
    expect(augBuys(s.h)).toEqual(["A"]);
    expect(result.budget.spent).toBe(1.5e6);
    expect(s.h.money()).toBe(1.05e7);
    expect(s.lines.some((l) => l.includes('aug "B"') && l.includes("not bought"))).toBe(true);
  });

  it("a $0 aug is still bought after the gyms used up the headroom (zero-cost rule)", () => {
    const s = setup(fresh(0), 1e9);
    s.h.fake.mutate.setMoney(1.02e7);
    s.execute([{ kind: "aug", sleeve: 0, aug: "A", cost: 0 }], [gymWrite(0), gymWrite(1)]);
    expect(augBuys(s.h)).toEqual(["A"]);
  });
});

describe("executeSleeves: the result carries the assignments as executed", () => {
  it("a refused gym reservation reports the sleeve as crime, with the live pause", () => {
    const s = setup([{ shock: 0 }], 2e7);
    const result = s.execute([], [gymWrite(0)], { paused: true });
    expect(result.assignments).toEqual([
      expect.objectContaining({
        sleeve: 0,
        phase: "crime",
        desired: "CRIME:Shoplift",
        reason: expect.stringContaining("gym skipped: paused: coordination unavailable"),
      }),
    ]);
    expect(result.paused?.reason).toMatch(/^paused: coordination unavailable/);
    expect(result.liveTasks[0]).toBe("CRIME:Shoplift");
  });

  it("a refused travel (paused at the re-read) commits the best crime instead, as the single write", () => {
    const s = setup([{ shock: 0, city: "Aevum" }], 2e7);
    const result = s.execute(
      [],
      [
        {
          sleeve: 0,
          phase: "travel",
          desired: "CLASS:Powerhouse Gym:dex",
          write: { call: "travel", city: "Sector-12" },
          reason: "test",
        },
      ],
      { paused: true },
    );
    expect(callsOf(s.h, "travel")).toEqual([]);
    expect(callsOf(s.h, "setToCommitCrime")).toEqual([[0, "Shoplift"]]);
    expect(result.assignments[0]).toMatchObject({ phase: "crime", desired: "CRIME:Shoplift" });
    expect(result.purchases).toEqual([]);
  });

  it("a plan that is not changed is reported unchanged, with no pause", () => {
    const s = setup([{ shock: 0 }], 2e7);
    const plan = gymWrite(0);
    const result = s.execute([], [plan]);
    expect(result.assignments).toEqual([plan]);
    expect(result.paused).toBeNull();
  });
});
