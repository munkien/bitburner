import { describe, expect, it } from "vitest";
import { createClock } from "../../packages/suite/src/testing/clock";
import {
  createFileSystem,
  ForbiddenDeletionError,
  ForbiddenWriteError,
} from "../../packages/suite/src/testing/fileSystem";
import { loadBn1Fixture, type FixtureKind } from "../../packages/suite/src/testing/fixtures";

const KINDS: FixtureKind[] = ["fresh", "fuzzedBalance", "crashLoop"];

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

  it("fresh save: hacking 1, $1000, 4 GB home, multipliers all 1", () => {
    const f = loadBn1Fixture("fresh");
    expect(f.player.hacking).toBe(1);
    expect(f.player.money).toBe(1000);
    expect(f.home.maxRam).toBe(4);
    expect(Object.values(f.player.multipliers).every((m) => m === 1)).toBe(true);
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
  it("round-trips /data/*.json and appends", () => {
    const fs = createFileSystem();
    fs.write("/data/ledger.json", "a");
    fs.write("/data/ledger.json", "b", "a");
    expect(fs.read("/data/ledger.json")).toBe("ab");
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
