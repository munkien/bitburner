import { describe, expect, it } from "vitest";
import { createFakeNs, UnmockedNsCall } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const SCRIPT_RAM = { "hack.ts": 1.75, "grow.ts": 1.75, "weaken.ts": 1.75 };

/** v3.0.1 calculateHackingTime in ms, computed independently of the fake. */
function hackTimeMs(requiredHacking: number, security: number, hacking: number): number {
  return ((2.5 * requiredHacking * security + 500) / (hacking + 50)) * 5 * 1000;
}

function setup() {
  return createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: SCRIPT_RAM });
}

describe("fake NS: unmocked members", () => {
  it("throws UnmockedNsCall carrying the method name for unknown members", () => {
    const { ns } = setup();
    const access = () =>
      (ns as unknown as Record<string, () => unknown>)["getSomeUnmockedCapability"]!();
    expect(access).toThrow(UnmockedNsCall);
    try {
      access();
    } catch (error) {
      expect((error as UnmockedNsCall).method).toBe("getSomeUnmockedCapability");
      expect((error as Error).message).toContain("getSomeUnmockedCapability");
    }
  });

  it("never returns a falsy default for an unknown namespace", () => {
    const { ns } = setup();
    // Hacknet, coding contracts, sleeve, bladeburner, gang and corporation
    // are implemented namespaces now; an untouched game namespace still throws.
    expect(() => (ns as unknown as { go: unknown }).go).toThrow(UnmockedNsCall);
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

  it("auto-suffixes an occupied cloud hostname and refuses deleting home", () => {
    const { ns, mutate } = setup();
    mutate.setMoney(10_000_000);
    expect(ns.purchaseServer("pserv-0", 8)).toBe("pserv-0");
    expect(ns.purchaseServer("pserv-0", 8)).toBe("pserv-1");
    expect(ns.getPurchasedServers()).toContain("pserv-1");
    expect(ns.deleteServer("home")).toBe(false);
  });

  it("applies the BitNode cloud-server limit in getServerLimit and purchaseServer", () => {
    const { ns, mutate } = setup();
    mutate.setMoney(1_000_000_000);
    expect(ns.cloud.getServerLimit()).toBe(25);

    mutate.setSleeveWorld({ bitNode: 9 });
    expect(ns.cloud.getServerLimit()).toBe(0);
    expect(ns.purchaseServer("pserv-bn9", 8)).toBe("");

    mutate.setSleeveWorld({ bitNode: 10 });
    expect(ns.cloud.getServerLimit()).toBe(15);
    for (let index = 0; index < 15; index += 1) {
      expect(ns.purchaseServer(`pserv-${index}`, 8)).toBe(`pserv-${index}`);
    }
    expect(ns.purchaseServer("pserv-15", 8)).toBe("");
  });

  it("writes only /data/*.json, defaults to append, and rm is refused and recorded", () => {
    const { ns, inspect, fs } = setup();
    // v3.0.1: no mode means append.
    ns.write("/data/ledger.json", "{}");
    ns.write("/data/ledger.json", "{}");
    expect(ns.read("/data/ledger.json")).toBe("{}{}");
    // "w" remains the explicit overwrite.
    ns.write("/data/ledger.json", '{"ok":true}', "w");
    expect(ns.read("/data/ledger.json")).toBe('{"ok":true}');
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
    expect(ns.singularity.purchaseAugmentation("CyberSec", gen1)).toBe(false); // invited, not joined
    expect(ns.singularity.joinFaction("CyberSec")).toBe(true);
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

  it("requires membership, not just an invitation, before work and purchase", () => {
    const { ns, mutate } = setup();
    mutate.setMoney(1e9);
    mutate.setFaction("CyberSec", { invited: true, rep: 20_000 });
    expect(ns.singularity.workForFaction("CyberSec", "hacking")).toBe(false);
    expect(
      ns.singularity.purchaseAugmentation("CyberSec", "Cranial Signal Processors - Gen I"),
    ).toBe(false);
    expect(ns.singularity.joinFaction("CyberSec")).toBe(true);
    expect(ns.singularity.workForFaction("CyberSec", "hacking")).toBe(true);
    expect(
      ns.singularity.purchaseAugmentation("CyberSec", "Cranial Signal Processors - Gen I"),
    ).toBe(true);
  });

  it("joinFaction returns false for a member who has already joined", () => {
    const { ns, mutate } = setup();
    mutate.setFaction("CyberSec", { invited: true, rep: 20_000 });
    expect(ns.singularity.joinFaction("CyberSec")).toBe(true);
    // v3.0.1 logs "already a member" and returns false, even with the invite
    // still recorded, so production cannot mistake a repeat join for success.
    expect(ns.singularity.joinFaction("CyberSec")).toBe(false);
    expect(ns.getPlayer().factions).toEqual(["CyberSec"]);
  });

  it("a prestige install resets membership, invitations, rep, roots, Tor and programs, and keeps home RAM", () => {
    const fake = setup();
    fake.mutate.setMoney(1e9);
    fake.mutate.setHacking(975);
    fake.mutate.setFaction("CyberSec", { invited: true, rep: 20_000 });
    expect(fake.ns.singularity.joinFaction("CyberSec")).toBe(true);
    expect(fake.ns.singularity.workForFaction("CyberSec", "hacking")).toBe(true);
    fake.ns.nuke("n00dles");
    fake.mutate.giveProgram("BruteSSH.exe");
    expect(fake.ns.brutessh("CSEC")).toBe(true);
    expect(fake.ns.nuke("CSEC")).toBe(true);
    expect(fake.ns.singularity.purchaseTor()).toBe(true);
    expect(fake.ns.singularity.purchaseProgram("FTPCrack.exe")).toBe(true);
    expect(fake.ns.singularity.upgradeHomeRam()).toBe(true);
    expect(
      fake.ns.singularity.purchaseAugmentation("CyberSec", "Cranial Signal Processors - Gen I"),
    ).toBe(true);

    fake.ns.singularity.installAugmentations();

    const after = fake.inspect();
    expect(after.installedAugmentations).toContain("Cranial Signal Processors - Gen I");
    expect(after.factions.find((faction) => faction.name === "CyberSec")).toMatchObject({
      member: false,
      invited: false,
      rep: 0,
    });
    expect(fake.ns.getPlayer().factions).toEqual([]);
    expect(after.servers.find((server) => server.hostname === "n00dles")?.hasAdminRights).toBe(
      false,
    );
    expect(after.servers.find((server) => server.hostname === "CSEC")?.hasAdminRights).toBe(false);
    expect(after.servers.find((server) => server.hostname === "CSEC")?.openPorts).toEqual([]);
    expect(after.torOwned).toBe(false);
    expect(fake.fs.exists("FTPCrack.exe")).toBe(false);
    // v3.0.1 `prestigeHomeComputer` clears programs/scripts/ramUsed but keeps
    // maxRam and cores: upgraded home RAM survives an augmentation install and
    // therefore cannot be re-bought every cycle.
    expect(fake.ns.getServerMaxRam("home")).toBe(8);
    expect(fake.ns.getServerMaxRam("home")).toBeGreaterThan(4);
    expect(after.procs).toEqual([]);
  });

  it("accrues faction rep at the v3.0.1 rate of hacking/975 per 200 ms cycle", async () => {
    const { ns, clock, mutate } = setup();
    expect(ns.singularity.workForFaction("CyberSec", "hacking")).toBe(false);
    mutate.setFaction("CyberSec", { invited: true });
    expect(ns.singularity.workForFaction("CyberSec", "hacking")).toBe(false); // not joined
    expect(ns.singularity.joinFaction("CyberSec")).toBe(true);
    // hacking 975 makes one cycle worth exactly 1 reputation.
    mutate.setHacking(975);
    expect(ns.singularity.workForFaction("CyberSec", "hacking")).toBe(true);
    await clock.advance(200);
    expect(ns.singularity.getFactionRep("CyberSec")).toBeCloseTo(1, 12);
    await clock.advance(800);
    expect(ns.singularity.getFactionRep("CyberSec")).toBeCloseTo(5, 12);
    await clock.advance(1000);
    // 10 cycles at hacking/975 per cycle = 10/s at level 975.
    expect(ns.singularity.getFactionRep("CyberSec")).toBeCloseTo(10, 12);
  });
});

describe("fake NS: singularity destruction refusals leave the game boundary untouched", () => {
  function daemonState(
    inspect: () => { servers: { hostname: string; backdoorInstalled: boolean }[] },
  ) {
    return inspect().servers.find((server) => server.hostname === "w0r1d_d43m0n");
  }

  it("matches v3.0.1 by allowing destruction at the level/admin gate without checking The Red Pill directly", () => {
    const { ns, mutate, inspect } = setup();
    mutate.setHacking(3_000);
    mutate.setServer("w0r1d_d43m0n", { hasAdminRights: true });

    // The game's destroyW0r1dD43m0n checks hacking/admin (or Bladeburner black
    // ops), not The Red Pill; the suite's own completion guard refuses earlier.
    expect(ns.singularity.destroyW0r1dD43m0n(2)).toBeUndefined();

    expect(inspect().bitNodeFinished).toBe(true);
    expect(daemonState(inspect)?.backdoorInstalled).toBe(true);
  });

  it("is a void no-op when hacking meets the floor but admin rights are missing", () => {
    const { ns, mutate, inspect } = setup();
    mutate.setHacking(3_000);
    mutate.setServer("w0r1d_d43m0n", { hasAdminRights: false });

    expect(ns.singularity.destroyW0r1dD43m0n(2)).toBeUndefined();

    expect(inspect().bitNodeFinished).toBe(false);
    expect(daemonState(inspect)?.backdoorInstalled).toBe(false);
  });

  it("is a void no-op below the hacking floor even with the Red Pill", () => {
    const { ns, mutate, inspect } = setup();
    mutate.setInstalled(["The Red Pill"]);
    mutate.setHacking(2_999);
    mutate.setServer("w0r1d_d43m0n", { hasAdminRights: true });

    expect(ns.singularity.destroyW0r1dD43m0n(2)).toBeUndefined();

    expect(inspect().bitNodeFinished).toBe(false);
    expect(daemonState(inspect)?.backdoorInstalled).toBe(false);
  });

  it("is a void no-op when the target lacks admin rights even at the level floor", () => {
    const { ns, mutate, inspect } = setup();
    mutate.setInstalled(["The Red Pill"]);
    mutate.setHacking(3_000);
    mutate.setServer("w0r1d_d43m0n", { hasAdminRights: false });

    expect(ns.singularity.destroyW0r1dD43m0n(2)).toBeUndefined();

    expect(inspect().bitNodeFinished).toBe(false);
    expect(daemonState(inspect)?.backdoorInstalled).toBe(false);
  });

  it("throws the game's Invalid BitNode error for a nextBN outside 1..15", () => {
    const { ns, mutate, inspect } = setup();
    mutate.setInstalled(["The Red Pill"]);
    mutate.setHacking(3_000);
    mutate.setServer("w0r1d_d43m0n", { hasAdminRights: true });

    // v3.0.1 validates nextBN before checking requirements or resetting.
    expect(() => ns.singularity.destroyW0r1dD43m0n(16)).toThrow(/Invalid BitNode: 16/);
    expect(() => ns.singularity.destroyW0r1dD43m0n(0)).toThrow(/Invalid BitNode: 0/);

    expect(inspect().bitNodeFinished).toBe(false);
    expect(daemonState(inspect)?.backdoorInstalled).toBe(false);
  });

  it("marks the daemon backdoored and finishes the BitNode when every gate is met", () => {
    const { ns, mutate, inspect } = setup();
    mutate.setInstalled(["The Red Pill"]);
    mutate.setHacking(3_000);
    mutate.setServer("w0r1d_d43m0n", { hasAdminRights: true });

    expect(ns.singularity.destroyW0r1dD43m0n(2)).toBeUndefined();

    expect(inspect().bitNodeFinished).toBe(true);
    expect(daemonState(inspect)?.backdoorInstalled).toBe(true);
  });
});

describe("fake NS: a fresh BN1 has no Source-File 4", () => {
  function freshSetup() {
    return createFakeNs({ fixture: loadBn1Fixture("fresh"), scriptRam: {} });
  }

  it("hides w0r1d_d43m0n from scan and getters until The Red Pill is installed", () => {
    const { ns, mutate } = freshSetup();
    expect(ns.scan("aevum-ecorp")).not.toContain("w0r1d_d43m0n");
    expect(() => ns.scan("w0r1d_d43m0n")).toThrow(/Invalid host: 'w0r1d_d43m0n'/);
    expect(() => ns.getServer("w0r1d_d43m0n")).toThrow(/Invalid host: 'w0r1d_d43m0n'/);
    expect(() => ns.getServerRequiredHackingLevel("w0r1d_d43m0n")).toThrow(
      /Invalid host: 'w0r1d_d43m0n'/,
    );
    expect(() => ns.hasRootAccess("w0r1d_d43m0n")).toThrow(/Invalid host: 'w0r1d_d43m0n'/);
    expect(() => ns.nuke("w0r1d_d43m0n")).toThrow(/Invalid host: 'w0r1d_d43m0n'/);

    mutate.setInstalled(["The Red Pill"]);
    expect(ns.scan("aevum-ecorp")).toContain("w0r1d_d43m0n");
    expect(ns.getServer("w0r1d_d43m0n").hostname).toBe("w0r1d_d43m0n");
    expect(ns.getServerRequiredHackingLevel("w0r1d_d43m0n")).toBe(3_000);
  });

  it("throws the singularity-access error instead of returning a falsy default", () => {
    const { ns } = freshSetup();
    expect(() => ns.singularity.checkFactionInvitations()).toThrow(/Source-File 4/);
    expect(() => ns.singularity.joinFaction("CyberSec")).toThrow(/Source-File 4/);
    expect(() => ns.singularity.getUpgradeHomeRamCost()).toThrow(/Source-File 4/);
    expect(() => ns.singularity.getOwnedAugmentations(false)).toThrow(/Source-File 4/);
    expect(() => ns.singularity.destroyW0r1dD43m0n(2)).toThrow(/Source-File 4/);
  });

  it("does not expose owned augmentations through the v3.0.1-absent top-level API", () => {
    const { ns } = freshSetup();
    expect("getOwnedAugmentations" in ns).toBe(false);
    expect(() =>
      (
        ns as unknown as { getOwnedAugmentations: (purchased?: boolean) => string[] }
      ).getOwnedAugmentations(false),
    ).toThrow(/UnmockedNsCall/);
  });

  it("models Source-File 4 as an unlocked profile with identical economy", () => {
    const fresh = loadBn1Fixture("fresh");
    const sf4 = loadBn1Fixture("sf4");
    expect(fresh.sourceFile4).toBe(false);
    expect(sf4.sourceFile4).toBe(true);
    // The sf4 profile represents a mature run that already met the Homicide target.
    expect(sf4.player).toEqual({ ...fresh.player, numPeopleKilled: 30 });
    expect(sf4.servers).toEqual(fresh.servers);
  });
});
