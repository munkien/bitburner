import { describe, expect, it } from "vitest";
import { createClock } from "../../packages/suite/src/testing/clock";
import {
  createFileSystem,
  ForbiddenDeletionError,
  ForbiddenWriteError,
} from "../../packages/suite/src/testing/fileSystem";
import { DEFAULTS } from "../../packages/config-schema/src/defaults";
import { loadBn1Fixture, type FixtureKind } from "../../packages/suite/src/testing/fixtures";

const KINDS: FixtureKind[] = ["fresh", "sf4", "fuzzedBalance", "crashLoop"];

describe("BN1 fixtures", () => {
  it.each(KINDS)("%s: two loads are deep-equal but share no references", (kind) => {
    const a = loadBn1Fixture(kind);
    const b = loadBn1Fixture(kind);
    expect(a).toEqual(b);
    a.servers[0]!.money = -1;
    (a.config.watchdog as { maxCrashes: number }).maxCrashes = -1;
    expect(b.servers[0]!.money).not.toBe(-1);
    expect(loadBn1Fixture(kind)).toEqual(b);
  });

  it("fresh save: hacking 1, $1000, 4 GB home, multipliers all 1, no Source-File 4", () => {
    const f = loadBn1Fixture("fresh");
    expect(f.player.hacking).toBe(1);
    expect(f.player.money).toBe(1000);
    expect(f.home.maxRam).toBe(4);
    expect(f.sourceFile4).toBe(false);
    expect(Object.values(f.player.multipliers).every((m) => m === 1)).toBe(true);
  });

  it("sf4 has the same economy profile and Source-File 4 unlocked", () => {
    const fresh = loadBn1Fixture("fresh");
    const sf4 = loadBn1Fixture("sf4");
    expect(sf4.sourceFile4).toBe(true);
    // The sf4 profile represents a mature run that already met the Homicide target.
    expect(sf4.player).toEqual({ ...fresh.player, numPeopleKilled: 30 });
    expect(sf4.servers).toEqual(fresh.servers);
    expect(sf4.home).toEqual(fresh.home);
  });

  it("has the early-game server table with a symmetric topology", () => {
    const f = loadBn1Fixture("fresh");
    const names = f.servers.map((s) => s.hostname);
    expect(names).toEqual(
      expect.arrayContaining([
        "n00dles",
        "foodnstuff",
        "sigma-cosmetics",
        "joesguns",
        "harakiri-sushi",
        "nectar-net",
        "CSEC",
      ]),
    );
    const edges = new Map([
      [f.home.hostname, f.home.neighbors],
      ...f.servers.map((s) => [s.hostname, s.neighbors] as const),
    ]);
    for (const [from, tos] of edges) {
      for (const to of tos) {
        expect(edges.get(to), `${to} must link back to ${from}`).toContain(from);
      }
    }
    for (const s of f.servers) {
      expect(s.money).toBeLessThanOrEqual(s.maxMoney);
      expect(s.security).toBeGreaterThanOrEqual(s.minSecurity);
    }
  });

  it("pins bitburner-src v3.0.1 server values from the documented source", () => {
    const f = loadBn1Fixture("fresh");
    expect(f.source.repo).toBe("bitburner-official/bitburner-src");
    expect(f.source.tag).toBe("v3.0.1");
    expect(f.source.files).toContain("src/Server/data/servers.ts");
    expect(f.source.derivation).toContain("maxMoney = 25");

    const server = (name: string) => {
      const found = f.servers.find((s) => s.hostname === name);
      expect(found, `${name} must exist`).toBeDefined();
      return found!;
    };

    expect(server("n00dles")).toMatchObject({
      maxMoney: 1_750_000,
      money: 70_000,
      growth: 3000,
      minSecurity: 1,
      security: 1,
      baseSecurity: 1,
      requiredHackingLevel: 1,
      numOpenPortsRequired: 0,
      maxRam: 4,
      hackTime: 49_265,
    });
    expect(server("foodnstuff")).toMatchObject({
      maxMoney: 50_000_000,
      money: 2_000_000,
      growth: 5,
      minSecurity: 3,
      security: 10,
      baseSecurity: 10,
      maxRam: 16,
      hackTime: 51_471,
    });
    expect(server("sigma-cosmetics")).toMatchObject({
      maxMoney: 57_500_000,
      money: 2_300_000,
      growth: 10,
      minSecurity: 3,
      security: 10,
      baseSecurity: 10,
      maxRam: 16,
      hackTime: 61_275,
    });
    expect(server("joesguns")).toMatchObject({
      growth: 20,
      minSecurity: 5,
      security: 15,
      baseSecurity: 15,
      hackTime: 85_784,
    });
    expect(server("hong-fang-tea")).toMatchObject({
      growth: 20,
      minSecurity: 5,
      security: 15,
      baseSecurity: 15,
      hackTime: 159_314,
    });
    expect(server("harakiri-sushi")).toMatchObject({
      growth: 40,
      minSecurity: 5,
      security: 15,
      baseSecurity: 15,
      hackTime: 196_078,
    });
    expect(server("nectar-net")).toMatchObject({
      growth: 25,
      minSecurity: 7,
      security: 20,
      baseSecurity: 20,
      hackTime: 147_059,
    });
    // CSEC is a source-zero special server; growth falls back to the game default 1.
    expect(server("CSEC")).toMatchObject({
      maxMoney: 0,
      money: 0,
      growth: 1,
      minSecurity: 1,
      security: 1,
      baseSecurity: 1,
      maxRam: 8,
      requiredHackingLevel: 54,
      numOpenPortsRequired: 1,
      hackTime: 62_255,
    });

    for (const s of f.servers) {
      expect(s.maxRam).toBeGreaterThan(0);
      expect(Math.log2(s.maxRam) % 1).toBe(0);
      expect(s.hackTime).toBeGreaterThan(0);
      expect(s.growth).toBeGreaterThanOrEqual(1);
      if (s.money > 0) {
        expect(s.maxMoney).toBe(25 * s.money);
      }
      expect(s.security).toBeGreaterThanOrEqual(s.minSecurity);
      expect(s.baseSecurity).toBe(s.security);
      expect(s.minSecurity).toBe(Math.max(1, Math.round(s.security / 3)));
    }

    expect(f.unresolved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "CSEC.requiredHackingLevel",
          sourceRange: "51-60",
          pinned: 54,
        }),
      ]),
    );
  });

  it("source.derivation's hackTime claim matches every pinned hackTime", () => {
    const f = loadBn1Fixture("fresh");
    expect(f.source.derivation).toContain("security = starting hackDifficulty");
    expect(f.source.derivation).not.toContain("security = minSecurity");

    const { hacking } = f.player;
    const speed = f.player.multipliers["hackingSpeed"]!;
    for (const s of f.servers) {
      // v3.0.1 calculateHackingTime: 5 * ((2.5 * req * hackDifficulty + 500) / (hacking + 50)),
      // in seconds, at the server's STARTING security (baseSecurity), then * 1000 for ms.
      const difficulty = s.requiredHackingLevel * s.baseSecurity;
      const skillFactor = (2.5 * difficulty + 500) / (hacking + 50);
      const expectedMs = ((5 * skillFactor) / speed) * 1000;
      expect(s.hackTime, `${s.hostname} hackTime`).toBe(Math.round(expectedMs));
    }
  });

  it("includes Daedalus and The Red Pill", () => {
    const f = loadBn1Fixture("fresh");
    expect(f.factions.map((x) => x.name)).toContain("Daedalus");
    expect(f.augmentations.map((a) => a.name)).toContain("The Red Pill");
  });

  it("kinds differ only where documented", () => {
    const fresh = loadBn1Fixture("fresh");
    expect(loadBn1Fixture("fuzzedBalance").player.money).not.toBe(fresh.player.money);
    expect(loadBn1Fixture("crashLoop").config.watchdog.maxCrashes).toBeLessThan(
      fresh.config.watchdog.maxCrashes,
    );
    expect(loadBn1Fixture("crashLoop").servers).toEqual(fresh.servers);
  });

  it("keeps the fixture cloud-server cap aligned with the config default", () => {
    expect(loadBn1Fixture("fresh").config.spending.cloudServers.cap).toBe(
      DEFAULTS.spending.cloudServers.cap,
    );
  });

  it("rejects an unknown kind", () => {
    expect(() => loadBn1Fixture("bogus" as FixtureKind)).toThrow(/Unknown BN1 fixture kind/);
  });
});

describe("deterministic clock", () => {
  it("fires scheduled work in time order, ties in scheduling order", async () => {
    const clock = createClock();
    const fired: string[] = [];
    clock.schedule(30, () => fired.push("c"));
    clock.schedule(10, () => fired.push("a"));
    clock.schedule(10, () => fired.push("b"));
    await clock.advance(20);
    expect(fired).toEqual(["a", "b"]);
    expect(clock.now()).toBe(20);
    await clock.advance(10);
    expect(fired).toEqual(["a", "b", "c"]);
  });

  it("runs timers scheduled by timers inside the window, at the right time", async () => {
    const clock = createClock();
    const at: number[] = [];
    clock.schedule(5, () => {
      at.push(clock.now());
      clock.schedule(5, () => at.push(clock.now()));
    });
    await clock.advance(100);
    expect(at).toEqual([5, 10]);
    expect(clock.now()).toBe(100);
  });

  it("lets awaiting code continue before the next timer fires", async () => {
    const clock = createClock();
    const order: string[] = [];
    void new Promise<void>((resolve) => clock.schedule(1, resolve)).then(() => order.push("woke"));
    clock.schedule(2, () => order.push("later"));
    await clock.advance(5);
    expect(order).toEqual(["woke", "later"]);
  });

  it("cancel removes pending work and rejects bad durations", async () => {
    const clock = createClock();
    const fired: number[] = [];
    const id = clock.schedule(1, () => fired.push(1));
    expect(clock.cancel(id)).toBe(true);
    expect(clock.cancel(id)).toBe(false);
    await clock.advance(10);
    expect(fired).toEqual([]);
    await expect(clock.advance(-1)).rejects.toThrow(RangeError);
    expect(() => clock.schedule(Number.NaN, () => undefined)).toThrow(RangeError);
  });
});

describe("in-memory home file system", () => {
  it("round-trips /data/*.json and defaults to append like v3.0.1", () => {
    const fs = createFileSystem();
    // v3.0.1 ns.write(path, data, mode) defaults mode to "a".
    fs.write("/data/ledger.json", "a");
    fs.write("/data/ledger.json", "b");
    expect(fs.read("/data/ledger.json")).toBe("ab");

    // Explicit "w" is the only overwrite path.
    fs.write("/data/ledger.json", "c", "w");
    expect(fs.read("/data/ledger.json")).toBe("c");
    fs.write("/data/ledger.json", "d", "a");
    expect(fs.read("/data/ledger.json")).toBe("cd");

    expect(fs.read("/data/missing.json")).toBe("");
    expect(fs.list()).toEqual(["/data/ledger.json"]);
  });

  it.each([
    "/etc/passwd",
    "ledger.json",
    "/data/ledger.txt",
    "/data/sub/ledger.json",
    "/data/../x.json",
    "/dataX/a.json",
  ])("write to %s throws and stores nothing", (path) => {
    const fs = createFileSystem();
    expect(() => fs.write(path, "x")).toThrow(ForbiddenWriteError);
    expect(fs.list()).toEqual([]);
  });

  it("rm always throws and is recorded, leaving the file intact", () => {
    const fs = createFileSystem();
    fs.write("/data/status.json", "{}");
    expect(() => fs.rm("/data/status.json")).toThrow(ForbiddenDeletionError);
    expect(fs.exists("/data/status.json")).toBe(true);
    expect(fs.deletionAttempts()).toEqual(["/data/status.json"]);
  });
});
