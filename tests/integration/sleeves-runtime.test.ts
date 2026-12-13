/**
 * Sleeves worker runtime (job S3) through the real path — `runSleevesOnce` /
 * `runSleevesWorker` on the fail-loud fake with the fake clock:
 *
 * - SC3 manual override: window length, restart, zero writes inside, status
 *   fields, reclaim at expiry; game-forced idles are never manual; a prestige
 *   opens no window.
 * - SC5 conflicts never reach the game: gang/occupied factions, Bladeburner
 *   outside it.
 * - SC6 error resilience: injected throws in `getTask(1)`,
 *   `setToCommitCrime(2)` and `purchaseSleeveAug`.
 * - Spec § 14.5 executor ordering: vacate before take in one evaluation, and
 *   a failed vacate makes the take a logged skip, never a game throw.
 *
 * Expected tasks are hand-derived from the cited v3.0.1 tables (e.g. Shoplift
 * success at dex = agi = 30 is min(1, 60/975/(1/20)) = 1, `Crimes.ts:6-21`).
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types.ts";
import { runSleevesOnce, type SleevesCycle } from "../../packages/suite/src/sleeves/run.ts";
import type { SleevesState } from "../../packages/suite/src/sleeves/types.ts";
import type { FixtureSleeveWorld } from "../../packages/suite/src/testing/fixtures.ts";
import {
  PURCHASE_CALLS,
  WRITE_CALLS,
  seedCoordination,
  sleeveHarness,
  sleevesConfig,
  type SleeveHarness,
} from "../unit/sleeves-runtime-harness.ts";

const MIN = 60_000;
const WINDOW_SEC = 1800;
/** A sleeve past recovery and sync whose best crime is Shoplift at success 1. */
const READY = {
  shock: 0,
  sync: 100,
  memory: 10,
  skills: { dexterity: 30, agility: 30 },
} as const;
const SECTOR12 = { name: "Sector-12", member: true, offers: ["hacking", "field", "security"] };

interface Run {
  readonly h: SleeveHarness;
  /** Run one evaluation at the current fake time (coordination fresh unless told otherwise). */
  evaluate(coordination?: Omit<Parameters<typeof seedCoordination>[1], "at"> | null): SleevesCycle;
  /** Advance the fake clock (and the sleeve process model when on). */
  advance(ms: number): void;
  writesTo(sleeve: number): string[];
}

function run(
  world: Partial<FixtureSleeveWorld> & Pick<FixtureSleeveWorld, "sleeves">,
  options: { config?: Config; money?: number; processModel?: boolean } = {},
): Run {
  const h = sleeveHarness(
    { bitNode: 10, sourceFile10: 0, ...world } as FixtureSleeveWorld,
    options.money ?? 1e9,
  );
  const config = options.config ?? sleevesConfig();
  let state: SleevesState | undefined;
  let printed = "";
  return {
    h,
    evaluate(coordination) {
      const now = h.fake.clock.now();
      if (coordination !== null) {
        seedCoordination(h.fake, { at: now, ...(coordination ?? {}) });
      }
      const cycle = runSleevesOnce(h.ns, config, now, {
        ...(state === undefined ? {} : { state }),
        printedWarnings: printed,
      });
      state = cycle.state;
      printed = cycle.printedWarnings;
      return cycle;
    },
    advance(ms) {
      void h.fake.clock.advance(ms);
      if (options.processModel === true) h.fake.advanceSleeves(ms / 1000);
    },
    writesTo(sleeve) {
      return h.calls
        .filter((c) => WRITE_CALLS.has(c.call) && c.args[0] === sleeve)
        .map((c) => `${c.call}(${c.args.slice(1).join(",")})`);
    },
  };
}

const prints = (h: SleeveHarness): string[] => h.fake.inspect().printLogs;

describe("SC3: manual override on the fake clock", () => {
  it("opens a 30-minute window, restarts it on a further change (+10 min), no reclaim at +30, reclaim at +40", () => {
    const r = run({
      sleeves: [
        { ...READY, task: "CRIME:Shoplift" },
        { ...READY, task: "CRIME:Shoplift" },
      ],
    });
    const t0 = r.h.fake.clock.now();
    r.evaluate(); // both adopted on Shoplift (desired), no window
    expect(r.h.calls.filter((c) => WRITE_CALLS.has(c.call))).toHaveLength(0);
    for (let minute = 1; minute <= 41; minute += 1) {
      r.advance(MIN);
      if (minute === 1) r.h.fake.mutate.setSleeveTask(1, "CRIME:Mug");
      if (minute === 11) r.h.fake.mutate.setSleeveTask(1, "CRIME:Larceny");
      const s1 = r.evaluate().status.sleeves[1];
      if (minute === 1) {
        expect(s1?.phase).toBe("manual");
        expect(s1?.desired).toBeNull();
        expect(s1?.manualUntil).toBe(t0 + (1 + 30) * MIN);
        expect(s1?.manualRemainingSec).toBe(WINDOW_SEC);
      } else if (minute === 11) {
        expect(s1?.manualUntil).toBe(t0 + (11 + 30) * MIN);
      } else if (minute === 31) {
        // +30 min after the first change: the restarted window still holds.
        expect(s1?.phase).toBe("manual");
        expect(s1?.manualRemainingSec).toBe(10 * 60);
        expect(r.writesTo(1)).toEqual([]);
      } else if (minute === 41) {
        // +40 min: reclaimed with the phase-table task.
        expect(s1?.phase).toBe("crime");
        expect(s1?.manualUntil).toBeNull();
      } else {
        expect(s1?.phase, `minute ${minute}`).toBe("manual");
      }
      if (minute < 41) expect(r.writesTo(1), `minute ${minute}`).toEqual([]);
    }
    expect(r.writesTo(1)).toEqual(["setToCommitCrime(Shoplift)"]);
    // The other sleeve was never touched.
    expect(r.writesTo(0)).toEqual([]);
    const lines = prints(r.h);
    expect(
      lines.some((l) =>
        /^sleeves: sleeve=1 manual until .*live CRIME:Mug ≠ last set CRIME:Shoplift/.test(l),
      ),
    ).toBe(true);
    expect(lines.some((l) => /^sleeves: sleeve=1 manual until .*window restarted/.test(l))).toBe(
      true,
    );
    expect(
      lines.filter((l) => l === "sleeves: sleeve=1 reclaimed (manual window expired)"),
    ).toHaveLength(1);
  });

  it("buys no aug for a sleeve in a manual window", () => {
    const r = run({
      sleeves: [
        { ...READY, task: "CRIME:Mug", purchasableAugs: [{ name: "Wired Reflexes", cost: 1e6 }] },
      ],
    });
    const cycle = r.evaluate(); // first sight on a non-table task → pre-existing-task window
    expect(cycle.status.sleeves[0]?.phase).toBe("manual");
    expect(r.h.calls.filter((c) => c.call === "purchaseSleeveAug")).toHaveLength(0);
    expect(
      prints(r.h).some(
        (l) => l.includes("sleeve=0 manual until") && l.includes("pre-existing task CRIME:Mug"),
      ),
    ).toBe(true);
  });

  it("reclaims at expiry with the table task, and never before", () => {
    const r = run({ sleeves: [{ ...READY, task: "CRIME:Shoplift" }] });
    r.evaluate();
    r.advance(MIN);
    r.h.fake.mutate.setSleeveTask(0, "CRIME:Mug");
    r.evaluate(); // window opens at t = 1 min → until 31 min
    for (let minute = 2; minute < 31; minute += 1) {
      r.advance(MIN);
      expect(r.evaluate().status.sleeves[0]?.phase).toBe("manual");
    }
    expect(r.writesTo(0)).toEqual([]);
    r.advance(MIN);
    const cycle = r.evaluate(); // minute 31: expiry
    expect(r.writesTo(0)).toEqual(["setToCommitCrime(Shoplift)"]);
    expect(cycle.status.sleeves[0]?.phase).toBe("crime");
    expect(cycle.status.sleeves[0]?.manualUntil).toBeNull();
    expect(prints(r.h).some((l) => l.includes("sleeve=0 reclaimed (manual window expired)"))).toBe(
      true,
    );
  });

  it("recovery reaching shock 0 is game-forced: the next evaluation writes SYNCHRO, no window", () => {
    // Recovery: shock −0.0003/cycle (decay 0.0001 + recovery 0.0002, SleeveRecoveryWork.ts:13-16).
    const r = run(
      { sleeves: [{ shock: 0.05, sync: 1, task: "RECOVERY" }] },
      { processModel: true },
    );
    expect(r.evaluate().status.sleeves[0]?.phase).toBe("recovery");
    r.advance(MIN); // 60 s × 5 cycles × 0.0003 = 0.09 > 0.05 → idle
    expect(r.h.fake.inspect().sleeves.sleeves[0]?.task).toBe("IDLE");
    const cycle = r.evaluate();
    expect(r.writesTo(0)).toEqual(["setToSynchronize()"]);
    expect(cycle.status.sleeves[0]?.phase).toBe("synchronize");
  });

  it("synchronize reaching 100 is game-forced: reclaimed into crime, no window", () => {
    const config = sleevesConfig({ phases: { sync: { target: 100 } } });
    const r = run(
      { sleeves: [{ ...READY, sync: 99.99, task: "SYNCHRO" }] },
      { processModel: true, config },
    );
    r.evaluate();
    r.advance(MIN); // +0.001/s × 60 s ≥ 0.01 → 100 → idle (SleeveSynchroWork.ts:18)
    expect(r.h.fake.inspect().sleeves.sleeves[0]?.task).toBe("IDLE");
    const cycle = r.evaluate();
    expect(r.writesTo(0)).toEqual(["setToCommitCrime(Shoplift)"]);
    expect(cycle.status.sleeves[0]?.phase).toBe("crime");
  });

  it("travel idles the sleeve: the gym is written next evaluation, not treated as manual", () => {
    // Fresh stats: Shoplift success 2/975/(1/20) ≈ 0.041 < 0.5 → gym; Powerhouse is in Sector-12.
    const r = run({ sleeves: [{ shock: 0, sync: 100, city: "Aevum" }] });
    r.evaluate();
    expect(r.writesTo(0)).toEqual(["travel(Sector-12)"]);
    r.advance(MIN);
    const cycle = r.evaluate();
    expect(r.writesTo(0)).toEqual(["travel(Sector-12)", "setToGymWorkout(Powerhouse Gym,dex)"]);
    expect(cycle.status.sleeves[0]?.phase).toBe("gym");
  });

  it("any game-side stop to idle (e.g. a contract running out) is reclaimed, never manual", () => {
    const r = run({ sleeves: [{ ...READY, task: "CRIME:Shoplift" }] });
    r.evaluate();
    r.advance(MIN);
    r.h.fake.mutate.setSleeveTask(0, "IDLE");
    const cycle = r.evaluate();
    expect(cycle.status.sleeves[0]?.phase).toBe("crime");
    expect(r.writesTo(0)).toEqual(["setToCommitCrime(Shoplift)"]);
  });

  it("an aug install (prestige) opens no window and writes nothing", () => {
    const r = run({
      sleeves: [
        { ...READY, task: "CRIME:Shoplift" },
        { ...READY, task: "CRIME:Shoplift" },
      ],
    });
    r.evaluate();
    r.advance(MIN);
    r.h.fake.mutate.setResetInfo({ lastAugReset: r.h.fake.clock.now(), prestige: true });
    const cycle = r.evaluate();
    expect(cycle.status.sleeves.map((s) => s.phase)).toEqual(["recovery", "recovery"]);
    expect(r.h.calls.filter((c) => WRITE_CALLS.has(c.call))).toHaveLength(0);
    expect(prints(r.h).some((l) => l.includes("reset detected"))).toBe(true);
  });
});

describe("SC5: conflicts never reach the game", () => {
  it("never works the gang faction or a faction a manual sleeve holds; no Bladeburner call outside it", () => {
    const r = run({
      sleeves: [{ ...READY }, { ...READY }, { ...READY, task: "FACTION:Sector-12:field" }],
      factions: [
        SECTOR12 as never,
        { name: "Slum Snakes", member: true, offers: ["field", "security"] },
      ],
      gangFaction: "Slum Snakes",
      inBladeburner: false,
    });
    const cycle = r.evaluate({
      repFactions: [
        { faction: "Slum Snakes", targetRep: 1e5, currentRep: 1, augmentation: null },
        { faction: "Sector-12", targetRep: 1e5, currentRep: 1, augmentation: null },
      ],
    });
    expect(cycle.status.sleeves[2]?.phase).toBe("manual");
    expect(r.h.calls.filter((c) => c.call === "setToFactionWork")).toHaveLength(0);
    expect(r.h.calls.filter((c) => c.call === "setToBladeburnerAction")).toHaveLength(0);
    expect(r.h.fake.counters.factionWorkThrows).toBe(0);
    const lines = prints(r.h);
    expect(lines).toContain("sleeves: faction skipped: Slum Snakes is the gang faction");
    expect(lines).toContain("sleeves: faction skipped: Sector-12 is occupied by sleeve 2");
  });

  it.each(["gang.inGang", "gang.getGangInformation"])(
    "a throwing %s fails safe: gang faction unknown, no faction phase, no setToFactionWork",
    (method) => {
      const r = run({
        sleeves: [{ ...READY }],
        factions: [{ name: "Slum Snakes", member: true, offers: ["field", "security"] }],
        gangFaction: "Slum Snakes",
        inBladeburner: false,
      });
      r.h.fake.mutate.injectSleeveFault({ method, message: "gang boom" });
      const cycle = r.evaluate({
        repFactions: [
          { faction: "Slum Snakes", targetRep: 1e5, currentRep: 1, augmentation: null },
        ],
      });
      expect(cycle.status.sleeves[0]?.phase).toBe("crime");
      expect(r.h.calls.filter((c) => c.call === "setToFactionWork")).toHaveLength(0);
      expect(r.h.fake.counters.factionWorkThrows).toBe(0);
      expect(prints(r.h)).toContain(
        `WARN sleeves: faction phase skipped: gang faction unknown (${method} failed: gang boom)`,
      );
      // Next evaluation with a healthy gang read still excludes the gang faction by name.
      r.advance(MIN);
      r.evaluate({
        repFactions: [
          { faction: "Slum Snakes", targetRep: 1e5, currentRep: 1, augmentation: null },
        ],
      });
      expect(r.h.calls.filter((c) => c.call === "setToFactionWork")).toHaveLength(0);
    },
  );
});

describe("Spec § 7.2/§ 7.6: setToFactionWork returning false", () => {
  it("appends the work type to rejectedWork[faction], persists it, and the next evaluation tries the next type", () => {
    // Combat and charisma 100, hacking 1, int 0 (simplified scores, spec § 7.4.3):
    // field = 0.9×501/5.5 ≈ 82.0 > security = 0.9×401/4.5 ≈ 80.2 > hacking = 1.
    // an unlisted faction (all three assumed by the planner) offering only hacking on the fake, so the game returns false for field, then security.
    const strong = {
      ...READY,
      skills: { strength: 100, defense: 100, dexterity: 100, agility: 100, charisma: 100 },
    };
    const r = run({
      sleeves: [strong],
      factions: [{ name: "Shadowbrokers", member: true, offers: ["hacking"] }],
    });
    const cyberSec = {
      repFactions: [
        { faction: "Shadowbrokers", targetRep: 1e5, currentRep: 1, augmentation: null },
      ],
    };
    const first = r.evaluate(cyberSec);
    expect(r.writesTo(0)).toEqual(["setToFactionWork(Shadowbrokers,field)"]);
    expect(first.state.sleeves[0]?.rejectedWork).toEqual({ Shadowbrokers: ["field"] });
    expect(first.state.sleeves[0]?.lastSet).not.toBe("FACTION:Shadowbrokers:field");
    const persisted = JSON.parse(r.h.fake.fs.read("/data/sleeves.json")) as {
      state: SleevesState;
    };
    expect(persisted.state.sleeves[0]?.rejectedWork).toEqual({ Shadowbrokers: ["field"] });
    expect(prints(r.h)).toContain("WARN sleeves: setToFactionWork sleeve=0 failed: returned false");
    r.advance(MIN);
    const second = r.evaluate(cyberSec);
    expect(second.state.sleeves[0]?.rejectedWork).toEqual({ Shadowbrokers: ["field", "security"] });
    r.advance(MIN);
    r.evaluate(cyberSec);
    expect(r.writesTo(0)).toEqual([
      "setToFactionWork(Shadowbrokers,field)",
      "setToFactionWork(Shadowbrokers,security)",
      "setToFactionWork(Shadowbrokers,hacking)",
    ]);
    expect(r.h.fake.inspect().sleeves.sleeves[0]?.task).toBe("FACTION:Shadowbrokers:hacking");
  });
});

describe("Spec § 14.5: vacate before take", () => {
  function vacateWorld(): Run {
    // Sleeve 1 works CyberSec and is shocked (→ RECOVERY); sleeve 0 (lower index) is ready and takes it,
    // so index order alone would put the take first.
    return run(
      {
        sleeves: [
          { ...READY, skills: { hacking: 50 } },
          { ...READY, shock: 50, task: "FACTION:CyberSec:hacking" },
        ],
        factions: [{ name: "CyberSec", member: true, offers: ["hacking"] }],
      },
      { config: sleevesConfig({ manualWindowSec: 0 }) },
    );
  }
  const cyberSec = {
    repFactions: [{ faction: "CyberSec", targetRep: 1e4, currentRep: 1, augmentation: null }],
  };

  it("the leaving sleeve's write reaches the game before the taker's setToFactionWork", () => {
    const r = vacateWorld();
    r.evaluate(cyberSec);
    const writes = r.h.calls.filter((c) => WRITE_CALLS.has(c.call));
    expect(writes.map((c) => [c.args[0], c.call])).toEqual([
      [1, "setToShockRecovery"],
      [0, "setToFactionWork"],
    ]);
    expect(writes[1]?.result).toBe(true);
    expect(r.h.fake.counters.factionWorkThrows).toBe(0);
    expect(r.h.fake.inspect().sleeves.sleeves.map((s) => s.task)).toEqual([
      "FACTION:CyberSec:hacking",
      "RECOVERY",
    ]);
  });

  it("when the vacate write fails, the take is skipped with a logged conflict, never thrown", () => {
    const r = vacateWorld();
    r.h.fake.mutate.injectSleeveFault({ method: "setToShockRecovery", sleeve: 1 });
    const cycle = r.evaluate(cyberSec);
    expect(r.h.calls.filter((c) => c.call === "setToFactionWork")).toHaveLength(0);
    expect(r.h.fake.counters.factionWorkThrows).toBe(0);
    const lines = prints(r.h);
    expect(
      lines.some((l) => l.startsWith("WARN sleeves: setToShockRecovery sleeve=1 failed:")),
    ).toBe(true);
    expect(
      lines.some((l) =>
        l.includes("sleeve=0 setToFactionWork skipped: faction conflict: sleeve 1 works CyberSec"),
      ),
    ).toBe(true);
    expect(cycle.status.lastError).toBeNull();
  });
});

describe("SC6: error resilience", () => {
  it("completes the evaluation around throwing getTask(1), setToCommitCrime(2) and purchaseSleeveAug, then retries", () => {
    const aug = { name: "Wired Reflexes", cost: 1e6 };
    const r = run({
      sleeves: [{ ...READY, purchasableAugs: [aug] }, { ...READY }, { ...READY }, { ...READY }],
    });
    r.h.fake.mutate.injectSleeveFault({ method: "getTask", sleeve: 1 });
    r.h.fake.mutate.injectSleeveFault({ method: "setToCommitCrime", sleeve: 2 });
    r.h.fake.mutate.injectSleeveFault({ method: "purchaseSleeveAug" });
    const first = r.evaluate();
    expect(first.status.lastError).toBeNull();
    expect(first.status.sleeves[1]?.phase).toBe("skipped");
    expect(r.writesTo(0)).toEqual(["setToCommitCrime(Shoplift)"]);
    expect(r.writesTo(3)).toEqual(["setToCommitCrime(Shoplift)"]);
    expect(r.writesTo(1)).toEqual([]);
    expect(r.writesTo(2)).toEqual(["setToCommitCrime(Shoplift)"]); // attempted, threw
    expect(r.h.fake.inspect().sleeves.sleeves[0]?.augmentations).toEqual([]);
    const lines = prints(r.h);
    expect(lines.some((l) => l.startsWith("WARN sleeves: setToCommitCrime sleeve=2 failed:"))).toBe(
      true,
    );
    expect(
      lines.some((l) => /^WARN sleeves: buy aug "Wired Reflexes" sleeve=0 failed/.test(l)),
    ).toBe(true);
    // Next evaluation retries everything that failed.
    r.advance(MIN);
    const second = r.evaluate();
    expect(second.status.lastError).toBeNull();
    expect(r.writesTo(1)).toEqual(["setToCommitCrime(Shoplift)"]);
    expect(r.writesTo(2)).toEqual(["setToCommitCrime(Shoplift)", "setToCommitCrime(Shoplift)"]);
    expect(r.h.fake.inspect().sleeves.sleeves[0]?.augmentations).toEqual(["Wired Reflexes"]);
    expect(r.h.calls.filter((c) => PURCHASE_CALLS.has(c.call)).map((c) => c.result)).toEqual([
      "throw: injected fault: purchaseSleeveAug(0, Wired Reflexes)",
      true,
    ]);
  });

  it.each(["getResetInfo", "getPlayer"])(
    "a transient %s throw skips the evaluation (running, lastError set, zero sleeve calls) and the next evaluation recovers",
    (method) => {
      const r = run({ sleeves: [{ ...READY }] });
      const brokenNs = new Proxy(r.h.ns, {
        get(target, prop, receiver) {
          if (prop === method) {
            return () => {
              throw new Error("boom");
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      seedCoordination(r.h.fake, { at: r.h.fake.clock.now() });
      const cycle = runSleevesOnce(brokenNs, sleevesConfig(), r.h.fake.clock.now());
      expect(cycle.status.state).toBe("running");
      expect(cycle.status.reason).toBe(`evaluation skipped: ${method} failed: boom`);
      expect(cycle.status.lastError).toBe(`${method} failed: boom`);
      expect(r.h.calls).toHaveLength(0);
      expect(prints(r.h)).toContain(`WARN sleeves: evaluation skipped: ${method} failed: boom`);
      // Next evaluation on a healthy port does the work.
      const next = r.evaluate();
      expect(next.status.lastError).toBeNull();
      expect(r.writesTo(0)).toEqual(["setToCommitCrime(Shoplift)"]);
    },
  );

  it("an unexpected exception is logged at error, stored as lastError, never thrown, and the next evaluation recovers", () => {
    const r = run({ sleeves: [{ ...READY }] });
    // A malformed game object (no skills) breaks the decision itself.
    let broken = true;
    const sleeve = new Proxy(r.h.ns.sleeve, {
      get(target, prop, receiver) {
        if (prop === "getSleeve" && broken) {
          return () => ({ shock: 0, sync: 100, memory: 1, city: "Sector-12" });
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const ns = new Proxy(r.h.ns, {
      get(target, prop, receiver) {
        return prop === "sleeve" ? sleeve : Reflect.get(target, prop, receiver);
      },
    });
    const first = runSleevesOnce(ns, sleevesConfig(), r.h.fake.clock.now());
    expect(first.status.state).toBe("running");
    expect(first.status.lastError).toMatch(/\S/);
    expect(prints(r.h).some((l) => l.startsWith("ERROR sleeves: evaluation failed: "))).toBe(true);
    const file = JSON.parse(r.h.fake.fs.read("/data/sleeves.json")) as {
      status: { lastError: string | null };
    };
    expect(file.status.lastError).toBe(first.status.lastError);
    broken = false;
    r.advance(MIN);
    const second = runSleevesOnce(ns, sleevesConfig(), r.h.fake.clock.now(), {
      state: first.state,
    });
    expect(second.status.lastError).toBeNull();
    expect(r.writesTo(0)).toEqual(["setToCommitCrime(Shoplift)"]);
  });
});

describe("Spec § 7.9/§ 7.10: the persisted status matches what was executed", () => {
  it("a gym the executor degrades to crime (savingFor appears at the re-read) is reported as crime, paused", () => {
    // A fresh sleeve (stats 1): Shoplift success 0.041 < 0.5, so the plan is
    // the Powerhouse gym. main.ts then starts saving before the executor's
    // coordination re-read, which must turn the gym into the best crime.
    const h = sleeveHarness(
      { bitNode: 10, sourceFile10: 0, sleeves: [{ shock: 0, sync: 100 }] },
      1e9,
    );
    const now = h.fake.clock.now();
    seedCoordination(h.fake, { at: now });
    let statusReads = 0;
    const ns = new Proxy(h.ns, {
      get(target, prop, receiver) {
        if (prop === "read") {
          return (path: string): string => {
            if (path === "/data/status.json" && ++statusReads === 2) {
              seedCoordination(h.fake, { at: now, savingFor: { name: "NeuroFlux", price: 5e9 } });
            }
            return target.read(path);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const cycle = runSleevesOnce(ns, sleevesConfig(), now);
    expect(statusReads).toBe(2);
    expect(cycle.decision?.assignments[0]?.phase).toBe("gym"); // the plan
    // The game saw a crime, not a gym.
    expect(h.calls.filter((c) => WRITE_CALLS.has(c.call)).map((c) => [c.call, ...c.args])).toEqual([
      ["setToCommitCrime", 0, "Shoplift"],
    ]);
    const file = JSON.parse(h.fake.fs.read("/data/sleeves.json")) as {
      status: {
        paused: boolean;
        pauseReason: string | null;
        reason: string;
        sleeves: { phase: string; task: string; desired: string | null; reason: string }[];
      };
    };
    expect(file.status.sleeves[0]).toMatchObject({
      phase: "crime",
      task: "CRIME:Shoplift",
      desired: "CRIME:Shoplift",
      reason: 'crime "Shoplift" (gym skipped: paused: saving for NeuroFlux at 5e9)',
    });
    expect(file.status.paused).toBe(true);
    expect(file.status.pauseReason).toBe("paused: saving for NeuroFlux at 5e9");
    expect(prints(h).at(-1)).toMatch(/^sleeves: decision sleeves=1 writes=1 buys=0 paused=yes /);
  });
});

describe("Spec § 7.10: paused, pauseReason and coordination come from one coordination snapshot", () => {
  /**
   * A fresh sleeve (stats 1) plans the Powerhouse gym, so the executor makes
   * its one coordination re-read before admitting the reservation. `change`
   * rewrites `/data/status.json` between the evaluation-start read (1st) and
   * that re-read (2nd); the persisted status must describe the re-read when
   * the re-read is what pauses, and the start read otherwise.
   */
  function rereadRun(change: (h: SleeveHarness, now: number) => void): {
    readonly h: SleeveHarness;
    readonly reads: number;
    readonly status: {
      paused: boolean;
      pauseReason: string | null;
      coordination: {
        fresh: boolean;
        ageSec: number | null;
        savingFor: string | null;
        repFactions: string[];
        playerFaction: string | null;
      };
    };
  } {
    const h = sleeveHarness(
      { bitNode: 10, sourceFile10: 0, sleeves: [{ shock: 0, sync: 100 }] },
      1e9,
    );
    const now = h.fake.clock.now();
    seedCoordination(h.fake, { at: now });
    let reads = 0;
    const ns = new Proxy(h.ns, {
      get(target, prop, receiver) {
        if (prop === "read") {
          return (path: string): string => {
            if (path === "/data/status.json" && ++reads === 2) change(h, now);
            return target.read(path);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    runSleevesOnce(ns, sleevesConfig(), now);
    const file = JSON.parse(h.fake.fs.read("/data/sleeves.json")) as {
      status: ReturnType<typeof rereadRun>["status"];
    };
    return { h, reads, status: file.status };
  }

  it("savingFor set between the start read and the re-read: coordination.savingFor names the paused-for aug", () => {
    const r = rereadRun((h, now) =>
      seedCoordination(h.fake, { at: now, savingFor: { name: "NeuroFlux", price: 5e9 } }),
    );
    expect(r.reads).toBe(2);
    expect(r.status.paused).toBe(true);
    expect(r.status.pauseReason).toBe("paused: saving for NeuroFlux at 5e9");
    // Before the fix this was savingFor: null with fresh: true (the start read).
    expect(r.status.coordination).toEqual({
      fresh: true,
      ageSec: 0,
      savingFor: "NeuroFlux",
      repFactions: [],
      playerFaction: null,
    });
  });

  it("coordination goes stale before the re-read: paused 'coordination unavailable' and coordination.fresh false", () => {
    const r = rereadRun((h, now) => seedCoordination(h.fake, { at: now - 600_000 }));
    expect(r.reads).toBe(2);
    expect(r.status.paused).toBe(true);
    expect(r.status.pauseReason).toMatch(/^paused: coordination unavailable \(/);
    expect(r.status.coordination).toEqual({
      fresh: false,
      ageSec: null,
      savingFor: null,
      repFactions: [],
      playerFaction: null,
    });
  });

  it("re-read not paused but changed: not paused, and coordination stays the read the decision used", () => {
    // The re-read names a new rep target (NiteSec) the decision never saw:
    // the sleeve was assigned against the start read (repFactions [], so no
    // faction phase). Status must describe that read, not the re-read.
    const r = rereadRun((h, now) =>
      seedCoordination(h.fake, {
        at: now,
        repFactions: [{ faction: "NiteSec", targetRep: 1e4, currentRep: 0, augmentation: null }],
        playerFaction: "NiteSec",
      }),
    );
    expect(r.reads).toBe(2);
    expect(r.h.calls.filter((c) => c.call === "setToGymWorkout").map((c) => c.args)).toEqual([
      [0, "Powerhouse Gym", "dex"],
    ]);
    expect(r.h.calls.filter((c) => c.call === "setToFactionWork")).toEqual([]);
    expect(r.status.paused).toBe(false);
    expect(r.status.pauseReason).toBeNull();
    expect(r.status.coordination).toEqual({
      fresh: true,
      ageSec: 0,
      savingFor: null,
      repFactions: [],
      playerFaction: null,
    });
  });

  it("no re-read (nothing to spend): coordination is the evaluation-start read, matching its pause", () => {
    const h = sleeveHarness({ bitNode: 10, sourceFile10: 0, sleeves: [{ ...READY }] }, 1e9);
    const now = h.fake.clock.now();
    seedCoordination(h.fake, { at: now - 30_000, savingFor: { name: "QLink", price: 2e10 } });
    runSleevesOnce(h.ns, sleevesConfig(), now);
    const file = JSON.parse(h.fake.fs.read("/data/sleeves.json")) as {
      status: ReturnType<typeof rereadRun>["status"];
    };
    expect(file.status.paused).toBe(true);
    expect(file.status.pauseReason).toBe("paused: saving for QLink at 2e10");
    expect(file.status.coordination).toEqual({
      fresh: true,
      ageSec: 30,
      savingFor: "QLink",
      repFactions: [],
      playerFaction: null,
    });
  });
});
