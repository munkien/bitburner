/**
 * S2: the pure sleeves strategy — the A8 gate (spec § 9 criterion 1), the
 * manual state machine (§ 7.3), the spend plan (§ 7.5) and the write order
 * (§ 7.4.6).
 *
 * Observations are hand-built. Expected crimes come from the independent
 * oracle (`sleeves-test-oracle.ts`), never from `sleeves/crime.ts`.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../packages/suite/src/config/defaults.ts";
import { resolveSleevesConfig } from "../../packages/suite/src/sleeves/config.ts";
import {
  EMPTY_SLEEVES_STATE,
  decideSleeves,
  recordWriteOutcome,
} from "../../packages/suite/src/sleeves/strategy.ts";
import type {
  DeepPartial,
  ResolvedSleevesConfig,
  SleeveDecision,
  SleeveObservationAvailable,
  SleeveRecord,
  SleeveSnapshot,
  SleevesCoordination,
  SleevesState,
} from "../../packages/suite/src/sleeves/types.ts";
import { oracleBest, oracleSuccess, stats, type OracleStats } from "./sleeves-test-oracle.ts";

// Balanced preset (spec § 5.1).
const RESERVE = 10_000_000;
const SHARE = 0.1;
const WINDOW_MS = 1800 * 1000;
// v3.0.1: Powerhouse Gym costMult 20 × $120/s (LocationsMetadata.ts:324-327, ClassWork.tsx:53-71).
const POWERHOUSE_PER_EVAL = 120 * 20 * 60;
const TRAVEL = 200e3; // Constants.ts:28

const BASE: ResolvedSleevesConfig = resolveSleevesConfig(DEFAULTS.sleeves, 10).config;

function merge<T>(base: T, patch: unknown): T {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return patch as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) out[key] = merge(out[key], value);
  return out as T;
}

function cfg(patch: DeepPartial<ResolvedSleevesConfig> = {}): ResolvedSleevesConfig {
  return merge(BASE, patch);
}

interface SleeveSpec {
  shock?: number;
  sync?: number;
  memory?: number;
  city?: string;
  skills?: Partial<OracleStats>;
  task?: string;
  augs?: { name: string; cost: number }[] | null;
  memoryCost?: number | null;
}

/** A ready sleeve: shock 0, sync 100, memory 10, dex/agi 30 (Shoplift success 1). */
function sleeve(index: number, spec: SleeveSpec = {}): SleeveSnapshot {
  const skills = stats({ dexterity: 30, agility: 30, ...spec.skills });
  return {
    index,
    task: spec.task ?? "IDLE",
    person: {
      hp: { current: 10, max: 10 },
      skills,
      exp: { hacking: 0, strength: 0, defense: 0, dexterity: 0, agility: 0, charisma: 0 },
      mults: { crime_success: 1, crime_money: 1, faction_rep: 1 },
      city: spec.city ?? "Sector-12",
      shock: spec.shock ?? 0,
      sync: spec.sync ?? 100,
      memory: spec.memory ?? 10,
      storedCycles: 0,
    },
    purchasableAugs: spec.augs === undefined ? [] : spec.augs,
    memoryUpgradeCost:
      spec.memoryCost === undefined
        ? 1e12 * Math.pow(1.02, (spec.memory ?? 10) - 1)
        : spec.memoryCost,
  };
}

const FACTIONS = ["NiteSec", "CyberSec", "Sector-12", "Fulcrum Secret Technologies", "Slum Snakes"];

function obs(
  sleeves: SleeveSnapshot[],
  over: Partial<SleeveObservationAvailable> = {},
): SleeveObservationAvailable {
  return {
    at: 0,
    bitNode: 10,
    resetMarker: { lastAugReset: 0, lastNodeReset: 0 },
    money: 1e9,
    karma: 0,
    playerFactions: FACTIONS,
    covenantMember: false,
    sleeves,
    sleeveCost: null,
    bladeburner: { inBladeburner: false, contractCounts: null },
    gangFaction: null,
    ...over,
  };
}

function rep(faction: string) {
  return { faction, targetRep: 10_000, currentRep: 1, augmentation: null };
}

function coord(over: Partial<SleevesCoordination> = {}): SleevesCoordination {
  return { at: 0, savingFor: null, repFactions: [], playerFaction: null, ...over };
}

/** State in which the suite set each sleeve's current task (no first sight, no window). */
function owned(tasks: string[], extra: Partial<SleeveRecord>[] = []): SleevesState {
  return {
    resetMarker: { lastAugReset: 0, lastNodeReset: 0 },
    bladeburnerInfiltrating: false,
    sleeves: tasks.map((task, i) => ({
      lastSet: task,
      lastSetAt: 0,
      manual: null,
      rejectedWork: {},
      ...extra[i],
    })),
  };
}

interface Run {
  config?: ResolvedSleevesConfig;
  coordination?: SleevesCoordination | null;
  now?: number;
  money?: number;
  state?: SleevesState;
}

function run(o: SleeveObservationAvailable, r: Run = {}): SleeveDecision {
  return decideSleeves(
    o,
    r.config ?? BASE,
    {
      now: r.now ?? 0,
      money: r.money ?? o.money,
      coordination: r.coordination === undefined ? coord() : r.coordination,
    },
    r.state ?? owned(o.sleeves.map((s) => ("readError" in s ? "IDLE" : s.task))),
  );
}

const desired = (d: SleeveDecision): (string | null)[] => d.assignments.map((a) => a.desired);
const phases = (d: SleeveDecision): string[] => d.assignments.map((a) => a.phase);
const shoplift = "CRIME:Shoplift";
const FA = "BLADEBURNER:General:Field Analysis";

describe("A8 phase table: recovery and sync first", () => {
  it("shock 50 → RECOVERY even at sync 10; shock 0 → not recovery", () => {
    const d = run(obs([sleeve(0, { shock: 50, sync: 10 }), sleeve(1, { shock: 0 })]));
    expect(desired(d)).toEqual(["RECOVERY", shoplift]);
    expect(d.assignments[0]?.reason).toBe("shock 50 > 0");
    expect(d.assignments[0]?.write).toEqual({ call: "setToShockRecovery" });
  });

  it("shock 0, sync 40 → SYNCHRO even with a rep faction, Bladeburner and a better crime", () => {
    const d = run(
      obs([sleeve(0, { sync: 40 })], {
        bladeburner: {
          inBladeburner: true,
          contractCounts: { Tracking: 30, "Bounty Hunter": 30, Retirement: 30 },
        },
      }),
      { coordination: coord({ repFactions: [rep("CyberSec")] }) },
    );
    expect(desired(d)).toEqual(["SYNCHRO"]);
    expect(d.assignments[0]?.reason).toBe("sync 40 < 50");
  });

  it("sync 50 and 60 → next phase; target 100 with sync 60 → SYNCHRO; sync disabled at 40 → next phase", () => {
    expect(desired(run(obs([sleeve(0, { sync: 50 }), sleeve(1, { sync: 60 })])))).toEqual([
      shoplift,
      shoplift,
    ]);
    expect(
      desired(
        run(obs([sleeve(0, { sync: 60 })]), { config: cfg({ phases: { sync: { target: 100 } } }) }),
      ),
    ).toEqual(["SYNCHRO"]);
    expect(
      desired(
        run(obs([sleeve(0, { sync: 40 })]), {
          config: cfg({ phases: { sync: { enabled: false } } }),
        }),
      ),
    ).toEqual([shoplift]);
  });
});

describe("A8 phase table: faction for the rep targets", () => {
  const three = () => obs([sleeve(0), sleeve(1), sleeve(2)]);
  const AB = { repFactions: [rep("NiteSec"), rep("CyberSec")] };
  const factionOf = (d: SleeveDecision) => desired(d).filter((t) => t?.startsWith("FACTION:"));

  it("defaults with playerFaction A: one sleeve on A, none on B", () => {
    const d = run(three(), { coordination: coord({ ...AB, playerFaction: "NiteSec" }) });
    expect(factionOf(d)).toEqual(["FACTION:NiteSec:hacking"]);
    expect(desired(d).filter((t) => t === shoplift)).toHaveLength(2);
  });

  it("maxSleeves 2 → one on A and one on B, never two on A", () => {
    const d = run(three(), {
      coordination: coord({ ...AB, playerFaction: "NiteSec" }),
      config: cfg({ phases: { faction: { maxSleeves: 2 } } }),
    });
    expect(factionOf(d)).toEqual(["FACTION:NiteSec:hacking", "FACTION:CyberSec:hacking"]);
  });

  it("maxSleevesOnPlayerFaction 0 → B", () => {
    const d = run(three(), {
      coordination: coord({ ...AB, playerFaction: "NiteSec" }),
      config: cfg({ phases: { faction: { maxSleevesOnPlayerFaction: 0 } } }),
    });
    expect(factionOf(d)).toEqual(["FACTION:CyberSec:hacking"]);
    expect(d.events).toContain(
      "faction skipped: NiteSec is the player's faction (maxSleevesOnPlayerFaction 0)",
    );
  });

  it("playerFaction null → A", () => {
    expect(factionOf(run(three(), { coordination: coord(AB) }))).toEqual([
      "FACTION:NiteSec:hacking",
    ]);
  });

  it("the gang faction is never worked: falls through to the next faction", () => {
    const d = run(obs([sleeve(0)], { gangFaction: "NiteSec" }), { coordination: coord(AB) });
    expect(desired(d)).toEqual(["FACTION:CyberSec:hacking"]);
    expect(d.events).toContain("faction skipped: NiteSec is the gang faction");
  });

  it("a faction occupied by a manual sleeve is skipped; the sleeve falls through to crime", () => {
    const state = owned(
      ["CRIME:Shoplift", "FACTION:CyberSec:hacking"],
      [{}, { manual: { since: 0, until: WINDOW_MS, task: "FACTION:CyberSec:hacking" } }],
    );
    const d = run(obs([sleeve(0), sleeve(1, { task: "FACTION:CyberSec:hacking" })]), {
      coordination: coord({ repFactions: [rep("CyberSec")] }),
      state,
      now: 60_000,
    });
    expect(phases(d)).toEqual(["crime", "manual"]);
    expect(d.events).toContain("faction skipped: CyberSec is occupied by sleeve 1");
  });

  it("a stale repFactions entry that is not a member faction is skipped (setToFactionWork would throw)", () => {
    // Coordination may be up to coordinationMaxAgeSec old and an aug install drops memberships.
    const d = run(obs([sleeve(0)]), {
      coordination: coord({ repFactions: [rep("BitRunners"), rep("CyberSec")] }),
    });
    expect(desired(d)).toEqual(["FACTION:CyberSec:hacking"]);
    expect(d.events).toContain("faction skipped: BitRunners is not a member faction");
  });

  it("a lone non-member rep faction falls through to crime, or to Bladeburner when in it", () => {
    const coordination = coord({ repFactions: [rep("BitRunners")] });
    const crime = run(obs([sleeve(0)]), { coordination });
    expect(desired(crime)).toEqual([shoplift]);
    expect(crime.events).toContain("faction skipped: BitRunners is not a member faction");

    const inBb = obs([sleeve(0)], {
      bladeburner: {
        inBladeburner: true,
        contractCounts: { Tracking: 30, "Bounty Hunter": 30, Retirement: 30 },
      },
    });
    expect(desired(run(inBb, { coordination }))).toEqual([FA]);
  });

  it("a faction whose offered work types were all rejected is skipped", () => {
    const state = owned(["IDLE"], [{ rejectedWork: { CyberSec: ["hacking"] } }]);
    const d = run(obs([sleeve(0)]), {
      coordination: coord({ repFactions: [rep("CyberSec")] }),
      state,
    });
    expect(desired(d)).toEqual([shoplift]);
  });

  it("a rejected work type is skipped in favour of the next best offered type", () => {
    // Security (12.6) would win; with it rejected, field (≈10.5) beats hacking (1).
    const state = owned(["IDLE"], [{ rejectedWork: { "Sector-12": ["security"] } }]);
    const d = run(obs([sleeve(0)]), {
      coordination: coord({ repFactions: [rep("Sector-12")] }),
      state,
    });
    expect(desired(d)).toEqual(["FACTION:Sector-12:field"]);
  });

  it("repFactions [] or coordination null → crime; savingFor set keeps the faction", () => {
    expect(desired(run(obs([sleeve(0)]), { coordination: coord() }))).toEqual([shoplift]);
    expect(desired(run(obs([sleeve(0)]), { coordination: null }))).toEqual([shoplift]);
    const saving = run(obs([sleeve(0)]), {
      coordination: coord({ repFactions: [rep("CyberSec")], savingFor: { name: "X", price: 5e9 } }),
    });
    expect(desired(saving)).toEqual(["FACTION:CyberSec:hacking"]);
    expect(saving.paused).toEqual({ reason: "paused: saving for X at 5e9" });
  });

  it("work type is the argmax of the simplified rep score (Sector-12 offers all three)", () => {
    // Combat 1+1+30+30, hack 1, int 0: security 0.9·63/4.5 = 12.6 > field 0.9·64/5.5 ≈ 10.5 > hacking 1.
    const d = run(obs([sleeve(0)]), { coordination: coord({ repFactions: [rep("Sector-12")] }) });
    expect(desired(d)).toEqual(["FACTION:Sector-12:security"]);
    const hacker = run(obs([sleeve(0, { skills: { hacking: 300 } })]), {
      coordination: coord({ repFactions: [rep("Sector-12")] }),
    });
    expect(desired(hacker)).toEqual(["FACTION:Sector-12:hacking"]);
  });
});

describe("A8 phase table: Bladeburner", () => {
  const bb = (counts: number | null) =>
    ({
      inBladeburner: true,
      contractCounts:
        counts === null ? null : { Tracking: 30, "Bounty Hunter": counts, Retirement: 50 },
    }) as const;
  const four = () => [
    sleeve(0, { skills: { dexterity: 30, agility: 30 } }),
    sleeve(1, { skills: { dexterity: 10, agility: 10 } }),
    sleeve(2, { skills: { dexterity: 20, agility: 20 } }),
    sleeve(3, { skills: { dexterity: 5, agility: 5 } }),
  ];

  it("not in Bladeburner → no Bladeburner task", () => {
    const d = run(obs(four()));
    expect(desired(d).some((t) => t === FA || t === "INFILTRATE")).toBe(false);
  });

  it("contracts low (m=5): the two lowest-$/s sleeves get one INFILTRATE and one Field Analysis", () => {
    const d = run(obs(four(), { bladeburner: bb(5) }));
    expect([desired(d)[1], desired(d)[3]].sort()).toEqual([FA, "INFILTRATE"]);
    expect(phases(d)[0]).toBe("crime");
    expect(phases(d)[2]).toBe("crime");
    expect(d.nextState.bladeburnerInfiltrating).toBe(true);
  });

  it("hysteresis at m=15 keeps the current mode either way; m=25 → Field Analysis", () => {
    const infiltrating = {
      ...owned(["IDLE", "INFILTRATE", "IDLE", FA]),
      bladeburnerInfiltrating: true,
    };
    const live = four().map((s, i) =>
      i === 1 ? { ...s, task: "INFILTRATE" } : i === 3 ? { ...s, task: FA } : s,
    );
    const keep = run(obs(live, { bladeburner: bb(15) }), { state: infiltrating });
    expect(desired(keep)[1]).toBe("INFILTRATE");
    expect(keep.assignments[1]?.write).toBeNull();
    expect(keep.nextState.bladeburnerInfiltrating).toBe(true);

    const notInfiltrating = owned(["IDLE", FA, "IDLE", FA]);
    const liveFA = four().map((s, i) => (i === 1 || i === 3 ? { ...s, task: FA } : s));
    const stay = run(obs(liveFA, { bladeburner: bb(15) }), { state: notInfiltrating });
    expect([desired(stay)[1], desired(stay)[3]]).toEqual([FA, FA]);
    expect(stay.nextState.bladeburnerInfiltrating).toBe(false);

    const recovered = run(obs(live, { bladeburner: bb(25) }), { state: infiltrating });
    expect([desired(recovered)[1], desired(recovered)[3]]).toEqual([FA, FA]);
    expect(recovered.nextState.bladeburnerInfiltrating).toBe(false);
  });

  it("unknown contract counts → Field Analysis only", () => {
    const d = run(obs(four(), { bladeburner: bb(null) }));
    expect([desired(d)[1], desired(d)[3]]).toEqual([FA, FA]);
    expect(d.assignments[1]?.reason).toContain("contract counts unavailable");
  });

  it("a manual Bladeburner sleeve takes a slot (capacity maxSleeves − manual)", () => {
    const state = owned(
      ["IDLE", "IDLE", "IDLE", FA],
      [{}, {}, {}, { manual: { since: 0, until: WINDOW_MS, task: FA } }],
    );
    const sleeves = four().map((s, i) => (i === 3 ? { ...s, task: FA } : s));
    const d = run(obs(sleeves, { bladeburner: bb(30) }), { state, now: 1 });
    expect(desired(d).filter((t) => t === FA)).toHaveLength(1);
    expect(desired(d)[1]).toBe(FA);
  });
});

describe("A8 phase table: crime, gym and travel", () => {
  it("money argmax at three stat profiles matches the oracle; karma objective picks Homicide", () => {
    const fresh = stats();
    const mid = stats({
      strength: 80,
      defense: 80,
      dexterity: 120,
      agility: 90,
      charisma: 40,
      hacking: 50,
    });
    const strong = stats({
      strength: 400,
      defense: 400,
      dexterity: 400,
      agility: 400,
      charisma: 400,
      hacking: 400,
    });
    const config = cfg({ phases: { gym: { enabled: false } } });
    const d = run(
      obs([
        sleeve(0, { skills: fresh }),
        sleeve(1, { skills: mid }),
        sleeve(2, { skills: strong }),
      ]),
      { config },
    );
    expect(oracleBest(fresh, "money")).toBe("Shoplift");
    expect(desired(d)).toEqual(
      [fresh, mid, strong].map((profile) => `CRIME:${oracleBest(profile, "money")}`),
    );

    const combat = stats({ strength: 100, defense: 100, dexterity: 100, agility: 100 });
    const karma = run(obs([sleeve(0, { skills: combat })], { karma: 0 }), {
      config: cfg({ phases: { crime: { karmaGoal: -54000 } } }),
    });
    expect(oracleBest(combat, "karma")).toBe("Homicide");
    expect(desired(karma)).toEqual(["CRIME:Homicide"]);
    // Goal reached: back to money.
    const reached = run(obs([sleeve(0, { skills: combat })], { karma: -60000 }), {
      config: cfg({ phases: { crime: { karmaGoal: -54000 } } }),
    });
    expect(desired(reached)).toEqual([`CRIME:${oracleBest(combat, "money")}`]);
  });

  it("fresh sleeve → CLASS:Powerhouse Gym:dex (Shoplift 0.04 < 0.50; dex 1 < 100), reservation planned", () => {
    expect(oracleSuccess(stats(), "Shoplift")).toBeCloseTo(0.041, 3);
    const d = run(obs([sleeve(0, { skills: stats() })]));
    expect(desired(d)).toEqual(["CLASS:Powerhouse Gym:dex"]);
    expect(d.assignments[0]?.write).toEqual({
      call: "setToGymWorkout",
      gym: "Powerhouse Gym",
      stat: "dex",
    });
    expect(d.assignments[0]?.reason).toBe("Shoplift success 0.04<0.50; dex 1<100");
    expect(d.budget.plannedSpend).toBe(POWERHOUSE_PER_EVAL);
  });

  it("success ≥ 0.5 → crime; stat at maxStatLevel → crime; paused → crime", () => {
    // dex + agi = 25 → Shoplift success 25/975·20 ≈ 0.513.
    const ok = run(obs([sleeve(0, { skills: { dexterity: 13, agility: 12 } })]));
    expect(desired(ok)).toEqual([shoplift]);
    expect(ok.assignments[0]?.reason).toMatch(/success=0\.51≥0\.50$/);

    const capped = run(obs([sleeve(0, { skills: stats() })]), {
      config: cfg({ phases: { gym: { maxStatLevel: 1 } } }),
    });
    expect(desired(capped)).toEqual([shoplift]);

    const paused = run(obs([sleeve(0, { skills: stats() })]), {
      coordination: coord({ savingFor: { name: "N", price: 5e9 } }),
    });
    expect(desired(paused)).toEqual([shoplift]);
    expect(paused.assignments[0]?.reason).toContain("gym skipped: paused: saving for N at 5e9");
    expect(paused.budget.plannedSpend).toBe(0);
  });

  it("a gym reservation that does not fit the cap → crime", () => {
    // cap = 0.1 × (money − reserve) below one Powerhouse evaluation ($144k).
    const money = RESERVE + 1e6;
    const d = run(obs([sleeve(0, { skills: stats() })], { money }));
    expect(desired(d)).toEqual([shoplift]);
    expect(d.assignments[0]?.reason).toMatch(
      /gym skipped: hold: gym reservation sleeve=0 cost 1\.44e5 does not fit/,
    );
  });

  it("city ≠ gym city → travel only this evaluation, then the gym next evaluation", () => {
    const first = run(obs([sleeve(0, { skills: stats(), city: "Aevum" })]));
    expect(first.assignments[0]).toMatchObject({
      phase: "travel",
      write: { call: "travel", city: "Sector-12" },
    });
    expect(first.purchases).toEqual([
      { kind: "travel", sleeve: 0, city: "Sector-12", cost: TRAVEL },
    ]);
    const afterTravel = recordWriteOutcome(
      first.nextState,
      0,
      { call: "travel", city: "Sector-12" },
      0,
      "ok",
    );
    const second = run(obs([sleeve(0, { skills: stats(), city: "Sector-12" })]), {
      state: afterTravel,
      now: 60_000,
    });
    expect(second.assignments[0]).toMatchObject({
      phase: "gym",
      desired: "CLASS:Powerhouse Gym:dex",
    });
    expect(second.purchases).toEqual([]);
  });

  it("travel disabled → crime with the reason", () => {
    const d = run(obs([sleeve(0, { skills: stats(), city: "Aevum" })]), {
      config: cfg({ phases: { travel: { enabled: false } } }),
    });
    expect(desired(d)).toEqual([shoplift]);
    expect(d.assignments[0]?.reason).toContain("gym skipped: travel disabled");
  });

  it("phases.order with bladeburner before faction gives Bladeburner the sleeves first", () => {
    const o = obs([sleeve(0), sleeve(1)], {
      bladeburner: {
        inBladeburner: true,
        contractCounts: { Tracking: 30, "Bounty Hunter": 30, Retirement: 30 },
      },
    });
    const coordination = coord({ repFactions: [rep("CyberSec")] });
    expect(desired(run(o, { coordination }))).toEqual(["FACTION:CyberSec:hacking", FA]);
    expect(
      desired(
        run(o, {
          coordination,
          config: cfg({ phases: { order: ["bladeburner", "faction", "crime"] } }),
        }),
      ),
    ).toEqual([FA, FA]);
    // Crime first: everything commits crime even with a rep faction.
    expect(
      desired(run(o, { coordination, config: cfg({ phases: { order: ["crime", "faction"] } }) })),
    ).toEqual([shoplift, shoplift]);
  });
});

describe("A8 tie-breaks (one test each)", () => {
  const cyber = coord({ repFactions: [rep("CyberSec")] });

  it("faction slot: an incumbent beats a higher-scoring sleeve", () => {
    const sleeves = [
      sleeve(0, { skills: { hacking: 500 } }),
      sleeve(1, { task: "FACTION:CyberSec:hacking" }),
    ];
    const d = run(obs(sleeves), { coordination: cyber });
    // Sleeve 0 scores 500 for CyberSec hacking work against the incumbent's 1.
    expect(desired(d)[0]?.startsWith("CRIME:")).toBe(true);
    expect(desired(d)[1]).toBe("FACTION:CyberSec:hacking");
    expect(d.assignments[1]?.write).toBeNull();
    expect(d.assignments[1]?.reason).toContain("incumbent");
  });

  it("faction slot: otherwise the highest faction score wins", () => {
    const d = run(obs([sleeve(0), sleeve(1, { skills: { hacking: 50 } })]), {
      coordination: cyber,
    });
    expect(desired(d)).toEqual([shoplift, "FACTION:CyberSec:hacking"]);
  });

  it("faction slot: a score tie goes to the lowest index", () => {
    const d = run(obs([sleeve(0), sleeve(1)]), { coordination: cyber });
    expect(desired(d)).toEqual(["FACTION:CyberSec:hacking", shoplift]);
  });

  it("work type: a field/security tie goes to field", () => {
    // S = combat + hack + int = 45, cha 10: security 0.9·45/4.5 = 9 = field 0.9·55/5.5.
    const skills = {
      strength: 11,
      defense: 11,
      dexterity: 11,
      agility: 11,
      hacking: 1,
      charisma: 10,
    };
    const d = run(obs([sleeve(0, { skills })]), {
      coordination: coord({ repFactions: [rep("Sector-12")] }),
    });
    expect(desired(d)).toEqual(["FACTION:Sector-12:field"]);
  });

  it("work type: a security/hacking tie goes to security", () => {
    // Stats 1, int 0: security 0.9·5/4.5 = 1 = hacking 1 + 0/3; Fulcrum offers hacking and security.
    const d = run(obs([sleeve(0, { skills: stats() })]), {
      coordination: coord({ repFactions: [rep("Fulcrum Secret Technologies")] }),
    });
    expect(desired(d)).toEqual(["FACTION:Fulcrum Secret Technologies:security"]);
  });

  const bbObs = (sleeves: SleeveSnapshot[]) =>
    obs(sleeves, {
      bladeburner: {
        inBladeburner: true,
        contractCounts: { Tracking: 30, "Bounty Hunter": 30, Retirement: 30 },
      },
    });
  const oneSlot = cfg({ phases: { bladeburner: { maxSleeves: 1 } } });

  it("Bladeburner slot: an incumbent beats a lower-$/s sleeve", () => {
    const d = run(
      bbObs([sleeve(0, { skills: { dexterity: 5, agility: 5 } }), sleeve(1, { task: FA })]),
      {
        config: oneSlot,
      },
    );
    expect(desired(d)[1]).toBe(FA);
    expect(desired(d)[0]).not.toBe(FA);
  });

  it("Bladeburner slot: more incumbents than slots → the lowest-index incumbent keeps it", () => {
    // Sleeve 3 earns less than sleeve 1, so a $/s ranking of incumbents would also pick it.
    const d = run(
      bbObs([
        sleeve(0),
        sleeve(1, { task: FA }),
        sleeve(2),
        sleeve(3, { task: FA, skills: { dexterity: 5, agility: 5 } }),
      ]),
      { config: oneSlot },
    );
    expect(desired(d)[1]).toBe(FA);
    expect(desired(d)[3]).not.toBe(FA);
    expect(desired(d)[3]).not.toBe("INFILTRATE");
    expect(desired(d).filter((t) => t === FA || t === "INFILTRATE")).toHaveLength(1);
  });

  it("Bladeburner slot: otherwise the lowest best-crime $/s", () => {
    const d = run(bbObs([sleeve(0), sleeve(1, { skills: { dexterity: 5, agility: 5 } })]), {
      config: oneSlot,
    });
    expect(desired(d)).toEqual([shoplift, FA]);
  });

  it("Bladeburner slot: a $/s tie goes to the lowest index", () => {
    const d = run(bbObs([sleeve(0), sleeve(1)]), { config: oneSlot });
    expect(desired(d)).toEqual([FA, shoplift]);
  });

  it("infiltrator: the incumbent infiltrator keeps the single infiltration slot", () => {
    const state = { ...owned(["IDLE", "INFILTRATE"]), bladeburnerInfiltrating: true };
    const sleeves = [
      sleeve(0, { skills: { dexterity: 5, agility: 5 } }),
      sleeve(1, { task: "INFILTRATE" }),
    ];
    const o = obs(sleeves, {
      bladeburner: {
        inBladeburner: true,
        contractCounts: { Tracking: 3, "Bounty Hunter": 3, Retirement: 3 },
      },
    });
    const d = run(o, { state });
    expect(desired(d)).toEqual([FA, "INFILTRATE"]);
  });

  it("crime: in BN8 (no crime money) the money objective ranks by success", () => {
    const d = run(obs([sleeve(0, { skills: { strength: 100, defense: 100 } })], { bitNode: 8 }));
    // Shoplift success is 1 at dex/agi 30; it is first in table order among the success-1 crimes.
    expect(desired(d)).toEqual([shoplift]);
    expect(d.assignments[0]?.reason).toContain("ranked by success");
  });

  it("augs: cheapest first, then lower sleeve index, then aug name", () => {
    const d = run(
      obs([
        sleeve(0, {
          augs: [
            { name: "B", cost: 2e6 },
            { name: "Z", cost: 1e6 },
            { name: "A", cost: 1e6 },
          ],
        }),
        sleeve(1, {
          augs: [
            { name: "A", cost: 1e6 },
            { name: "C", cost: 5e5 },
          ],
        }),
      ]),
    );
    expect(d.purchases.map((p) => (p.kind === "aug" ? [p.sleeve, p.aug] : p.kind))).toEqual([
      [1, "C"],
      [0, "A"],
      [0, "Z"],
      [1, "A"],
      [0, "B"],
    ]);
  });

  it("Covenant floor: the lowest-memory sleeve, ties to the lowest index", () => {
    const covenant = { covenantMember: true, sleeveCost: 10e12, money: 1.2e14 };
    const d = run(
      obs([sleeve(0, { memory: 5 }), sleeve(1, { memory: 3 }), sleeve(2, { memory: 3 })], covenant),
    );
    expect(d.purchases).toEqual([
      { kind: "memory", sleeve: 1, cost: 1e12 * Math.pow(1.02, 2), tier: "floor" },
    ]);
  });
});

describe("spend plan (spec § 7.5)", () => {
  const covenant = { bitNode: 10, covenantMember: true } as const;

  it("3a: augs cheapest first, then one new sleeve, no memory; within the cap", () => {
    const money = 1.2e14;
    const d = run(
      obs(
        [
          sleeve(0, {
            augs: [
              { name: "A", cost: 5e8 },
              { name: "B", cost: 2e9 },
            ],
          }),
          sleeve(1, { augs: [{ name: "A", cost: 5e8 }] }),
        ],
        { ...covenant, money, sleeveCost: 10e12 },
      ),
    );
    expect(d.purchases).toEqual([
      { kind: "aug", sleeve: 0, aug: "A", cost: 5e8 },
      { kind: "aug", sleeve: 1, aug: "A", cost: 5e8 },
      { kind: "aug", sleeve: 0, aug: "B", cost: 2e9 },
      { kind: "sleeve", cost: 10e12 },
    ]);
    expect(d.budget.cap).toBeCloseTo(SHARE * (money - RESERVE), 0);
    expect(d.budget.plannedSpend).toBe(5e8 + 5e8 + 2e9 + 10e12);
  });

  it("3b: a memory-1 sleeve is floored before the next sleeve", () => {
    const d = run(
      obs([sleeve(0), sleeve(1), sleeve(2, { memory: 1 })], {
        ...covenant,
        money: 1.2e14,
        sleeveCost: 1e14,
      }),
    );
    expect(d.purchases).toEqual([{ kind: "memory", sleeve: 2, cost: 1e12, tier: "floor" }]);
  });

  it("3c: with no sleeve purchasable, one memory step for the lowest-memory sleeve", () => {
    const d = run(
      obs([sleeve(0, { memory: 10 }), sleeve(1, { memory: 30 })], {
        ...covenant,
        money: 1.5e13,
        sleeveCost: Infinity,
      }),
    );
    expect(d.purchases).toEqual([
      { kind: "memory", sleeve: 0, cost: 1e12 * Math.pow(1.02, 9), tier: "cap" },
    ]);
  });

  it("3d: strict — an unaffordable floor step blocks every Covenant buy", () => {
    const d = run(
      obs([sleeve(0, { memory: 3 }), sleeve(1, { memory: 10 })], {
        ...covenant,
        money: 5e12,
        sleeveCost: 10e12,
      }),
    );
    expect(d.purchases).toEqual([]);
    expect(
      d.events.some(
        (e) => e.startsWith("covenant: memory floor sleeve=0") && e.includes("no Covenant buy"),
      ),
    ).toBe(true);
  });

  it("no above-floor memory while a sleeve is purchasable, even when the sleeve does not fit", () => {
    const d = run(obs([sleeve(0, { memory: 10 })], { ...covenant, money: 5e13, sleeveCost: 1e14 }));
    expect(d.purchases).toEqual([]);
  });

  it("buySleeves false → memory up to the cap; never at or above memoryCap", () => {
    const config = cfg({ covenant: { buySleeves: false, memoryCap: 30 } });
    const d = run(
      obs([sleeve(0, { memory: 30 }), sleeve(1, { memory: 20 })], {
        ...covenant,
        money: 1e14,
        sleeveCost: 10e12,
      }),
      {
        config,
      },
    );
    expect(d.purchases).toEqual([
      { kind: "memory", sleeve: 1, cost: 1e12 * Math.pow(1.02, 19), tier: "cap" },
    ]);
    const full = run(
      obs([sleeve(0, { memory: 30 })], { ...covenant, money: 1e14, sleeveCost: 10e12 }),
      { config },
    );
    expect(full.purchases).toEqual([]);
  });

  it("no Covenant buy outside BN10 or without Covenant membership", () => {
    const sleeves = [sleeve(0, { memory: 1 })];
    expect(run(obs(sleeves, { bitNode: 4, covenantMember: true, money: 1e14 })).purchases).toEqual(
      [],
    );
    expect(
      run(obs(sleeves, { bitNode: 10, covenantMember: false, money: 1e14 })).purchases,
    ).toEqual([]);
  });

  it("paused (savingFor or no coordination) → zero positive spend", () => {
    const o = obs([sleeve(0, { augs: [{ name: "A", cost: 5e8 }], memory: 1 })], {
      ...covenant,
      money: 1e14,
      sleeveCost: 10e12,
    });
    const saving = run(o, { coordination: coord({ savingFor: { name: "N", price: 5e9 } }) });
    expect(saving.purchases).toEqual([]);
    expect(saving.events).toContain("hold: paused: saving for N at 5e9");
    const stale = decideSleeves(
      o,
      BASE,
      {
        now: 0,
        money: o.money,
        coordination: null,
        coordinationWhy: "coordination stale (age 300s > 120s)",
      },
      owned(["IDLE"]),
    );
    expect(stale.purchases).toEqual([]);
    expect(stale.paused?.reason).toBe(
      "paused: coordination unavailable (coordination stale (age 300s > 120s))",
    );
  });

  it("A14: a $0 aug is planned below reserve and while saving; the paid one is not", () => {
    const d = run(
      obs(
        [
          sleeve(0, {
            augs: [
              { name: "Free", cost: 0 },
              { name: "Paid", cost: 1e6 },
            ],
          }),
        ],
        { money: 5e6 },
      ),
      {
        coordination: coord({ savingFor: { name: "N", price: 5e9 } }),
      },
    );
    expect(d.purchases).toEqual([{ kind: "aug", sleeve: 0, aug: "Free", cost: 0 }]);
    expect(d.budget.plannedSpend).toBe(0);
  });

  it("a $0 Covenant buy passes the pause but still needs BN10 + Covenant", () => {
    const sleeves = [sleeve(0, { memory: 1, memoryCost: 0 })];
    const paused = coord({ savingFor: { name: "N", price: 5e9 } });
    expect(
      run(obs(sleeves, { ...covenant, money: 0 }), { coordination: paused }).purchases,
    ).toEqual([{ kind: "memory", sleeve: 0, cost: 0, tier: "floor" }]);
    expect(
      run(obs(sleeves, { bitNode: 1, covenantMember: true, money: 0 }), { coordination: paused })
        .purchases,
    ).toEqual([]);
  });

  it("negative, NaN and infinite costs are never planned", () => {
    const d = run(
      obs([
        sleeve(0, {
          augs: [
            { name: "N", cost: -1 },
            { name: "X", cost: Number.NaN },
            { name: "I", cost: Infinity },
            { name: "OK", cost: 1 },
          ],
        }),
      ]),
    );
    expect(d.purchases).toEqual([{ kind: "aug", sleeve: 0, aug: "OK", cost: 1 }]);
    expect(d.events).toContain('refuse aug "N" sleeve=0: invalid cost -1');
    expect(d.events).toContain('refuse aug "X" sleeve=0: invalid cost NaN');
    for (const memoryCost of [Infinity, -5, Number.NaN]) {
      const bad = run(
        obs([sleeve(0, { memory: 1, memoryCost })], {
          ...covenant,
          money: 1e14,
          sleeveCost: 10e12,
        }),
      );
      expect(bad.purchases).toEqual([]);
    }
  });

  it("no aug for a sleeve with shock > 0 (the game list is not shock-filtered)", () => {
    const d = run(
      obs([
        sleeve(0, { shock: 5, augs: [{ name: "A", cost: 1 }] }),
        sleeve(1, { augs: [{ name: "B", cost: 2 }] }),
      ]),
    );
    expect(d.purchases).toEqual([{ kind: "aug", sleeve: 1, aug: "B", cost: 2 }]);
  });

  it("maxBuysPerCycle bounds the planned purchases, $0 ones included", () => {
    const augs = Array.from({ length: 6 }, (_, k) => ({ name: `A${k}`, cost: k === 0 ? 0 : k }));
    const d = run(obs([sleeve(0, { augs })]), { config: cfg({ maxBuysPerCycle: 3 }) });
    expect(d.purchases.map((p) => (p.kind === "aug" ? p.aug : p.kind))).toEqual(["A0", "A1", "A2"]);
  });

  it("strict priority: the first positive cost that does not fit stops later items", () => {
    const money = RESERVE + 1e7; // cap 1e6
    const d = run(
      obs(
        [
          sleeve(0, { augs: [{ name: "Big", cost: 2e6 }] }),
          sleeve(1, { augs: [{ name: "Small", cost: 3e6 }] }),
        ],
        { money },
      ),
    );
    expect(d.purchases).toEqual([]);
    expect(d.reason).toMatch(
      /^hold: aug "Big" sleeve=0 cost 2e6 does not fit \(spent=0\/cap=1e6 reserve=1e7\)$/,
    );
  });

  it("money at or below the reserve holds every positive spend", () => {
    const d = run(obs([sleeve(0, { augs: [{ name: "A", cost: 1 }] })], { money: RESERVE }));
    expect(d.purchases).toEqual([]);
    expect(d.reason).toBe("hold: money 1e7 below sleeves reserve 1e7");
    expect(d.budget.cap).toBe(0);
  });

  it("total planned spend (gym + travel + augs) stays within the cap and reserve", () => {
    const money = RESERVE + 3e6; // cap 3e5
    const d = run(
      obs(
        [
          sleeve(0, { skills: stats() }),
          sleeve(1, { skills: stats(), city: "Aevum" }),
          sleeve(2, { augs: [{ name: "A", cost: 1e5 }] }),
        ],
        { money },
      ),
    );
    // Gym reservation $144k fits; travel $200k does not (144k + 200k > 300k) and stops spending.
    expect(d.assignments.map((a) => a.phase)).toEqual(["gym", "crime", "crime"]);
    expect(d.purchases).toEqual([]);
    expect(d.budget.plannedSpend).toBe(POWERHOUSE_PER_EVAL);
    expect(d.budget.plannedSpend).toBeLessThanOrEqual(d.budget.cap);
  });
});

describe("manual state machine (spec § 7.3)", () => {
  const now = 10 * 60_000;

  it("first sight idle → adopted and written, no window", () => {
    const d = run(obs([sleeve(0)]), { state: EMPTY_SLEEVES_STATE });
    expect(d.assignments[0]).toMatchObject({
      phase: "crime",
      desired: shoplift,
      write: { call: "setToCommitCrime", crime: "Shoplift" },
    });
    expect(d.nextState.sleeves[0]?.manual).toBeNull();
  });

  it("first sight on the desired task → adopted with zero writes (lastSet = live)", () => {
    const d = run(obs([sleeve(0, { shock: 100, task: "RECOVERY" })]), {
      state: EMPTY_SLEEVES_STATE,
      now,
    });
    expect(d.assignments[0]).toMatchObject({
      phase: "recovery",
      write: null,
      reason: "shock 100 > 0",
    });
    expect(d.writeOrder).toEqual([]);
    expect(d.nextState.sleeves[0]).toMatchObject({ lastSet: "RECOVERY", manual: null });
  });

  it("first sight on a foreign task → manual window (pre-existing), zero writes and zero augs", () => {
    const d = run(obs([sleeve(0, { task: "CRIME:Mug", augs: [{ name: "A", cost: 1 }] })]), {
      state: EMPTY_SLEEVES_STATE,
      now,
    });
    expect(d.assignments[0]).toMatchObject({ phase: "manual", desired: null, write: null });
    expect(d.nextState.sleeves[0]?.manual).toEqual({
      since: now,
      until: now + WINDOW_MS,
      task: "CRIME:Mug",
    });
    expect(d.purchases).toEqual([]);
    expect(
      d.events.some((e) =>
        /^sleeve=0 manual until .*pre-existing task CRIME:Mug; window 1800s/.test(e),
      ),
    ).toBe(true);
  });

  it("a game-forced idle is never manual: reclaimed and written this evaluation", () => {
    const d = run(obs([sleeve(0, { task: "IDLE" })]), { state: owned(["RECOVERY"]), now });
    expect(d.assignments[0]).toMatchObject({
      phase: "crime",
      write: { call: "setToCommitCrime", crime: "Shoplift" },
    });
    expect(d.assignments[0]?.reason).toMatch(
      /^reclaimed idle \(last set RECOVERY\); crime "Shoplift"/,
    );
    expect(d.nextState.sleeves[0]?.manual).toBeNull();
  });

  it("recovery finished at shock 0 → the next write is SYNCHRO (not manual)", () => {
    const d = run(obs([sleeve(0, { task: "IDLE", shock: 0, sync: 1 })]), {
      state: owned(["RECOVERY"]),
      now,
    });
    expect(d.assignments[0]).toMatchObject({
      phase: "synchronize",
      write: { call: "setToSynchronize" },
    });
  });

  it("live ≠ last set → manual window for exactly manualWindowSec", () => {
    const d = run(obs([sleeve(0, { task: "CRIME:Mug" })]), { state: owned([shoplift]), now });
    expect(d.assignments[0]?.phase).toBe("manual");
    expect(d.nextState.sleeves[0]?.manual).toEqual({
      since: now,
      until: now + WINDOW_MS,
      task: "CRIME:Mug",
    });
    expect(
      d.events.some(
        (e) =>
          e.includes("sleeve=0 manual until") &&
          e.includes("live CRIME:Mug ≠ last set CRIME:Shoplift"),
      ),
    ).toBe(true);
  });

  const inWindow = (task: string, since = 0): SleevesState =>
    owned([shoplift], [{ manual: { since, until: since + WINDOW_MS, task } }]);

  it("inside the window: zero writes, the window is kept, the remaining time is in the reason", () => {
    const d = run(obs([sleeve(0, { task: "CRIME:Mug" })]), { state: inWindow("CRIME:Mug"), now });
    expect(d.assignments[0]).toMatchObject({ phase: "manual", write: null });
    expect(d.assignments[0]?.reason).toContain(`${(WINDOW_MS - now) / 1000}s left`);
    expect(d.nextState.sleeves[0]?.manual?.until).toBe(WINDOW_MS);
    expect(d.events).toEqual([]);
  });

  it("a further change restarts the window", () => {
    const d = run(obs([sleeve(0, { task: "FACTION:Sector-12:hacking" })]), {
      state: inWindow("CRIME:Mug"),
      now,
    });
    expect(d.nextState.sleeves[0]?.manual).toEqual({
      since: now,
      until: now + WINDOW_MS,
      task: "FACTION:Sector-12:hacking",
    });
    expect(d.events.some((e) => e.includes("window restarted"))).toBe(true);
  });

  it("idle inside the window stays untouched", () => {
    const d = run(obs([sleeve(0, { task: "IDLE" })]), { state: inWindow("CRIME:Mug"), now });
    expect(d.assignments[0]).toMatchObject({ phase: "manual", write: null });
    expect(d.nextState.sleeves[0]?.manual?.task).toBe("CRIME:Mug");
  });

  it("expiry reclaims: the table task is written and the window closes", () => {
    const d = run(obs([sleeve(0, { task: "CRIME:Mug" })]), {
      state: inWindow("CRIME:Mug"),
      now: WINDOW_MS,
    });
    expect(d.assignments[0]).toMatchObject({
      phase: "crime",
      write: { call: "setToCommitCrime", crime: "Shoplift" },
    });
    expect(d.events).toContain("sleeve=0 reclaimed (manual window expired)");
    expect(d.nextState.sleeves[0]).toMatchObject({ manual: null, lastSet: "CRIME:Mug" });
    // A failed reclaim write does not re-open a window next evaluation.
    const next = run(obs([sleeve(0, { task: "CRIME:Mug" })]), {
      state: d.nextState,
      now: WINDOW_MS + 60_000,
    });
    expect(next.assignments[0]?.phase).toBe("crime");
  });

  it("manualWindowSec 0 reclaims every differing task at once", () => {
    const config = cfg({ manualWindowSec: 0 });
    const d = run(obs([sleeve(0, { task: "CRIME:Mug" }), sleeve(1, { task: "CRIME:Heist" })]), {
      // Sleeve 0: live ≠ last set; sleeve 1: first sight on a foreign task.
      state: owned([shoplift]),
      config,
      now,
    });
    expect(phases(d)).toEqual(["crime", "crime"]);
    expect(d.writeOrder).toEqual([0, 1]);
  });

  it("an aug reset clears every record: prestige RECOVERY is adopted, no window, no write", () => {
    const state: SleevesState = {
      ...owned(
        [shoplift, "FACTION:CyberSec:hacking"],
        [
          {},
          { manual: { since: 0, until: 1e12, task: "x" }, rejectedWork: { CyberSec: ["field"] } },
        ],
      ),
      bladeburnerInfiltrating: true,
    };
    const o = obs(
      [
        sleeve(0, { shock: 100, sync: 10, task: "RECOVERY" }),
        sleeve(1, { shock: 100, sync: 10, task: "RECOVERY" }),
      ],
      {
        resetMarker: { lastAugReset: 5000, lastNodeReset: 0 },
      },
    );
    const d = run(o, { state, now });
    expect(phases(d)).toEqual(["recovery", "recovery"]);
    expect(d.writeOrder).toEqual([]);
    expect(
      d.nextState.sleeves.every(
        (r) => r.manual === null && Object.keys(r.rejectedWork).length === 0,
      ),
    ).toBe(true);
    expect(d.nextState.bladeburnerInfiltrating).toBe(false);
    expect(d.nextState.resetMarker).toEqual({ lastAugReset: 5000, lastNodeReset: 0 });
    expect(d.events[0]).toMatch(/^reset detected .*every record cleared$/);
  });

  it("an unreadable sleeve is skipped; its last-set faction counts as occupied", () => {
    const o = obs([{ index: 0, readError: "boom" }, sleeve(1)]);
    const d = run(o, {
      state: owned(["FACTION:CyberSec:hacking", "IDLE"]),
      coordination: coord({ repFactions: [rep("CyberSec")] }),
    });
    expect(d.assignments[0]).toMatchObject({
      phase: "skipped",
      desired: null,
      write: null,
      reason: "unreadable: boom",
    });
    expect(desired(d)[1]).toBe(shoplift);
    expect(d.nextState.sleeves[0]?.lastSet).toBe("FACTION:CyberSec:hacking");
  });

  it("records past the observed sleeve count are dropped and logged", () => {
    const d = run(obs([sleeve(0)]), { state: owned([shoplift, shoplift, shoplift]) });
    expect(d.nextState.sleeves).toHaveLength(1);
    expect(d.events).toContain("records dropped for sleeves 1,2 (getNumSleeves 1)");
  });

  it("an unavailable observation decides nothing and keeps the state", () => {
    const state = owned([shoplift]);
    const d = decideSleeves(
      { at: 0, unavailable: "getNumSleeves threw" },
      BASE,
      { now: 0, money: 0, coordination: null },
      state,
    );
    expect(d.assignments).toEqual([]);
    expect(d.purchases).toEqual([]);
    expect(d.nextState).toBe(state);
    expect(d.reason).toBe("unavailable: getNumSleeves threw");
  });
});

describe("write order (spec § 7.4.6) and write discipline", () => {
  it("a sleeve leaving a faction is written before the sleeve taking it", () => {
    const o = obs([sleeve(0, { shock: 50, task: "FACTION:CyberSec:hacking" }), sleeve(1)]);
    const d = run(o, { coordination: coord({ repFactions: [rep("CyberSec")] }) });
    expect(desired(d)).toEqual(["RECOVERY", "FACTION:CyberSec:hacking"]);
    expect(d.writeOrder).toEqual([0, 1]);
  });

  it("faction writes come last, leavers among them first", () => {
    const o = obs([
      sleeve(0),
      sleeve(1, { task: "FACTION:NiteSec:hacking" }),
      sleeve(2, { shock: 10 }),
    ]);
    // NiteSec is no longer a target: sleeve 0 wins the CyberSec tie (lowest index) and
    // sleeve 1 leaves NiteSec for Sector-12; the recovery write (non-faction) goes first.
    const d = run(o, {
      coordination: coord({ repFactions: [rep("CyberSec"), rep("Sector-12")] }),
      config: cfg({ phases: { faction: { maxSleeves: 2 } } }),
    });
    expect(desired(d)).toEqual([
      "FACTION:CyberSec:hacking",
      "FACTION:Sector-12:security",
      "RECOVERY",
    ]);
    expect(d.writeOrder).toEqual([2, 1, 0]);
  });

  it("an unchanged task is never rewritten; at most one write per sleeve", () => {
    const d = run(obs([sleeve(0, { task: shoplift }), sleeve(1, { task: "SYNCHRO", sync: 20 })]), {
      state: owned([shoplift, "SYNCHRO"]),
    });
    expect(d.assignments.map((a) => a.write)).toEqual([null, null]);
    expect(d.writeOrder).toEqual([]);
    expect(new Set(d.writeOrder).size).toBe(d.writeOrder.length);
  });
});

describe("recordWriteOutcome", () => {
  const state = owned(["IDLE"]);

  it("ok records the produced task as lastSet", () => {
    const next = recordWriteOutcome(state, 0, { call: "setToCommitCrime", crime: "Mug" }, 42, "ok");
    expect(next.sleeves[0]).toMatchObject({ lastSet: "CRIME:Mug", lastSetAt: 42 });
  });

  it("a false setToFactionWork records the rejected work type once", () => {
    const write = { call: "setToFactionWork", faction: "CyberSec", workType: "field" } as const;
    const once = recordWriteOutcome(state, 0, write, 1, "rejected");
    const twice = recordWriteOutcome(once, 0, write, 2, "rejected");
    expect(twice.sleeves[0]?.rejectedWork).toEqual({ CyberSec: ["field"] });
    expect(twice.sleeves[0]?.lastSet).toBe("IDLE");
  });

  it("a thrown write leaves the state unchanged", () => {
    expect(recordWriteOutcome(state, 0, { call: "setToSynchronize" }, 1, "failed")).toBe(state);
  });
});
