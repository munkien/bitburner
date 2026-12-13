/**
 * The viaMain driver's fail-loud checks (Iron Law 10): what main wrote and
 * how its run ended are verified, never assumed.
 */
import { describe, expect, it } from "vitest";
import {
  coordinationMismatch,
  mainRunFailure,
  type ExpectedCoordination,
} from "../../packages/suite/src/simulation/runSleevesScenario";

const NOW = 120_000;
const expected: ExpectedCoordination = {
  savingFor: null,
  repFactions: [{ faction: "NiteSec", targetRep: 50_000, currentRep: 1_000, augmentation: "X" }],
  playerFaction: "NiteSec",
};
const written = {
  at: NOW,
  savingFor: null,
  // Key order differs from `expected`; only values count.
  repFactions: [{ augmentation: "X", currentRep: 1_000, targetRep: 50_000, faction: "NiteSec" }],
  playerFaction: "NiteSec",
};

describe("coordinationMismatch", () => {
  it("accepts this tick's coordination with the requested values", () => {
    expect(
      coordinationMismatch({ updatedAt: NOW, coordination: written }, expected, NOW),
    ).toBeNull();
  });

  it("rejects a missing, stale or different coordination", () => {
    expect(coordinationMismatch({ updatedAt: NOW }, expected, NOW)).toBe(
      "main wrote no coordination",
    );
    expect(
      coordinationMismatch(
        { updatedAt: NOW, coordination: { ...written, at: 60_000 } },
        expected,
        NOW,
      ),
    ).toBe(`coordination is stale: at=60000, status.updatedAt=${NOW}, now=${NOW}`);
    expect(
      coordinationMismatch(
        { updatedAt: 60_000, coordination: { ...written, at: 60_000 } },
        expected,
        NOW,
      ),
    ).toMatch(/^coordination is stale/);
    expect(
      coordinationMismatch(
        { updatedAt: NOW, coordination: { ...written, savingFor: { name: "Y", price: 5 } } },
        expected,
        NOW,
      ),
    ).toBe('coordination.savingFor is {"name":"Y","price":5}, requested null');
    expect(
      coordinationMismatch(
        {
          updatedAt: NOW,
          coordination: {
            ...written,
            repFactions: [{ ...written.repFactions[0]!, currentRep: 2 }],
          },
        },
        expected,
        NOW,
      ),
    ).toBe(
      "coordination.repFactions[0] (NiteSec) currentRep 2 is outside [requested 1000, target 50000)",
    );
    // Reputation the game accrued since the driver set it is fine; a met goal is not.
    const withRep = (currentRep: number) => ({
      updatedAt: NOW,
      coordination: { ...written, repFactions: [{ ...written.repFactions[0]!, currentRep }] },
    });
    expect(coordinationMismatch(withRep(1_000.5), expected, NOW)).toBeNull();
    expect(coordinationMismatch(withRep(50_000), expected, NOW)).toMatch(
      /currentRep 50000 is outside/,
    );
    expect(
      coordinationMismatch(
        {
          updatedAt: NOW,
          coordination: { ...written, repFactions: [{ ...written.repFactions[0]!, targetRep: 9 }] },
        },
        expected,
        NOW,
      ),
    ).toMatch(/^coordination\.repFactions is .*"targetRep":9.*requested .*"targetRep":50000/);
    expect(
      coordinationMismatch(
        { updatedAt: NOW, coordination: { ...written, playerFaction: null } },
        expected,
        NOW,
      ),
    ).toBe('coordination.playerFaction is null, requested "NiteSec"');
  });

  it("with sleeves disabled, any written coordination is a mismatch", () => {
    expect(coordinationMismatch({ updatedAt: NOW }, null, NOW)).toBeNull();
    expect(coordinationMismatch({ updatedAt: NOW, coordination: written }, null, NOW)).toMatch(
      /^coordination written while sleeves are disabled/,
    );
  });
});

describe("mainRunFailure", () => {
  const requested = { ticks: 5, evaluations: 4 };
  const ok = { ticks: 5, stoppedBecause: "maxTicks" as const, events: [] };

  it("accepts a full run with every worker evaluation", () => {
    expect(mainRunFailure(ok, requested, 4)).toBeNull();
  });

  it("rejects a crash even when the watchdog restarted and the run finished", () => {
    expect(
      mainRunFailure(
        { ...ok, events: [{ type: "exception", message: "boom", at: 1 }] },
        requested,
        4,
      ),
    ).toBe("main crashed: boom");
  });

  it("rejects a watchdog stop, an early stop and a short run", () => {
    expect(
      mainRunFailure({ ...ok, ticks: 2, stoppedBecause: "watchdogBudget" }, requested, 2),
    ).toBe("main stopped early (watchdogBudget) after 2 of 5 ticks");
    expect(mainRunFailure({ ...ok, ticks: 3, stoppedBecause: "stopWhen" }, requested, 3)).toBe(
      "main stopped early (stopWhen) after 3 of 5 ticks",
    );
    expect(mainRunFailure({ ...ok, ticks: 4 }, requested, 4)).toBe("main ran 4 of 5 ticks");
    expect(mainRunFailure(ok, requested, 3)).toBe("the worker ran 3 of 4 evaluations");
  });

  it("attributes a worker evaluation failure to the worker, not a main crash", () => {
    // The loop records the worker's throw as an exception event and the
    // watchdog may stop the run: the reason still names the worker.
    const crashed = {
      ticks: 2,
      stoppedBecause: "watchdogBudget" as const,
      events: [{ type: "exception" as const, message: "boom", at: 1 }],
    };
    expect(mainRunFailure(crashed, requested, 1, { evaluation: 1, message: "boom" })).toBe(
      "worker evaluation 1 failed (main did not crash): boom",
    );
  });
});
