import { describe, expect, it } from "vitest";
import { createFakeNs, UnmockedNsCall } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const SCRIPT_RAM = { "hack.ts": 1.75, "grow.ts": 1.75, "weaken.ts": 1.75 };

/** v3.0.1 calculateHackingTime in ms, computed independently of the fake. */
function hackTimeMs(requiredHacking: number, security: number, hacking: number): number {
  return ((2.5 * requiredHacking * security + 500) / (hacking + 50)) * 5 * 1000;
}

function setup() {
  return createFakeNs({ fixture: loadBn1Fixture("fresh"), scriptRam: SCRIPT_RAM });
}

describe("fake NS: unmocked members", () => {
  it("throws UnmockedNsCall carrying the method name for unknown members", () => {
    const { ns } = setup();
    const access = () =>
      (ns as unknown as Record<string, () => unknown>)["getBitNodeMultipliers"]!();
    expect(access).toThrow(UnmockedNsCall);
    try {
      access();
    } catch (error) {
      expect((error as UnmockedNsCall).method).toBe("getBitNodeMultipliers");
      expect((error as Error).message).toContain("getBitNodeMultipliers");
    }
  });

  it("never returns a falsy default for an unknown namespace", () => {
    const { ns } = setup();
    expect(() => (ns as unknown as { hacknet: unknown }).hacknet).toThrow(UnmockedNsCall);
  });

  it("throws UnmockedNsCall for an unknown member of the singularity namespace", () => {
    const { ns } = setup();
    expect(
      () => (ns.singularity as unknown as Record<string, unknown>)["getFactionFavorToDonate"],
    ).toThrow(UnmockedNsCall);
  });

  it("can be awaited and diffed without tripping the guard", async () => {
    const { ns } = setup();
    await expect(Promise.resolve(ns)).resolves.toBe(ns);
  });
});

describe("fake NS: implemented behaviour", () => {
  it("reports the fresh-save player and home", () => {
    const { ns } = setup();
    expect(ns.getHackingLevel()).toBe(1);
    expect(ns.getPlayer().money).toBe(1000);
    expect(ns.getServerMaxRam("home")).toBe(4);
    expect(ns.scan("home")).toContain("n00dles");
  });

  it("nuke and port openers return false when the game's preconditions fail", () => {
    const { ns, mutate } = setup();
    expect(ns.getServer("n00dles").hasAdminRights).toBe(false);
    expect(ns.nuke("n00dles")).toBe(true);
    expect(ns.getServer("n00dles").hasAdminRights).toBe(true);
    expect(ns.nuke("n00dles")).toBe(true); // already rooted

    expect(ns.nuke("CSEC")).toBe(false); // one port required, none open
    expect(ns.brutessh("CSEC")).toBe(false); // program not owned
    mutate.giveProgram("BruteSSH.exe");
    expect(ns.brutessh("CSEC")).toBe(true);
    expect(ns.brutessh("CSEC")).toBe(true); // already open: true, no extra count
    expect(ns.getServer("CSEC").openPortCount).toBe(1);
    expect(ns.nuke("CSEC")).toBe(true);
    expect(ns.getServer("CSEC").hasAdminRights).toBe(true);
  });

  it("weaken lowers security after exactly the weaken time, via the clock", async () => {
    const { ns, clock, mutate } = setup();
    ns.nuke("n00dles");
    mutate.setServer("n00dles", { security: 5 });
    const weakenTime = 4 * hackTimeMs(1, 5, 1);
    let reduced: number | undefined;
    void ns.weaken("n00dles", { threads: 10 }).then((value) => {
      reduced = value;
    });
    await clock.advance(weakenTime - 1);
    expect(reduced).toBeUndefined();
    await clock.advance(1);
    expect(reduced).toBeCloseTo(0.5);
    expect(ns.getServerSecurityLevel("n00dles")).toBeCloseTo(4.5);
  });

  it("hack moves money from the server to the player and raises security", async () => {
    const { ns, clock, mutate } = setup();
    ns.nuke("n00dles");
    mutate.setHacking(50);
    const before = ns.getServerMoneyAvailable("n00dles");
    let stolen = -1;
    void ns.hack("n00dles", { threads: 4 }).then((v) => {
      stolen = v;
    });
    // n00dles is at its starting security 1 and the player is hacking 50.
    await clock.advance(hackTimeMs(1, 1, 50));
    // 70,000 * 0.004125 per thread * 4 threads = 1,155 exactly.
    expect(stolen).toBeCloseTo(1_155, 9);
    expect(ns.getServerMoneyAvailable("n00dles")).toBeCloseTo(before - 1_155, 9);
    expect(ns.getPlayer().money).toBeCloseTo(2_155, 9);
    expect(ns.getServerSecurityLevel("n00dles")).toBeCloseTo(1 + 0.002 * 4, 12);
  });

  it("grow multiplies money exactly by the growth formula", async () => {
    const { ns, clock } = setup();
    ns.nuke("foodnstuff");
    const threads = Math.ceil(ns.growthAnalyze("foodnstuff", 1.2));
    const before = ns.getServerMoneyAvailable("foodnstuff");
    void ns.grow("foodnstuff", { threads });
    // foodnstuff starts at security 10; grow takes 3.2x the hacking time.
    await clock.advance(3.2 * hackTimeMs(1, 10, 1));
    // foodnstuff starts at security 10: rate min(1.0035, 1 + 0.03/10) = 1.003, exponent 0.05.
    const rate = Math.min(1.0035, 1 + 0.03 / 10);
    const expected = Math.min(
      ns.getServerMaxMoney("foodnstuff"),
      (before + threads) * rate ** (threads * 0.05),
    );
    expect(ns.getServerMoneyAvailable("foodnstuff")).toBeCloseTo(expected, 3);
    expect(ns.getServerSecurityLevel("foodnstuff")).toBeCloseTo(10 + 0.004 * threads, 9);
  });

  it("exec respects free RAM and records the process", () => {
    const { ns, fs, inspect } = setup();
    fs.seed("hack.ts", "// worker");
    expect(ns.exec("hack.ts", "home", 2, "n00dles")).toBeGreaterThan(0);
    expect(ns.getServerUsedRam("home")).toBeCloseTo(3.5);
    // 4 GB home, 3.5 used: another two threads (3.5 GB) do not fit.
    expect(ns.exec("hack.ts", "home", 2, "n00dles")).toBe(0);
    expect(inspect().procs).toHaveLength(1);
  });

  it("a script with no RAM entry is an error, not zero", () => {
    const { ns, fs } = setup();
    fs.seed("mystery.ts", "");
    expect(() => ns.getScriptRam("mystery.ts")).toThrow(/no RAM cost/);
    expect(() => ns.run("mystery.ts")).toThrow(/no RAM cost/);
  });

  it("purchaseServer charges the price and refuses when poor", () => {
    const { ns, mutate } = setup();
    expect(ns.purchaseServer("pserv-0", 8)).toBe("");
    mutate.setMoney(1_000_000);
    expect(ns.purchaseServer("pserv-0", 8)).toBe("pserv-0");
    expect(ns.getPlayer().money).toBe(1_000_000 - 8 * 55000);
    expect(ns.getPurchasedServers()).toEqual(["pserv-0"]);
    expect(ns.deleteServer("pserv-0")).toBe(true);
    expect(ns.getPurchasedServers()).toEqual([]);
  });

  it("writes only /data/*.json, and rm is refused and recorded", () => {
    const { ns, inspect, fs } = setup();
    ns.write("/data/ledger.json", "{}");
    expect(ns.read("/data/ledger.json")).toBe("{}");
    expect(() => ns.write("/home/evil.txt", "x")).toThrow(/forbidden/);
    expect(() => ns.rm("/data/ledger.json")).toThrow(/forbidden/);
    expect(fs.deletionAttempts()).toEqual(["/data/ledger.json"]);
    expect(ns.fileExists("/data/ledger.json")).toBe(true);
    expect(inspect().logs).toEqual([]);
  });

  it("records call order before executing, for ledger-first assertions", () => {
    const { ns, calls } = setup();
    ns.write("/data/ledger.json", "{}");
    ns.singularity.installAugmentations();
    expect(calls.map((c) => c.method)).toEqual(["write", "singularity.installAugmentations"]);
  });

  it("purchases an augmentation only with invite, rep, money and prereqs; install resets", () => {
    const { ns, mutate, inspect } = setup();
    const gen1 = "Cranial Signal Processors - Gen I";
    const gen2 = "Cranial Signal Processors - Gen II";
    mutate.setMoney(1e9);
    expect(ns.singularity.purchaseAugmentation("CyberSec", gen1)).toBe(false); // not invited
    mutate.setFaction("CyberSec", { invited: true, rep: 20000 });
    expect(ns.singularity.purchaseAugmentation("CyberSec", gen2)).toBe(false); // prereq missing
    expect(ns.singularity.purchaseAugmentation("CyberSec", gen1)).toBe(true);
    expect(ns.singularity.purchaseAugmentation("CyberSec", gen1)).toBe(false); // already owned
    expect(ns.singularity.purchaseAugmentation("CyberSec", gen2)).toBe(true);
    expect(ns.getPlayer().money).toBe(1e9 - 70_000_000 - 125_000_000);
    ns.singularity.installAugmentations();
    const after = inspect();
    expect(after.installedAugmentations).toEqual([gen1, gen2]);
    expect(after.purchasedAugmentations).toEqual([]);
    expect(after.money).toBe(1000);
    expect(ns.singularity.getFactionRep("CyberSec")).toBe(0);
  });

  it("accrues faction rep on the clock while working", async () => {
    const { ns, clock, mutate } = setup();
    expect(ns.singularity.workForFaction("CyberSec", "hacking")).toBe(false);
    mutate.setFaction("CyberSec", { invited: true });
    expect(ns.singularity.workForFaction("CyberSec", "hacking")).toBe(true);
    await clock.advance(5000);
    expect(ns.singularity.getFactionRep("CyberSec")).toBe(50);
  });
});
