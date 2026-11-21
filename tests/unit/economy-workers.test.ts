import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns";
import { main as grow } from "../../packages/suite/src/economy/workers/grow";
import { main as hack } from "../../packages/suite/src/economy/workers/hack";
import { main as weaken } from "../../packages/suite/src/economy/workers/weaken";
import { createClock } from "../../packages/suite/src/testing/clock";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

function setup(args: readonly unknown[] = []) {
  const fake = createFakeNs({
    fixture: loadBn1Fixture("fresh"),
    clock: createClock(0),
    scriptRam: { "hack.ts": 1.75, "grow.ts": 1.75, "weaken.ts": 1.75 },
    args,
  });
  fake.ns.nuke("n00dles");
  return fake;
}

function source(file: string): string {
  return readFileSync(
    new URL(`../../packages/suite/src/economy/workers/${file}`, import.meta.url),
    "utf8",
  );
}

describe("economy workers", () => {
  it("hack worker performs exactly one hack after the supplied additionalMsec", async () => {
    const fake = setup(["n00dles", 1_000]);
    const ns = fake.ns as unknown as NsPort;
    fake.mutate.setHacking(50);
    const before = ns.getPlayer().money;
    const duration = ns.getHackTime("n00dles");
    const pending = hack(ns);

    await fake.clock.advance(duration + 999);
    expect(ns.getPlayer().money).toBe(before);
    await fake.clock.advance(1);
    await pending;
    expect(ns.getPlayer().money).toBeGreaterThan(before);
    expect(fake.calls.filter((call) => call.method === "hack")).toHaveLength(1);
    expect(fake.calls.find((call) => call.method === "hack")?.args).toEqual([
      "n00dles",
      { additionalMsec: 1_000 },
    ]);
  });

  it("grow worker performs exactly one grow after the supplied additionalMsec", async () => {
    const fake = setup(["n00dles", 700]);
    const ns = fake.ns as unknown as NsPort;
    const before = ns.getServer("n00dles").moneyAvailable;
    const duration = ns.getGrowTime("n00dles");
    const delay = 700;
    const pending = grow(ns);

    await fake.clock.advance(duration + delay - 1);
    expect(ns.getServer("n00dles").moneyAvailable).toBe(before);
    await fake.clock.advance(1);
    await pending;
    expect(ns.getServer("n00dles").moneyAvailable).toBeGreaterThan(before);
    const calls = fake.calls.filter((call) => call.method === "grow");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toEqual(["n00dles", { additionalMsec: delay }]);
  });

  it("weaken worker performs exactly one weaken after the supplied additionalMsec", async () => {
    const fake = setup(["n00dles", 900]);
    const ns = fake.ns as unknown as NsPort;
    fake.mutate.setServer("n00dles", { security: 5 });
    const before = ns.getServer("n00dles").hackDifficulty;
    const duration = ns.getWeakenTime("n00dles");
    const delay = 900;
    const pending = weaken(ns);

    await fake.clock.advance(duration + delay - 1);
    expect(ns.getServer("n00dles").hackDifficulty).toBe(before);
    await fake.clock.advance(1);
    await pending;
    expect(ns.getServer("n00dles").hackDifficulty).toBeCloseTo(before - 0.05, 9);
    const calls = fake.calls.filter((call) => call.method === "weaken");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toEqual(["n00dles", { additionalMsec: delay }]);
  });

  it("workers contain no analysis calls; sizing belongs to the controller", () => {
    for (const [file, action] of [
      ["hack.ts", "ns.hack("],
      ["grow.ts", "ns.grow("],
      ["weaken.ts", "ns.weaken("],
    ] as const) {
      const text = source(file);
      expect(text).not.toMatch(/Analyze|getHackTime|getGrowTime|getWeakenTime/);
      expect(text.split(action)).toHaveLength(2);
    }
  });
});

describe("worker argument guard", () => {
  it("refuses to run with no arguments instead of defaulting to home", async () => {
    const fake = setup();
    const ns = fake.ns as unknown as NsPort;

    await hack(ns);
    await grow(ns);
    await weaken(ns);

    expect(fake.calls.filter((call) => ["hack", "grow", "weaken"].includes(call.method))).toEqual(
      [],
    );
  });

  it("refuses an explicit home target", async () => {
    const fake = setup(["home", 0]);
    const ns = fake.ns as unknown as NsPort;

    await hack(ns);

    expect(fake.calls.filter((call) => call.method === "hack")).toEqual([]);
  });
});
