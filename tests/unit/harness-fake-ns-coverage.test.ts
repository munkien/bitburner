import { describe, expect, it } from "vitest";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const SCRIPT_RAM = { "hack.ts": 1.75, "grow.ts": 1.75, "weaken.ts": 1.75 };
const GEN1 = "Cranial Signal Processors - Gen I";
const GEN2 = "Cranial Signal Processors - Gen II";

function setup() {
  return createFakeNs({ fixture: loadBn1Fixture("fresh"), scriptRam: SCRIPT_RAM });
}

describe("fake NS: implemented method coverage", () => {
  it("implements every method the suite depends on", () => {
    const { ns } = setup();
    const required = [
      "ps",
      "kill",
      "scp",
      "sleep",
      "asleep",
      "tprint",
      "print",
      "hackAnalyze",
      "hackAnalyzeSecurity",
      "growthAnalyzeSecurity",
      "weakenAnalyze",
      "getFactionFavor",
      "getAugmentationsFromFaction",
      "getAugmentationRepReq",
      "getAugmentationPrice",
      "getAugmentationPrereq",
      "getScriptRam",
      "run",
    ];
    for (const method of required) {
      expect(typeof (ns as unknown as Record<string, unknown>)[method], method).toBe("function");
    }
  });

  it("ps lists launched processes and kill removes them", () => {
    const { ns, fs } = setup();
    fs.seed("hack.ts", "// worker");
    const pid = ns.exec("hack.ts", "home", 2, "n00dles");
    expect(pid).toBeGreaterThan(0);
    expect(ns.ps("home")).toEqual([{ pid, filename: "hack.ts", threads: 2, args: ["n00dles"] }]);
    expect(ns.kill(pid)).toBe(true);
    expect(ns.ps("home")).toEqual([]);
    expect(ns.kill(pid)).toBe(false);
    expect(ns.kill(999_999)).toBe(false);
  });

  it("scp copies a script to another server and rejects unknown servers", () => {
    const { ns, fs } = setup();
    fs.seed("grow.ts", "// grow");
    expect(ns.scp("grow.ts", "n00dles")).toBe(true);
    expect(ns.fileExists("grow.ts", "n00dles")).toBe(true);
    expect(ns.fileExists("grow.ts", "home")).toBe(true);
    expect(() => ns.scp("grow.ts", "nowhere")).toThrow(/No such server/);
    expect(() => ns.scp("missing.ts", "n00dles")).toThrow(/does not exist/);
  });

  it("sleep and asleep wait for simulated clock time only", async () => {
    const { ns, clock } = setup();
    const order: string[] = [];
    void ns.sleep(100).then(() => order.push("sleep"));
    void ns.asleep(50).then(() => order.push("asleep"));
    await clock.advance(49);
    expect(order).toEqual([]);
    await clock.advance(1);
    expect(order).toEqual(["asleep"]);
    await clock.advance(50);
    expect(order).toEqual(["asleep", "sleep"]);
  });

  it("tprint and print append one line each to the fake log", () => {
    const { ns, inspect } = setup();
    ns.tprint("decision", 42);
    ns.print("detail");
    expect(inspect().logs).toEqual(["decision 42", "detail"]);
  });

  it("hackAnalyze and the security analyzers use the documented formulas", () => {
    const { ns, mutate } = setup();
    // skillShare = (1 - (1 - 1)) / 1 = 1; share = ((100 - 1) / 100) / 240.
    expect(ns.hackAnalyze("n00dles")).toBeCloseTo(0.004125, 12);
    expect(ns.hackAnalyzeSecurity(4)).toBeCloseTo(0.008, 12);
    expect(ns.growthAnalyzeSecurity(3)).toBeCloseTo(0.012, 12);
    expect(ns.weakenAnalyze(5)).toBeCloseTo(0.25, 12);

    // foodnstuff: security 3, growth 5 -> rate min(1.0035, 1.01) = 1.0035, exponent 0.05.
    const expected = Math.log(2) / (Math.log(1.0035) * 0.05);
    expect(ns.growthAnalyze("foodnstuff", 2)).toBeCloseTo(expected, 12);

    // At hacking 50 against joesguns (req 10, security 5):
    // skillShare = (50 - 9) / 50 = 0.82; share = (95/100 * 0.82) / 240.
    mutate.setHacking(50);
    expect(ns.hackAnalyze("joesguns")).toBeCloseTo((0.95 * 0.82) / 240, 12);
  });

  it("growthAnalyze rejects invalid growth inputs instead of returning a fake zero", () => {
    const { ns } = setup();
    expect(() => ns.growthAnalyze("foodnstuff", 0.5)).toThrow(RangeError);
    expect(() => ns.growthAnalyze("home", 2)).toThrow(RangeError);
  });

  it("reports faction favor and the augmentation catalogue exactly", () => {
    const { ns, mutate } = setup();
    expect(ns.getFactionFavor("CyberSec")).toBe(0);
    mutate.setFaction("CyberSec", { favor: 25 });
    expect(ns.getFactionFavor("CyberSec")).toBe(25);

    expect(ns.getAugmentationsFromFaction("CyberSec")).toEqual([GEN1, GEN2]);
    expect(ns.getAugmentationRepReq(GEN2)).toBe(18_750);
    expect(ns.getAugmentationRepReq("The Red Pill")).toBe(2_500_000);
    expect(ns.getAugmentationPrice(GEN2)).toBe(125_000_000);
    expect(ns.getAugmentationPrice("The Red Pill")).toBe(0);
    expect(ns.getAugmentationPrereq(GEN2)).toEqual([GEN1]);
    expect(ns.getAugmentationPrereq(GEN1)).toEqual([]);
  });

  it("getScriptRam and run use the RAM table and start a process", () => {
    const { ns, fs } = setup();
    fs.seed("hack.ts", "// worker");
    expect(ns.getScriptRam("hack.ts")).toBe(1.75);
    expect(() => ns.getScriptRam("missing.ts")).toThrow(/no RAM cost/);

    const pid = ns.run("hack.ts", 2, "n00dles");
    expect(pid).toBeGreaterThan(0);
    expect(ns.ps("home")).toEqual([{ pid, filename: "hack.ts", threads: 2, args: ["n00dles"] }]);
  });

  it("negative paths return the documented sentinel or throw loudly", async () => {
    const { ns } = setup();
    // exec/run return 0 for a missing script or zero threads, as the game does.
    expect(ns.exec("missing.ts", "home", 1)).toBe(0);
    expect(ns.run("missing.ts")).toBe(0);
    expect(ns.exec("hack.ts", "home", 0)).toBe(0);

    // purchaseServer returns "" for a non-power-of-two RAM amount.
    expect(ns.purchaseServer("pserv-invalid", 3)).toBe("");
    expect(ns.purchaseServer("pserv-invalid", 0)).toBe("");

    // kill of an unknown pid is false; scp of an unknown server throws.
    expect(ns.kill(12_345)).toBe(false);
    expect(() => ns.scp("hack.ts", "nowhere")).toThrow(/No such server/);

    // Hacking an unrooted target rejects rather than stealing from it.
    expect(ns.getServerMoneyAvailable("n00dles")).toBe(70_000);
    await expect(ns.hack("n00dles")).rejects.toThrow(/No root access/);
    await expect(ns.hack("CSEC")).rejects.toThrow(/No root access/);
    expect(ns.getServerMoneyAvailable("n00dles")).toBe(70_000);
  });
});
