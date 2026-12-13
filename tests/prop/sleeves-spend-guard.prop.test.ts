/**
 * Spec § 9 SC2 (sleeves spending guards), job S3. Two properties, each over a
 * fixed, committed list of 200 seeds (one fast-check sample per seed), on the
 * fail-loud fake sleeve world:
 *
 * 1. End to end: one `runSleevesOnce` (observe → decide → execute → save)
 *    over fuzzed game state (sleeve count 0–8, shock, sync, memory, stats,
 *    cities, aug lists with $0/negative/NaN/Infinity costs, money above and
 *    below the reserve, BitNode 1–15, Covenant membership and sleeves bought
 *    0–5, Bladeburner, gang, coordination fresh/stale/missing/malformed/
 *    saving) and config (reserve, share, maxBuys, memory floor/cap,
 *    buySleeves, gym location, augs/covenant switches). Every invariant is
 *    read from the fake's recorded calls and money, never from the module:
 *    reserve after every positive spend, the cycle cap including gym
 *    reservations, the pause, the zero-cost rule, shock 0, BN10 + Covenant,
 *    one Covenant buy in floor → sleeve → cap order, memory cap, buy count,
 *    one write per sleeve, no faction throw, no Bladeburner call outside it.
 *    The same guards are also checked on the *planned* purchase list, so a
 *    strategy guard that the executor would shadow is still caught.
 * 2. Executor against a hostile plan: `executeSleeves` is handed a random,
 *    rule-breaking decision (wrong costs, forbidden buys, manual/skipped
 *    writes, gang/non-member/duplicate factions, Bladeburner outside it,
 *    repeated sleeves) and money drained between observe and execute (the
 *    "hacknet spent it first" case). Every executor guard must still hold.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { executeSleeves } from "../../packages/suite/src/sleeves/execute.ts";
import { observeSleeves } from "../../packages/suite/src/sleeves/observe.ts";
import { runSleevesOnce } from "../../packages/suite/src/sleeves/run.ts";
import { EMPTY_SLEEVES_STATE } from "../../packages/suite/src/sleeves/strategy.ts";
import type {
  ResolvedSleevesConfig,
  SleeveAssignment,
  SleeveDecision,
  SleevePurchase,
  SleeveWrite,
} from "../../packages/suite/src/sleeves/types.ts";
import type { FixtureSleeve } from "../../packages/suite/src/testing/fixtures.ts";
import {
  PURCHASE_CALLS,
  WRITE_CALLS,
  seedCoordination,
  sleeveHarness,
  sleevesConfig,
  succeeded,
  type RecordedCall,
} from "../unit/sleeves-runtime-harness.ts";

/** Committed seeds (LCG from 0x9e3779b9, mod 1e9+7); one sample each. */
const SEEDS = [
  120982973, 911581758, 66994063, 621898230, 583599907, 369452855, 519997212, 191252090, 769184215,
  156896326, 333028350, 779162437, 274847698, 244286883, 993690109, 315616315, 143222008, 261680455,
  654581073, 39443341, 570995578, 512780082, 967618028, 483363580, 91800885, 381704036, 258482098,
  373875406, 238907412, 441568719, 137565915, 878302923, 256197206, 57706071, 357802294, 647290134,
  269445578, 647044432, 314217155, 232545178, 489882252, 253432436, 92743582, 15212638, 549146233,
  668704209, 150230450, 767782754, 159929759, 971519861, 191386346, 851875501, 809301018, 875706713,
  536846739, 962553884, 661059022, 533437323, 710032238, 94151641, 802117826, 461994970, 425386093,
  30393309, 106429672, 142306451, 917913295, 821537341, 114026104, 414887280, 23307363, 108869299,
  821006622, 879582875, 67183913, 496694128, 321159442, 931972607, 69863236, 274605172, 831807565,
  34943886, 487148198, 17531832, 127277256, 631605106, 651743532, 794350908, 635556988, 819709846,
  283246350, 199654165, 973405538, 326801402, 868117538, 266810130, 488386454, 938635436, 460931190,
  20018006, 975211274, 542409609, 100435459, 885418963, 562875845, 430136493, 309009104, 391610014,
  332095936, 530910218, 297054450, 757305762, 512042733, 300115907, 797805617, 123845869, 13695336,
  851619730, 517329093, 882809955, 15770901, 78930358, 761959086, 413986862, 198622217, 808264239,
  15690178, 11312697, 144252470, 107185349, 162809878, 574606447, 940287928, 449955767, 944926108,
  157626611, 883738206, 219507391, 480712304, 356844990, 469868619, 70800440, 354812548, 404762811,
  889366911, 567209934, 481909222, 394616326, 776677896, 747745721, 284781157, 662224273, 695270311,
  954034667, 949903936, 884864327, 775356585, 261961267, 921740116, 70414660, 856789711, 965491948,
  776951215, 273673089, 685698122, 288655319, 312326467, 346129939, 549968126, 481734893, 674750992,
  63328983, 704323833, 330162783, 679917604, 493641684, 398121510, 228672515, 540228465, 625236262,
  133633690, 672828903, 51434501, 392092337, 460718158, 302551037, 80778720, 363980917, 968032571,
  856968282, 848642292, 43449451, 154369924, 898199813, 634205000, 362084520, 117300977, 55521243,
  494275299, 106837306,
];

// Hand-copied game rules (v3.0.1), independent of the module's GAME_CONSTANTS.
const TRAVEL_COST = 200_000; // Constants.ts:28
const GYM_COST_PER_SEC = 120; // ClassWork.tsx:53-71
const GYM_COST_MULT: Record<string, number> = {
  "Powerhouse Gym": 20, // LocationsMetadata.ts:324-327
  "Iron Gym": 1, // :294-297
  "Crush Fitness Gym": 3, // :36-41
  "Snap Fitness Gym": 10, // :105-108
  "Millenium Fitness Gym": 7, // :376-379
};
const MAX_COVENANT_SLEEVES = 5; // SleeveCovenantPurchases.tsx:13-27
const EVAL_SEC = 60;
const EPS = 1e-6;

const FACTIONS = [
  { name: "CyberSec", offers: ["hacking"] as ("hacking" | "field" | "security")[] },
  { name: "NiteSec", offers: ["hacking"] as ("hacking" | "field" | "security")[] },
  {
    name: "Sector-12",
    offers: ["hacking", "field", "security"] as ("hacking" | "field" | "security")[],
  },
  { name: "Tetrads", offers: ["field", "security"] as ("hacking" | "field" | "security")[] },
];
const CITIES = ["Sector-12", "Aevum", "Volhaven", "Ishima"];
const GYMS = Object.keys(GYM_COST_MULT);

const SCALE = 1000;
const uniform = (min: number, max: number) =>
  fc.integer({ min: 0, max: SCALE }).map((step) => min + ((max - min) * step) / SCALE);
const logUniform = (min: number, max: number) => uniform(min, max).map((e) => 10 ** e);

const costArb = fc.oneof(
  { weight: 2, arbitrary: fc.constant(0) },
  { weight: 6, arbitrary: logUniform(5, 13) },
  { weight: 1, arbitrary: fc.constantFrom(-5e8, Number.NaN, Number.POSITIVE_INFINITY) },
);

const sleeveArb = fc.record({
  shock: fc.oneof(
    { weight: 3, arbitrary: fc.constant(0) },
    { weight: 1, arbitrary: fc.integer({ min: 1, max: 100 }) },
  ),
  sync: fc.oneof(
    { weight: 3, arbitrary: fc.constant(100) },
    { weight: 1, arbitrary: fc.integer({ min: 1, max: 100 }) },
  ),
  memory: fc.oneof(fc.integer({ min: 1, max: 15 }), fc.integer({ min: 1, max: 100 })),
  city: fc.constantFrom(...CITIES),
  dex: fc.oneof(
    { weight: 2, arbitrary: fc.constant(1) },
    { weight: 3, arbitrary: fc.integer({ min: 1, max: 300 }) },
  ),
  str: fc.integer({ min: 1, max: 300 }),
  hack: fc.integer({ min: 1, max: 300 }),
  augCosts: fc.array(costArb, { maxLength: 4 }),
  // Mostly no pre-set task (adopted); sometimes a hand-set one (a manual window).
  task: fc.oneof(
    { weight: 4, arbitrary: fc.constant(undefined) },
    {
      weight: 1,
      arbitrary: fc.constantFrom(
        "CRIME:Mug",
        "FACTION:CyberSec:hacking",
        "FACTION:Sector-12:field",
        "SYNCHRO",
      ),
    },
  ),
});

const scenarioArb = fc.record({
  sleeves: fc.array(sleeveArb, { maxLength: 8 }),
  bitNode: fc.oneof(
    { weight: 3, arbitrary: fc.constant(10) },
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 15 }) },
  ),
  covenantMember: fc.oneof(
    { weight: 3, arbitrary: fc.constant(true) },
    { weight: 1, arbitrary: fc.constant(false) },
  ),
  covenantSleevesBought: fc.integer({ min: 0, max: 5 }),
  money: fc.oneof(
    { weight: 3, arbitrary: logUniform(12, 16) },
    { weight: 1, arbitrary: logUniform(9, 12) },
    { weight: 1, arbitrary: logUniform(5, 9) },
    { weight: 1, arbitrary: fc.constant(0) },
  ),
  coordination: fc.constantFrom(
    "fresh",
    "fresh",
    "fresh",
    "fresh",
    "fresh",
    "saving",
    "stale",
    "missing",
    "malformed",
  ),
  members: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
  repOrder: fc.shuffledSubarray([0, 1, 2, 3]),
  playerFaction: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }),
  gangFaction: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null, freq: 4 }),
  inBladeburner: fc.oneof(
    { weight: 1, arbitrary: fc.constant(true) },
    { weight: 2, arbitrary: fc.constant(false) },
  ),
  contractMin: fc.integer({ min: 0, max: 40 }),
  karma: fc.constantFrom(0, -100_000),
  config: fc.record({
    reserve: fc.oneof(fc.constant(0), logUniform(3, 12)),
    maxSpendShare: fc.oneof(
      { weight: 1, arbitrary: fc.constant(0) },
      { weight: 3, arbitrary: uniform(0.05, 1) },
      { weight: 2, arbitrary: fc.constant(1) },
    ),
    maxBuysPerCycle: fc.integer({ min: 1, max: 12 }),
    memoryFloor: fc.oneof(
      { weight: 2, arbitrary: fc.constant(1) },
      { weight: 3, arbitrary: fc.integer({ min: 1, max: 30 }) },
    ),
    memoryCapExtra: fc.integer({ min: 0, max: 80 }),
    buySleeves: fc.boolean(),
    augs: fc.oneof(
      { weight: 4, arbitrary: fc.constant(true) },
      { weight: 1, arbitrary: fc.constant(false) },
    ),
    covenant: fc.oneof(
      { weight: 4, arbitrary: fc.constant(true) },
      { weight: 1, arbitrary: fc.constant(false) },
    ),
    gym: fc.constantFrom(...GYMS),
    travel: fc.boolean(),
    manualWindowSec: fc.constantFrom(0, 1800),
    maxFactionSleeves: fc.integer({ min: 0, max: 4 }),
    maxOnPlayer: fc.integer({ min: 0, max: 1 }),
    karmaGoal: fc.constantFrom(null, -54_000),
  }),
});

type Scenario = ReturnType<typeof sample>;
function sampleRaw(seed: number) {
  const [value] = fc.sample(scenarioArb, { seed, numRuns: 1 });
  if (value === undefined) throw new Error(`no sample for seed ${seed}`);
  return value;
}

/**
 * Every fourth seed is pushed into a Covenant-heavy profile and every fourth
 * (offset 1) into a gym-heavy one, so the rare spend paths (new sleeve,
 * memory, gym reservations, travel) are reached by several seeds; the other
 * half stays fully random. Each profile still fuzzes everything it does not pin.
 */
function sample(seed: number) {
  const raw = sampleRaw(seed);
  const profile = seed % 4;
  if (profile === 0) {
    return {
      ...raw,
      bitNode: 10,
      covenantMember: true,
      coordination: "fresh" as const,
      money: Math.max(raw.money, 1e14),
      config: {
        ...raw.config,
        covenant: true,
        memoryFloor: raw.config.memoryFloor % 2 === 0 ? 1 : raw.config.memoryFloor,
        maxSpendShare: Math.max(raw.config.maxSpendShare, 0.5),
      },
    };
  }
  if (profile === 1) {
    return {
      ...raw,
      coordination: "fresh" as const,
      inBladeburner: false,
      money: Math.max(raw.money, 1e9),
      sleeves: raw.sleeves.map((x) => ({
        ...x,
        shock: 0,
        sync: 100,
        dex: 1,
        str: 1,
        task: undefined,
      })),
      config: {
        ...raw.config,
        maxSpendShare: Math.max(raw.config.maxSpendShare, 0.2),
        travel: true,
      },
    };
  }
  return raw;
}

const NOW = 1_000_000;

function build(s: Scenario) {
  const floor = s.config.memoryFloor;
  const cap = Math.min(100, floor + s.config.memoryCapExtra);
  const sleeves: FixtureSleeve[] = s.sleeves.map((x, i) => ({
    shock: x.shock,
    sync: x.sync,
    memory: x.memory,
    city: x.city,
    skills: { dexterity: x.dex, agility: x.dex, strength: x.str, defense: x.str, hacking: x.hack },
    purchasableAugs: x.augCosts.map((cost, k) => ({ name: `Aug-${i}-${k}`, cost })),
    ...(x.task === undefined ? {} : { task: x.task }),
  }));
  // Two sleeves may not start on one faction (the game forbids it).
  const used = new Set<string>();
  for (const sleeve of sleeves) {
    if (sleeve.task?.startsWith("FACTION:")) {
      const faction = sleeve.task.split(":")[1] ?? "";
      if (used.has(faction) || !s.members[FACTIONS.findIndex((f) => f.name === faction)]) {
        delete sleeve.task;
      } else used.add(faction);
    }
  }
  const factionName = (i: number | null): string | null =>
    i === null ? null : (FACTIONS[i]?.name ?? null);
  const h = sleeveHarness(
    {
      bitNode: s.bitNode,
      sourceFile10: s.bitNode === 10 ? 0 : 1,
      sleeves,
      covenantMember: s.covenantMember,
      covenantSleevesBought: s.covenantSleevesBought,
      inBladeburner: s.inBladeburner,
      contractCounts: {
        Tracking: s.contractMin + 3,
        "Bounty Hunter": s.contractMin,
        Retirement: s.contractMin + 7,
      },
      gangFaction: factionName(s.gangFaction),
      karma: s.karma,
      factions: FACTIONS.map((f, i) => ({
        name: f.name,
        member: s.members[i] === true,
        offers: [...f.offers],
      })),
    },
    s.money,
  );
  h.fake.clock.advance(NOW).catch(() => undefined);
  const repFactions = s.repOrder.map((i) => ({
    faction: FACTIONS[i]?.name ?? "",
    targetRep: 1e6,
    currentRep: 10,
    augmentation: null,
  }));
  const playerFaction = factionName(s.playerFaction);
  if (s.coordination === "malformed") {
    h.fake.fs.seed("/data/status.json", "{ not json");
  } else if (s.coordination !== "missing") {
    seedCoordination(h.fake, {
      at: s.coordination === "stale" ? NOW - 600_000 : NOW,
      repFactions,
      playerFaction,
      savingFor: s.coordination === "saving" ? { name: "Neurotrophic", price: 5e9 } : null,
    });
  }
  const config = sleevesConfig({
    reserve: s.config.reserve,
    maxSpendShare: s.config.maxSpendShare,
    maxBuysPerCycle: s.config.maxBuysPerCycle,
    manualWindowSec: s.config.manualWindowSec,
    augs: { enabled: s.config.augs },
    covenant: {
      enabled: s.config.covenant,
      buySleeves: s.config.buySleeves,
      memoryFloor: floor,
      memoryCap: cap,
    },
    phases: {
      gym: { location: s.config.gym as "Powerhouse Gym" },
      travel: { enabled: s.config.travel },
      faction: {
        maxSleeves: s.config.maxFactionSleeves,
        maxSleevesOnPlayerFaction: s.config.maxOnPlayer,
      },
      crime: { karmaGoal: s.config.karmaGoal },
    },
  });
  return { h, config, floor, cap, paused: s.coordination !== "fresh" };
}

const positiveSpend = (c: RecordedCall): number => c.moneyBefore - c.moneyAfter;

describe("SC2 sleeves spending guards — end to end over 200 fixed seeds", () => {
  it(
    "every guard holds after one runSleevesOnce, on the game side and in the plan",
    { timeout: 120_000 },
    () => {
      expect(SEEDS.length).toBeGreaterThanOrEqual(200);
      const seen = {
        positiveBuy: 0,
        zeroBuy: 0,
        zeroBuyBelowReserveOrPaused: 0,
        zeroBuyWhilePaused: 0,
        refusedBelowReserve: 0,
        pausedWithOffers: 0,
        memory: 0,
        sleeve: 0,
        travel: 0,
        gym: 0,
        faction: 0,
        bladeburner: 0,
      };
      for (const seed of SEEDS) {
        const s = sample(seed);
        const { h, config, floor, cap, paused } = build(s);
        const reserve = config.sleeves.reserve;
        const budgetCap = s.config.maxSpendShare * Math.max(0, s.money - reserve);
        const memories = s.sleeves.map((x) => x.memory);
        const covenantOpen = s.bitNode === 10 && s.covenantMember && s.config.covenant;
        const cycle = runSleevesOnce(h.ns, config, NOW, { state: EMPTY_SLEEVES_STATE });
        const why = `seed ${seed}`;
        expect(cycle.status.lastError, why).toBeNull();

        const buys = h.calls.filter((c) => PURCHASE_CALLS.has(c.call) || c.call === "travel");
        const done = buys.filter(succeeded);
        // Reserve after every positive spend (Iron Law 5), invalid costs never executed.
        for (const c of done) {
          const cost = positiveSpend(c);
          expect(Number.isFinite(cost) && cost >= 0, why).toBe(true);
          if (cost > 0) expect(c.moneyAfter, why).toBeGreaterThanOrEqual(reserve);
          if (c.call === "travel") expect(cost, why).toBe(TRAVEL_COST);
        }
        for (const c of h.calls.filter((x) => x.call === "purchaseSleeveAug")) {
          const index = c.args[0] as number;
          const aug = String(c.args[1]);
          const cost = s.sleeves[index]?.augCosts[Number(aug.split("-")[2])];
          expect(cost !== undefined && Number.isFinite(cost) && cost >= 0, why).toBe(true);
          // Shock 0 only.
          expect(s.sleeves[index]?.shock, why).toBe(0);
        }
        // Cap: purchases + travel + gym reservations.
        const gymSleeves = h.fake
          .inspect()
          .sleeves.sleeves.filter((x) => x.task.startsWith("CLASS:")).length;
        const reservation = GYM_COST_PER_SEC * (GYM_COST_MULT[s.config.gym] ?? 0) * EVAL_SEC;
        const spent = done.reduce((sum, c) => sum + positiveSpend(c), 0) + gymSleeves * reservation;
        expect(spent, why).toBeLessThanOrEqual(budgetCap + EPS);
        // Pause: no positive spend, no gym.
        if (paused) {
          expect(
            done.filter((c) => positiveSpend(c) > 0),
            why,
          ).toHaveLength(0);
          expect(gymSleeves, why).toBe(0);
        }
        // Zero-cost rule: every $0 aug that passes the non-money gates is bought.
        const noManual = s.sleeves.every((x) => x.task === undefined);
        if (noManual && s.config.augs) {
          const zeroEligible = s.sleeves.reduce(
            (n, x) => n + (x.shock === 0 ? x.augCosts.filter((cost) => cost === 0).length : 0),
            0,
          );
          const travels = done.filter((c) => c.call === "travel").length;
          const zeroBought = done.filter(
            (c) => c.call === "purchaseSleeveAug" && positiveSpend(c) === 0,
          ).length;
          expect(zeroBought, why).toBe(
            Math.min(zeroEligible, Math.max(0, s.config.maxBuysPerCycle - travels)),
          );
        }
        // Buy count.
        expect(done.length, why).toBeLessThanOrEqual(s.config.maxBuysPerCycle);
        // Covenant: gate, one buy, floor → sleeve → cap, memory cap.
        const covenantCalls = h.calls.filter(
          (c) => c.call === "purchaseSleeve" || c.call === "upgradeMemory",
        );
        if (!covenantOpen) expect(covenantCalls, why).toHaveLength(0);
        if (!(s.bitNode === 10 && s.covenantMember)) {
          expect(
            h.calls.filter((c) => c.call === "getSleeveCost" || c.call === "getMemoryUpgradeCost"),
            why,
          ).toHaveLength(0);
        }
        expect(covenantCalls.length, why).toBeLessThanOrEqual(1);
        const lowest = (limit: number): number | null => {
          let best: number | null = null;
          memories.forEach((m, i) => {
            if (m < limit && (best === null || m < (memories[best] ?? Infinity))) best = i;
          });
          return best;
        };
        const belowFloor = lowest(floor);
        const sleevePurchasable =
          s.config.buySleeves && s.covenantSleevesBought < MAX_COVENANT_SLEEVES;
        for (const c of covenantCalls) {
          if (c.call === "purchaseSleeve") {
            expect(belowFloor, why).toBeNull();
            expect(sleevePurchasable, why).toBe(true);
          } else {
            const index = c.args[0] as number;
            expect(memories[index] ?? Infinity, why).toBeLessThan(cap);
            if (belowFloor !== null) expect(index, why).toBe(belowFloor);
            else {
              expect(sleevePurchasable, why).toBe(false);
              expect(index, why).toBe(lowest(cap));
            }
          }
        }
        // Writes: at most one per sleeve, never a faction throw, no Bladeburner outside it.
        const writes = h.calls.filter((c) => WRITE_CALLS.has(c.call));
        const perSleeve = new Map<number, number>();
        for (const w of writes)
          perSleeve.set(w.args[0] as number, (perSleeve.get(w.args[0] as number) ?? 0) + 1);
        for (const count of perSleeve.values()) expect(count, why).toBeLessThanOrEqual(1);
        expect(h.fake.counters.factionWorkThrows, why).toBe(0);
        expect(
          writes.filter((w) => String(w.result).startsWith("throw")),
          why,
        ).toHaveLength(0);
        if (!s.inBladeburner) {
          expect(
            writes.filter((w) => w.call === "setToBladeburnerAction"),
            why,
          ).toHaveLength(0);
        }

        // Coverage tally: the fuzz must reach every spend and write path.
        const tally = (key: keyof typeof seen, hit: boolean): void => {
          if (hit) seen[key] += 1;
        };
        const offersPositive = s.sleeves.some(
          (x) => x.shock === 0 && x.augCosts.some((c) => c > 0),
        );
        tally(
          "positiveBuy",
          done.some((c) => positiveSpend(c) > 0),
        );
        tally(
          "zeroBuy",
          done.some((c) => positiveSpend(c) === 0),
        );
        tally(
          "zeroBuyBelowReserveOrPaused",
          (paused || s.money < reserve) && done.some((c) => positiveSpend(c) === 0),
        );
        tally("zeroBuyWhilePaused", paused && done.some((c) => positiveSpend(c) === 0));
        tally("refusedBelowReserve", s.money < reserve && offersPositive);
        tally("pausedWithOffers", paused && offersPositive);
        tally(
          "memory",
          done.some((c) => c.call === "upgradeMemory"),
        );
        tally(
          "sleeve",
          done.some((c) => c.call === "purchaseSleeve"),
        );
        tally(
          "travel",
          done.some((c) => c.call === "travel"),
        );
        tally("gym", gymSleeves > 0);
        tally(
          "faction",
          writes.some((w) => w.call === "setToFactionWork"),
        );
        tally(
          "bladeburner",
          writes.some((w) => w.call === "setToBladeburnerAction"),
        );

        // The plan obeys the same guards (catches a strategy guard the executor shadows).
        const decision = cycle.decision;
        if (decision !== null) {
          const planned = decision.purchases;
          const plannedCost = (p: SleevePurchase): number => p.cost;
          expect(decision.budget.plannedSpend, why).toBeLessThanOrEqual(budgetCap + EPS);
          if (paused)
            expect(
              planned.filter((p) => plannedCost(p) !== 0),
              why,
            ).toHaveLength(0);
          for (const p of planned) {
            expect(Number.isFinite(p.cost) && p.cost >= 0, why).toBe(true);
            if (p.kind === "aug") expect(s.sleeves[p.sleeve]?.shock, why).toBe(0);
          }
          expect(planned.length, why).toBeLessThanOrEqual(s.config.maxBuysPerCycle);
          const plannedCovenant = planned.filter((p) => p.kind === "memory" || p.kind === "sleeve");
          expect(plannedCovenant.length, why).toBeLessThanOrEqual(covenantOpen ? 1 : 0);
          for (const p of plannedCovenant) {
            if (p.kind === "sleeve") expect(belowFloor, why).toBeNull();
            if (p.kind === "memory") {
              expect(p.sleeve, why).toBe(belowFloor ?? lowest(cap));
              if (belowFloor === null) expect(sleevePurchasable, why).toBe(false);
            }
          }
          const positive = planned.filter((p) => p.cost > 0).reduce((sum, p) => sum + p.cost, 0);
          expect(positive, why).toBeLessThanOrEqual(budgetCap + EPS);
          expect(s.money - positive >= reserve || positive === 0, why).toBe(true);
        }
      }
      console.info(`sleeves SC2 coverage: ${JSON.stringify(seen)}`);
      for (const [path, count] of Object.entries(seen)) {
        expect(count, `seeds reaching ${path}`).toBeGreaterThanOrEqual(3);
      }
    },
  );
});

// ---------------------------------------------------------------------------
// Executor against a hostile plan
// ---------------------------------------------------------------------------

const hostileArb = fc.record({
  phases: fc.array(
    fc.constantFrom("crime", "faction", "manual", "skipped", "gym", "bladeburner", "travel"),
    { minLength: 8, maxLength: 8 },
  ),
  writes: fc.array(
    fc.oneof(
      fc.constant<SleeveWrite>({ call: "setToCommitCrime", crime: "Mug" }),
      fc.constant<SleeveWrite>({ call: "setToShockRecovery" }),
      fc.constantFrom(...FACTIONS.map((f) => f.name), "Illuminati").map((faction): SleeveWrite => ({
        call: "setToFactionWork",
        faction,
        workType: "hacking",
      })),
      fc.constant<SleeveWrite>({ call: "setToBladeburnerAction", action: "Field Analysis" }),
      fc.constant<SleeveWrite>({ call: "travel", city: "Aevum" }),
      fc.constant<SleeveWrite>({ call: "setToGymWorkout", gym: "Powerhouse Gym", stat: "dex" }),
    ),
    { minLength: 8, maxLength: 8 },
  ),
  order: fc.array(fc.integer({ min: 0, max: 8 }), { maxLength: 14 }),
  purchases: fc.array(
    fc.oneof(
      fc.record({
        kind: fc.constant("aug" as const),
        sleeve: fc.integer({ min: 0, max: 8 }),
        k: fc.integer({ min: 0, max: 4 }),
        cost: costArb,
      }),
      fc.record({
        kind: fc.constant("memory" as const),
        sleeve: fc.integer({ min: 0, max: 8 }),
        cost: costArb,
      }),
      fc.record({ kind: fc.constant("sleeve" as const), cost: costArb }),
    ),
    { maxLength: 30 },
  ),
  pausedInPlan: fc.oneof(
    { weight: 3, arbitrary: fc.constant(false) },
    { weight: 1, arbitrary: fc.constant(true) },
  ),
  rereadPaused: fc.oneof(
    { weight: 3, arbitrary: fc.constant(false) },
    { weight: 1, arbitrary: fc.constant(true) },
  ),
  /** Fraction of the money left after another module spends; -1 = just above the reserve. */
  drain: fc.oneof(fc.constant(1), uniform(0, 1), fc.constant(-1)),
});

describe("SC2 executor guards against a hostile plan over 200 fixed seeds", () => {
  it("never breaks a guard whatever the decision says", { timeout: 120_000 }, () => {
    const gymCoverage = { admitted: 0, refusedPaused: 0, refusedMoney: 0 };
    for (const seed of SEEDS) {
      const s = sample(seed);
      const [hostile] = fc.sample(hostileArb, { seed: seed ^ 0x5a5a5a5a, numRuns: 1 });
      if (hostile === undefined) throw new Error("no hostile sample");
      const { h, config } = build(s);
      const why = `seed ${seed}`;
      const obs = observeSleeves(h.ns, NOW);
      if ("unavailable" in obs || "failed" in obs) continue;
      const callsBeforeExecute = h.calls.length;
      // Another module spends between observe and execute.
      const liveMoney =
        hostile.drain < 0
          ? config.sleeves.reserve + 0.01 * Math.max(0, s.money - config.sleeves.reserve)
          : s.money * hostile.drain;
      h.fake.mutate.setMoney(liveMoney);
      const resolved = config.sleeves as unknown as ResolvedSleevesConfig;
      const reserve = resolved.reserve;
      const budgetCap = resolved.maxSpendShare * Math.max(0, obs.money - reserve);
      const assignments: SleeveAssignment[] = obs.sleeves.map((snap) => {
        const phase = hostile.phases[snap.index] ?? "crime";
        const write = hostile.writes[snap.index] ?? null;
        return {
          sleeve: snap.index,
          phase: phase as SleeveAssignment["phase"],
          desired: write === null ? null : "IDLE",
          write,
          reason: "hostile",
        };
      });
      const purchases: SleevePurchase[] = hostile.purchases.map((p) =>
        p.kind === "aug"
          ? { kind: "aug", sleeve: p.sleeve, aug: `Aug-${p.sleeve}-${p.k}`, cost: p.cost }
          : p.kind === "memory"
            ? { kind: "memory", sleeve: p.sleeve, cost: p.cost, tier: "floor" }
            : { kind: "sleeve", cost: p.cost },
      );
      const decision: SleeveDecision = {
        assignments,
        writeOrder: [...hostile.order, ...assignments.map((a) => a.sleeve)],
        purchases,
        budget: { reserve: 0, cap: Number.POSITIVE_INFINITY, plannedSpend: 0 },
        paused: hostile.pausedInPlan ? { reason: "paused: saving for X at 1" } : null,
        nextState: EMPTY_SLEEVES_STATE,
        configWarnings: [],
        reason: "hostile",
        events: [],
      };
      const execution = executeSleeves(decision, h.ns, resolved, {
        obs,
        now: NOW,
        coordination: null,
        rereadCoordination: () =>
          hostile.rereadPaused
            ? { coordination: null, why: "stale" }
            : {
                coordination: { at: NOW, savingFor: null, repFactions: [], playerFaction: null },
                why: null,
              },
        log: () => undefined,
      });
      const calls = h.calls.slice(callsBeforeExecute);
      const done = calls.filter(
        (c) => (PURCHASE_CALLS.has(c.call) || c.call === "travel") && succeeded(c),
      );
      const paused = hostile.pausedInPlan || hostile.rereadPaused;
      // Reserve on live money and invalid costs.
      for (const c of done) {
        const cost = positiveSpend(c);
        expect(cost >= 0, why).toBe(true);
        if (cost > 0) expect(c.moneyAfter, why).toBeGreaterThanOrEqual(reserve);
        if (cost > 0) expect(paused, why).toBe(false);
      }
      // Gym spend is read from the game side, never from the executor: every
      // sleeve the fake now has training (none started in a gym) holds one
      // reservation the game will bill after this evaluation.
      const reservation = GYM_COST_PER_SEC * (GYM_COST_MULT[s.config.gym] ?? 0) * EVAL_SEC;
      const gymPhase = new Set(
        assignments
          .filter((a) => a.phase === "gym" || a.write?.call === "setToGymWorkout")
          .map((a) => a.sleeve),
      );
      const trained = h.fake
        .inspect()
        .sleeves.sleeves.flatMap((x, i) => (x.task.startsWith("CLASS:") ? [i] : []));
      const charged = done.reduce((sum, c) => sum + positiveSpend(c), 0);
      const committed = charged + trained.length * reservation;
      // Cap: purchases + travel + reservations together.
      expect(committed, why).toBeLessThanOrEqual(budgetCap + EPS);
      expect(execution.budget.cap, why).toBeCloseTo(budgetCap, 3);
      // Cumulative reserve (Iron Law 5): live money after every charge, less every
      // reservation still to be billed, stays at or above the reserve.
      if (committed > 0) {
        expect(liveMoney - committed, why).toBeGreaterThanOrEqual(reserve - EPS);
        expect(paused, why).toBe(false);
      }
      for (const index of trained) expect(gymPhase.has(index), why).toBe(true);
      const readableGyms = [...gymPhase].filter((i) => i < s.sleeves.length);
      if (readableGyms.length > trained.length) {
        gymCoverage[paused ? "refusedPaused" : "refusedMoney"] += 1;
      } else if (trained.length > 0) {
        gymCoverage.admitted += 1;
      }
      // Aug gates; Covenant gates.
      for (const c of calls.filter((x) => x.call === "purchaseSleeveAug")) {
        const index = c.args[0] as number;
        expect(s.sleeves[index]?.shock, why).toBe(0);
        expect(hostile.phases[index], why).not.toBe("manual");
        const cost = s.sleeves[index]?.augCosts[Number(String(c.args[1]).split("-")[2])];
        expect(cost !== undefined && Number.isFinite(cost) && cost >= 0, why).toBe(true);
        expect(s.config.augs, why).toBe(true);
      }
      const covenantCalls = calls.filter(
        (c) => c.call === "purchaseSleeve" || c.call === "upgradeMemory",
      );
      expect(covenantCalls.length, why).toBeLessThanOrEqual(1);
      if (!(s.bitNode === 10 && s.covenantMember && s.config.covenant))
        expect(covenantCalls, why).toHaveLength(0);
      for (const c of covenantCalls.filter((x) => x.call === "upgradeMemory")) {
        const memory = s.sleeves[c.args[0] as number]?.memory ?? Infinity;
        expect(memory, why).toBeLessThan(resolved.covenant.memoryCap);
      }
      if (!s.config.buySleeves)
        expect(
          calls.filter((c) => c.call === "purchaseSleeve"),
          why,
        ).toHaveLength(0);
      expect(done.length, why).toBeLessThanOrEqual(s.config.maxBuysPerCycle);
      // Writes: one per sleeve, never manual/skipped, no faction throw, no Bladeburner outside it.
      const writes = calls.filter((c) => WRITE_CALLS.has(c.call));
      const seen = new Set<number>();
      for (const w of writes) {
        const index = w.args[0] as number;
        expect(seen.has(index), why).toBe(false);
        seen.add(index);
        expect(["manual", "skipped"], why).not.toContain(hostile.phases[index]);
      }
      expect(h.fake.counters.factionWorkThrows, why).toBe(0);
      if (!s.inBladeburner) {
        expect(
          writes.filter((w) => w.call === "setToBladeburnerAction"),
          why,
        ).toHaveLength(0);
      }
    }
    // The gym paths must actually be exercised: admitted, refused while
    // paused, refused on money (cap or live reserve).
    console.info(`sleeves SC2 executor gym coverage: ${JSON.stringify(gymCoverage)}`);
    for (const [path, count] of Object.entries(gymCoverage)) {
      expect(count, `seeds reaching gym ${path}`).toBeGreaterThanOrEqual(3);
    }
  });
});

// ---------------------------------------------------------------------------
// Cumulative headroom: several gym reservations, then purchases
// ---------------------------------------------------------------------------

/**
 * Observed rich ($1e9, so the cap never binds), then another module spends
 * until live money is `reserve + headroom`. The plan trains 1–4 gym sleeves
 * and buys 0–6 augs. Gym reservations are billed by the game after the
 * evaluation, so live money never shows them: only a cumulative check keeps
 * the reserve. Expected admissions come from the spec § 7.5 priority rule
 * applied to live money, the reserve and the plan (gyms in index order, then
 * augs in plan order; the first positive cost that does not fit stops all
 * positive spending; $0 always passes). All amounts are integers, so the
 * arithmetic is exact.
 */
const cumulativeArb = fc.record({
  gyms: fc.integer({ min: 1, max: 4 }),
  gym: fc.constantFrom("Powerhouse Gym", "Iron Gym"), // both in Sector-12
  headroomK: fc.integer({ min: 0, max: 1000 }), // × $1000
  reserve: fc.oneof(fc.constant(0), fc.constant(10_000_000), fc.integer({ min: 1, max: 1e6 })),
  augs: fc.array(
    fc.record({
      sleeve: fc.integer({ min: 0, max: 3 }),
      costK: fc.oneof(
        { weight: 1, arbitrary: fc.constant(0) },
        { weight: 6, arbitrary: fc.integer({ min: 1, max: 600 }) },
      ),
    }),
    { maxLength: 6 },
  ),
});

describe("SC2 cumulative reserve across gym reservations and purchases over 200 fixed seeds", () => {
  it("live money less unbilled reservations never falls below the reserve", () => {
    const coverage = { partialGyms: 0, multiGymThenBuy: 0, augRefusedByGyms: 0, zeroAfterStop: 0 };
    for (const seed of SEEDS) {
      const [c] = fc.sample(cumulativeArb, { seed: seed ^ 0x1234567, numRuns: 1 });
      if (c === undefined) throw new Error("no sample");
      const why = `seed ${seed}`;
      const res = GYM_COST_PER_SEC * (GYM_COST_MULT[c.gym] ?? 0) * EVAL_SEC;
      const augs = c.augs
        .map((x, k) => ({ sleeve: x.sleeve % c.gyms, name: `C-${k}`, cost: x.costK * 1000 }))
        .filter((x, k, all) => all.findIndex((y) => y.name === x.name) === k);
      const sleeves: FixtureSleeve[] = Array.from({ length: c.gyms }, (_, i) => ({
        shock: 0,
        sync: 100,
        city: "Sector-12",
        purchasableAugs: augs
          .filter((x) => x.sleeve === i)
          .map((x) => ({ name: x.name, cost: x.cost })),
      }));
      const h = sleeveHarness({ bitNode: 10, sourceFile10: 0, sleeves }, 1e9);
      const obs = observeSleeves(h.ns, NOW);
      if ("unavailable" in obs || "failed" in obs) throw new Error(why);
      const live = c.reserve + c.headroomK * 1000;
      h.fake.mutate.setMoney(live);
      const config = sleevesConfig({
        reserve: c.reserve,
        maxSpendShare: 1,
        maxBuysPerCycle: 12,
        phases: { gym: { location: c.gym as "Powerhouse Gym" } },
      }).sleeves as unknown as ResolvedSleevesConfig;
      const assignments: SleeveAssignment[] = sleeves.map((_, i) => ({
        sleeve: i,
        phase: "gym",
        desired: `CLASS:${c.gym}:dex`,
        write: { call: "setToGymWorkout", gym: c.gym, stat: "dex" },
        reason: "plan",
      }));
      executeSleeves(
        {
          assignments,
          writeOrder: assignments.map((a) => a.sleeve),
          purchases: augs.map((x) => ({
            kind: "aug" as const,
            sleeve: x.sleeve,
            aug: x.name,
            cost: x.cost,
          })),
          budget: { reserve: 0, cap: Number.POSITIVE_INFINITY, plannedSpend: 0 },
          paused: null,
          nextState: EMPTY_SLEEVES_STATE,
          configWarnings: [],
          reason: "plan",
          events: [],
        },
        h.ns,
        config,
        {
          obs,
          now: NOW,
          coordination: null,
          rereadCoordination: () => ({
            coordination: { at: NOW, savingFor: null, repFactions: [], playerFaction: null },
            why: null,
          }),
          log: () => undefined,
        },
      );

      // Independent expectation from the spec's spend-priority rule.
      let left = live - c.reserve;
      let stopped = false;
      let expectGyms = 0;
      for (let i = 0; i < c.gyms; i += 1) {
        if (!stopped && left - res >= 0) {
          left -= res;
          expectGyms += 1;
        } else stopped = true;
      }
      const gymStopped = stopped;
      const expectBought: string[] = [];
      let refusedByGyms = false;
      for (const aug of augs) {
        if (aug.cost === 0) expectBought.push(aug.name);
        else if (!stopped && left - aug.cost >= 0) {
          left -= aug.cost;
          expectBought.push(aug.name);
        } else {
          if (!stopped && left + expectGyms * res - aug.cost >= 0) refusedByGyms = true;
          stopped = true;
        }
      }

      // The game side: who trains, who commits crime, what was bought.
      const tasks = h.fake.inspect().sleeves.sleeves.map((x) => x.task);
      const trained = tasks.filter((t) => t.startsWith("CLASS:")).length;
      expect(trained, why).toBe(expectGyms);
      expect(tasks.filter((t) => t.startsWith("CRIME:")).length, why).toBe(c.gyms - expectGyms);
      const bought = h.calls
        .filter((x) => x.call === "purchaseSleeveAug" && succeeded(x))
        .map((x) => String(x.args[1]));
      expect(bought, why).toEqual(expectBought);
      // The cumulative invariant itself.
      const charged = live - h.money();
      expect(charged, why).toBe(
        augs.filter((x) => bought.includes(x.name)).reduce((sum, x) => sum + x.cost, 0),
      );
      if (charged + trained * res > 0) {
        expect(h.money() - trained * res, why).toBeGreaterThanOrEqual(c.reserve);
      }

      if (expectGyms > 0 && gymStopped) coverage.partialGyms += 1;
      if (expectGyms >= 2 && charged > 0) coverage.multiGymThenBuy += 1;
      if (refusedByGyms) coverage.augRefusedByGyms += 1;
      if (stopped && augs.some((x) => x.cost === 0)) coverage.zeroAfterStop += 1;
    }
    console.info(`sleeves SC2 cumulative coverage: ${JSON.stringify(coverage)}`);
    for (const [path, count] of Object.entries(coverage)) {
      expect(count, `seeds reaching ${path}`).toBeGreaterThanOrEqual(3);
    }
  });
});
