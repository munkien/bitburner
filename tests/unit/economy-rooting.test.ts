import { describe, expect, it } from "vitest";
import {
  PORT_PROGRAMS,
  planPortAcquisition,
  planRooting,
  portBudget,
  rootWithPlan,
} from "../../packages/suite/src/economy/rooting";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { makeConfig, makeServer } from "./orchestrator-fixtures";

const BRUTE = "BruteSSH.exe";
const FTP = "FTPCrack.exe";

describe("economy rooting", () => {
  it("acquires port programs cheapest-first and never exceeds the budget", () => {
    const plan = planPortAcquisition([], 2_000_000);
    expect(plan.acquisitions.map((program) => program.program)).toEqual([BRUTE, FTP]);
    expect(plan.spent).toBe(2_000_000);
    expect(plan.openPrograms).toEqual([BRUTE, FTP]);

    const pinched = planPortAcquisition([], 1_000_000);
    expect(pinched.acquisitions.map((program) => program.program)).toEqual([BRUTE]);
    expect(pinched.spent).toBe(500_000);
  });

  it("includes owned programs for free and still orders them cheapest-first", () => {
    const plan = planPortAcquisition([FTP], 0);
    expect(plan.acquisitions).toEqual([]);
    expect(plan.openPrograms).toEqual([FTP]);
    expect(plan.spent).toBe(0);
  });

  it("never spends past a fuzzed range of budgets", () => {
    for (let budget = 0; budget <= 400_000_000; budget += 137_000) {
      const plan = planPortAcquisition([], budget);
      const total = plan.acquisitions.reduce((sum, program) => sum + program.price, 0);
      expect(total, `budget ${budget}`).toBeLessThanOrEqual(budget);
      expect(total).toBe(plan.spent);
    }
  });

  it("roots a one-port target with an owned opener", () => {
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 10,
      numOpenPortsRequired: 1,
    });
    const plan = planRooting({ target, hackingLevel: 10, owned: [BRUTE], budget: 0 });
    expect(plan.canNuke).toBe(true);
    expect(plan.reason).toMatch(/root CSEC/);
  });

  it("parks when the budget cannot buy enough ports", () => {
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 10,
      numOpenPortsRequired: 2,
    });
    const poor = planRooting({ target, hackingLevel: 10, owned: [], budget: 1_000_000 });
    expect(poor.canNuke).toBe(false);
    expect(poor.portsAvailable).toBe(1);
    expect(poor.reason).toMatch(/within budget/);

    const funded = planRooting({ target, hackingLevel: 10, owned: [], budget: 2_000_000 });
    expect(funded.canNuke).toBe(true);
    expect(funded.portsAvailable).toBe(2);
  });

  it("parks when the hacking level is below the target's requirement", () => {
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 54,
      numOpenPortsRequired: 1,
    });
    const plan = planRooting({ target, hackingLevel: 53, owned: [BRUTE], budget: 0 });
    expect(plan.canNuke).toBe(false);
    expect(plan.reason).toMatch(/hacking 53 < 54/);
  });

  it("opens programs in cheapest order and nukes", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.giveProgram(BRUTE);
    fake.mutate.giveProgram(FTP);
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 2,
    });
    const plan = planRooting({ target, hackingLevel: 1, owned: [BRUTE, FTP], budget: 0 });

    const result = rootWithPlan(fake.ns, plan);

    expect(result.nuked).toBe(true);
    expect(result.opened).toEqual([BRUTE, FTP]);
    const actions = fake.calls
      .map((call) => call.method)
      .filter((method) => method === "brutessh" || method === "ftpcrack" || method === "nuke");
    expect(actions).toEqual(["brutessh", "ftpcrack", "nuke"]);
    expect(
      fake.inspect().servers.find((server) => server.hostname === "CSEC")?.hasAdminRights,
    ).toBe(true);
  });

  it("derives the port budget from the configured reserve", () => {
    const config = makeConfig({
      spending: { reserve: 1_000_000 },
      augmentations: { keepReserve: 0 },
    });
    expect(portBudget(config, 3_500_000)).toBe(2_500_000);
    expect(portBudget(config, 500_000)).toBe(0);
  });

  it("lists the five documented programs cheapest-first", () => {
    const prices = PORT_PROGRAMS.map((program) => program.price);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    expect(PORT_PROGRAMS.map((program) => program.program)).toEqual([
      "BruteSSH.exe",
      "FTPCrack.exe",
      "relaySMTP.exe",
      "HTTPWorm.exe",
      "SQLInject.exe",
    ]);
  });
});
