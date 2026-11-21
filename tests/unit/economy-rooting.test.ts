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
    // Planned buys are an acquisition list, not open programs.
    expect(plan.openPrograms).toEqual([]);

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
    expect(poor.acquirable).toBe(false);
    expect(poor.portsAvailable).toBe(0);
    expect(poor.reason).toMatch(/within budget/);

    // Affordable acquisitions are an acquisition plan, not open ports: the
    // target is not nukeable until the programs are actually bought.
    const funded = planRooting({ target, hackingLevel: 10, owned: [], budget: 2_000_000 });
    expect(funded.canNuke).toBe(false);
    expect(funded.acquirable).toBe(true);
    expect(funded.rootable).toBe(true);
    expect(funded.portsAvailable).toBe(0);
    expect(funded.portPlan.acquisitions.map((program) => program.program)).toEqual([BRUTE, FTP]);
    expect(funded.reason).toMatch(/after buying 2 program/);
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

  it("counts ports already open on the target toward the requirement", () => {
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 10,
      numOpenPortsRequired: 1,
      openPortCount: 1,
    });
    const plan = planRooting({ target, hackingLevel: 10, owned: [], budget: 0 });
    expect(plan.portsAvailable).toBe(1);
    expect(plan.canNuke).toBe(true);
  });

  it("does not count unaffordable, unowned programs as openers", () => {
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 10,
      numOpenPortsRequired: 2,
    });
    const plan = planRooting({ target, hackingLevel: 10, owned: [], budget: 1_000_000 });
    expect(plan.portPlan.openPrograms).toEqual([]);
    expect(plan.portPlan.acquisitions.map((program) => program.program)).toEqual([BRUTE]);
    expect(plan.portsAvailable).toBe(0);
    expect(plan.canNuke).toBe(false);
    expect(plan.acquirable).toBe(false);
    expect(plan.reason).toMatch(/within budget/);
  });

  it("calls no opener and no nuke when the budget cannot buy enough ports", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 2,
    });
    const plan = planRooting({ target, hackingLevel: 1, owned: [], budget: 500_000 });
    expect(plan.canNuke).toBe(false);

    const result = rootWithPlan(fake.ns, plan);

    expect(result.nuked).toBe(false);
    expect(result.opened).toEqual([]);
    const methods = fake.calls.map((call) => call.method);
    expect(methods).not.toContain("brutessh");
    expect(methods).not.toContain("nuke");
  });

  it("calls no opener and no nuke when the hacking level is too low", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.giveProgram(BRUTE);
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 54,
      numOpenPortsRequired: 1,
    });
    const plan = planRooting({ target, hackingLevel: 5, owned: [BRUTE], budget: 0 });
    expect(plan.canNuke).toBe(false);

    const result = rootWithPlan(fake.ns, plan);

    expect(result.nuked).toBe(false);
    const methods = fake.calls.map((call) => call.method);
    expect(methods).not.toContain("brutessh");
    expect(methods).not.toContain("nuke");
  });

  it("buys a missing program through the darkweb inside the budget, then opens and nukes", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(1_000_000);
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
      openPortCount: 0,
    });
    const budget = 1_000_000;
    const plan = planRooting({ target, hackingLevel: 1, owned: [], budget });
    expect(plan.canNuke).toBe(false);
    expect(plan.rootable).toBe(true);

    const result = rootWithPlan(fake.ns, plan);

    expect(result.nuked).toBe(true);
    expect(result.purchased).toEqual([BRUTE]);
    // TOR access (200k) plus BruteSSH (500k), both inside the 1M budget.
    expect(result.spent).toBe(700_000);
    expect(result.spent).toBeLessThanOrEqual(budget);
    expect(fake.inspect().money).toBe(300_000);
    expect(fake.ns.fileExists(BRUTE)).toBe(true);
    const methods = fake.calls
      .map((call) => call.method)
      .filter(
        (method) =>
          method !== "getServer" &&
          method !== "getPlayer" &&
          method !== "fileExists" &&
          method !== "print",
      );
    expect(methods).toEqual([
      "singularity.purchaseTor",
      "singularity.purchaseProgram",
      "brutessh",
      "nuke",
    ]);
    expect(
      fake.inspect().servers.find((server) => server.hostname === "CSEC")?.hasAdminRights,
    ).toBe(true);
  });

  it("does not double-count an owned opener whose port is already open", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(5_000_000);
    fake.mutate.giveProgram(BRUTE);
    // BruteSSH's port is already open on the target: owning it must count once.
    fake.ns.brutessh("CSEC");
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 2,
      openPortCount: 1,
    });
    const budget = 2_000_000;
    const plan = planRooting({ target, hackingLevel: 1, owned: [BRUTE], budget });
    // Owned opener (1) + already-open port (1) covers the two-port gate.
    expect(plan.canNuke).toBe(true);
    expect(plan.portsAvailable).toBe(2);

    const result = rootWithPlan(fake.ns, plan);

    expect(result.purchased).toEqual([FTP]);
    expect(result.nuked).toBe(true);
    // TOR (200k) + FTPCrack (1.5M) fits the 2M budget; BruteSSH was not re-bought.
    expect(result.spent).toBe(1_700_000);
    expect(
      fake.inspect().servers.find((server) => server.hostname === "CSEC")?.hasAdminRights,
    ).toBe(true);
  });

  it("parks on an execution-time budget shortfall after the TOR fee", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(5_000_000);
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
      openPortCount: 0,
    });
    const budget = 500_000;
    const plan = planRooting({ target, hackingLevel: 1, owned: [], budget });
    // The plan is acquisition-feasible (BruteSSH fits 500k), but not yet
    // nukeable: `canNuke` never counts unowned programs.
    expect(plan.canNuke).toBe(false);
    expect(plan.rootable).toBe(true);

    const result = rootWithPlan(fake.ns, plan);

    expect(result.nuked).toBe(false);
    expect(result.opened).toEqual([]);
    expect(result.purchased).toEqual([]);
    // TOR takes 200k, leaving 300k for a 500k program: park instead of overspend.
    expect(result.spent).toBe(200_000);
    expect(result.spent).toBeLessThanOrEqual(budget);
    expect(result.warning).toMatch(/within remaining budget 300000/);
    const methods = fake.calls.map((call) => call.method);
    expect(methods).not.toContain("brutessh");
    expect(methods).not.toContain("nuke");
    expect(fake.ns.fileExists(BRUTE)).toBe(false);
    expect(fake.inspect().money).toBe(4_800_000);
  });

  it("parks before purchaseTor when the TOR fee exceeds the reserve-derived budget", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const balance = 1_000_000;
    const reserve = 900_000;
    fake.mutate.setMoney(balance);
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
      openPortCount: 0,
    });
    // The target is acquisition-feasible at 500k, but the execution budget
    // (balance 1M - reserve 900k) is only 100k: the TOR guard must park first.
    const feasible = planRooting({
      target,
      hackingLevel: 1,
      owned: [],
      budget: 500_000,
      reserve,
    });
    expect(feasible.rootable).toBe(true);
    const plan = { ...feasible, portPlan: { ...feasible.portPlan, budget: balance - reserve } };
    expect(plan.portPlan.budget).toBe(100_000);

    const result = rootWithPlan(fake.ns, plan);

    // The TOR fee is checked before any game write: nothing is purchased,
    // opened or nuked, and the reserve survives untouched.
    expect(result.spent).toBe(0);
    expect(result.nuked).toBe(false);
    expect(result.opened).toEqual([]);
    expect(result.purchased).toEqual([]);
    expect(result.warning).toMatch(/TOR access fee 200000 exceeds budget 100000/);
    const methods = fake.calls.map((call) => call.method);
    expect(methods).not.toContain("singularity.purchaseTor");
    expect(methods).not.toContain("singularity.purchaseProgram");
    expect(methods).not.toContain("brutessh");
    expect(methods).not.toContain("nuke");
    expect(fake.inspect().money).toBe(balance);
    expect(fake.inspect().money).toBeGreaterThanOrEqual(reserve);
  });

  it("purchases TOR when the budget covers the access fee exactly", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const balance = 1_000_000;
    const reserve = 800_000;
    fake.mutate.setMoney(balance);
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
      openPortCount: 0,
    });
    // The target is acquisition-feasible at 500k; tighten the execution budget
    // to the exact TOR fee to prove the guard is `>= fee`, not `> fee`.
    const feasible = planRooting({
      target,
      hackingLevel: 1,
      owned: [],
      budget: 500_000,
      reserve,
    });
    expect(feasible.rootable).toBe(true);
    const plan = { ...feasible, portPlan: { ...feasible.portPlan, budget: 200_000 } };

    const result = rootWithPlan(fake.ns, plan);

    const methods = fake.calls.map((call) => call.method);
    expect(methods).toContain("singularity.purchaseTor");
    // TOR is bought; the 500k opener no longer fits, so the target parks.
    expect(result.spent).toBe(200_000);
    expect(result.nuked).toBe(false);
    expect(fake.inspect().money).toBe(800_000);
    expect(fake.inspect().money).toBeGreaterThanOrEqual(reserve);
  });

  it("keeps rooting a 2-port owned-and-open target when the budget covers TOR", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(5_000_000);
    fake.mutate.giveProgram(BRUTE);
    fake.ns.brutessh("CSEC");
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 2,
      openPortCount: 1,
    });
    const plan = planRooting({
      target,
      hackingLevel: 1,
      owned: [BRUTE],
      budget: 2_000_000,
      reserve: 0,
    });

    const result = rootWithPlan(fake.ns, plan);

    expect(result.purchased).toEqual([FTP]);
    expect(result.nuked).toBe(true);
    expect(result.spent).toBe(1_700_000);
    expect(result.spent).toBeLessThanOrEqual(plan.portPlan.budget);
  });

  it("parks without opening or nuking when the darkweb purchase fails", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    fake.mutate.setMoney(100);
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
    });
    // The plan thinks the budget is ample; the game refuses the purchase.
    const plan = planRooting({ target, hackingLevel: 1, owned: [], budget: 1_000_000 });
    expect(plan.canNuke).toBe(false);
    expect(plan.rootable).toBe(true);

    const result = rootWithPlan(fake.ns, plan);

    expect(result.nuked).toBe(false);
    expect(result.purchased).toEqual([]);
    // The budget function refuses the TOR spend against live money, loudly.
    expect(result.warning).toMatch(/refuse CSEC TOR router|purchase .* failed/i);
    const methods = fake.calls.map((call) => call.method);
    expect(methods).not.toContain("brutessh");
    expect(methods).not.toContain("nuke");
    expect(fake.inspect().money).toBe(100);
  });

  it("parks a 2-port owned-and-open target when the TOR fee exceeds the live budget", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const balance = 1_000_000;
    const reserve = 900_000;
    fake.mutate.setMoney(balance);
    fake.mutate.giveProgram(BRUTE);
    // BruteSSH's port is already open on CSEC, so owning it and the open port
    // are the same distinct port; the live count is still one short of two.
    fake.ns.brutessh("CSEC");
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 2,
      openPortCount: 1,
    });
    const plan = planRooting({
      target,
      hackingLevel: 1,
      owned: [BRUTE],
      budget: balance - reserve,
      reserve,
    });
    expect(plan.rootable).toBe(true);
    expect(plan.portPlan.budget).toBe(100_000);
    const before = fake.calls.length;

    const result = rootWithPlan(fake.ns, plan);

    // The 200k TOR fee cannot fit the 100k budget: park before any game write.
    expect(result.spent).toBe(0);
    expect(result.purchased).toEqual([]);
    expect(result.opened).toEqual([]);
    expect(result.nuked).toBe(false);
    const methods = fake.calls.slice(before).map((call) => call.method);
    for (const method of [
      "singularity.purchaseTor",
      "singularity.purchaseProgram",
      "brutessh",
      "ftpcrack",
      "relaysmtp",
      "httpworm",
      "sqlinject",
      "nuke",
    ]) {
      expect(methods).not.toContain(method);
    }
    expect(fake.inspect().money).toBe(balance);
    expect(fake.inspect().money).toBeGreaterThanOrEqual(reserve);
  });

  it("refuses a stale plan's program purchase through the live-money check", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const balance = 1_300_000;
    const reserve = 900_000;
    fake.mutate.setMoney(balance);
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 2,
      openPortCount: 0,
    });
    // A decision made while money was higher: the plan still carries a 2M
    // budget, but only 1.3M exists at execution time.
    const plan = planRooting({
      target,
      hackingLevel: 1,
      owned: [],
      budget: 2_000_000,
      reserve,
    });
    expect(plan.portPlan.budget).toBe(2_000_000);

    const result = rootWithPlan(fake.ns, plan);

    // TOR (200k) keeps the reserve at 1.1M, but BruteSSH (500k) would breach
    // the 900k floor, so the per-program spend check must refuse it.
    expect(result.warning).toMatch(/refuse CSEC BruteSSH\.exe/);
    expect(result.purchased).toEqual([]);
    expect(result.spent).toBe(200_000);
    const methods = fake.calls.map((call) => call.method);
    expect(methods).not.toContain("singularity.purchaseProgram");
    expect(fake.inspect().money).toBe(1_100_000);
    expect(fake.inspect().money).toBeGreaterThanOrEqual(reserve);
  });

  it("parks on a stale TOR budget below the access fee regardless of live money", () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const balance = 2_000_000;
    const reserve = 900_000;
    fake.mutate.setMoney(balance);
    const target = makeServer({
      hostname: "CSEC",
      requiredHackingSkill: 1,
      numOpenPortsRequired: 1,
      openPortCount: 0,
    });
    // The plan was feasible at 500k; a stale decision-time budget of 100k is
    // below the 200k TOR fee even though live money could cover it.
    const feasible = planRooting({
      target,
      hackingLevel: 1,
      owned: [],
      budget: 500_000,
      reserve,
    });
    expect(feasible.rootable).toBe(true);
    const plan = { ...feasible, portPlan: { ...feasible.portPlan, budget: 100_000 } };
    const before = fake.calls.length;

    const result = rootWithPlan(fake.ns, plan);

    expect(result.spent).toBe(0);
    expect(result.purchased).toEqual([]);
    expect(result.nuked).toBe(false);
    const methods = fake.calls.slice(before).map((call) => call.method);
    expect(methods).not.toContain("singularity.purchaseTor");
    expect(methods).not.toContain("singularity.purchaseProgram");
    expect(fake.inspect().money).toBe(balance);
    expect(fake.inspect().money).toBeGreaterThanOrEqual(reserve);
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
