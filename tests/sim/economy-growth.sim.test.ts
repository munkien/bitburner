import { describe, expect, it } from "vitest";
import { createBatchLauncher } from "../../packages/suite/src/economy/batch";
import { GROW_WORKER, HACK_WORKER, WEAKEN_WORKER } from "../../packages/suite/src/economy/workers";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import { createClock } from "../../packages/suite/src/testing/clock";
import {
  createFakeNs,
  type FakeNsHandle,
  type FakeProcess,
} from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

const TICK_MS = 5_000;
const TICKS = 1_000;
const WINDOW = 500;

const SCRIPT_RAM = {
  [HACK_WORKER]: 1.75,
  [GROW_WORKER]: 1.75,
  [WEAKEN_WORKER]: 1.75,
} as const;

/**
 * Runs one worker for the simulated game. The real game charges the script's
 * thread count automatically; the fake takes it explicitly, so the runner
 * passes `proc.threads` and releases the process when the action resolves.
 */
function runnerFor(fake: FakeNsHandle) {
  return (proc: FakeProcess): void => {
    const target = String(proc.args[0]);
    const additionalMsec = Number(proc.args[1]);
    let action: Promise<number>;
    switch (proc.filename) {
      case HACK_WORKER:
        action = fake.ns.hack(target, { threads: proc.threads, additionalMsec });
        break;
      case GROW_WORKER:
        action = fake.ns.grow(target, { threads: proc.threads, additionalMsec });
        break;
      case WEAKEN_WORKER:
        action = fake.ns.weaken(target, { threads: proc.threads, additionalMsec });
        break;
      default:
        throw new Error(`simulation: unknown worker ${proc.filename}`);
    }
    void action.then(
      () => {
        fake.ns.kill(proc.pid);
      },
      () => {
        fake.ns.kill(proc.pid);
      },
    );
  };
}

describe("economy simulation (sim)", () => {
  it("grows player money over a 1000-tick run and keeps the last 500 ticks monotone", async () => {
    const fixture = loadBn1Fixture("fresh");
    // A mature home server isolates the economy from the early-game RAM wall.
    fixture.home.maxRam = 128;
    const clock = createClock(0);

    let fake!: FakeNsHandle;
    fake = createFakeNs({
      fixture,
      clock,
      scriptRam: { ...SCRIPT_RAM },
      onExec: (proc) => runnerFor(fake)(proc),
    });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    // Batching starts from a grown target; the launcher refuses to plan against
    // a server whose low money would force an over-tolerance grow thread count.
    fake.mutate.setServer("n00dles", { money: 1_750_000 });

    const launcher = createBatchLauncher(fake.ns, fixture.config);
    const money: number[] = [];
    let launches = 0;

    for (let tick = 0; tick < TICKS; tick += 1) {
      const observation = observe(fake.ns, { now: clock.now(), tick });
      const outcome = await launcher(
        { target: "n00dles", phase: "money", reason: "simulation" },
        { ns: fake.ns, config: fixture.config, observation, now: clock.now() },
      );
      launches += outcome.launched;
      await clock.advance(TICK_MS);
      money.push(fake.ns.getPlayer().money);
    }

    expect(launches).toBeGreaterThan(0);
    expect(money).toHaveLength(TICKS);
    expect(money.at(-1)!).toBeGreaterThan(money[0]!);

    for (let index = 1; index < money.length; index += 1) {
      expect(money[index]!, `tick ${index}`).toBeGreaterThanOrEqual(money[index - 1]!);
    }

    const window = money.slice(-WINDOW);
    expect(window.at(-1)!).toBeGreaterThan(window[0]!);
    const increases = window.slice(1).filter((value, index) => value > window[index]!).length;
    expect(increases).toBeGreaterThan(0);
  });

  it("leaves no worker running past its action and keeps security at the minimum", async () => {
    const fixture = loadBn1Fixture("fresh");
    fixture.home.maxRam = 128;
    const clock = createClock(0);
    let fake!: FakeNsHandle;
    fake = createFakeNs({
      fixture,
      clock,
      scriptRam: { ...SCRIPT_RAM },
      onExec: (proc) => runnerFor(fake)(proc),
    });
    for (const script of [HACK_WORKER, GROW_WORKER, WEAKEN_WORKER]) {
      fake.fs.seed(script, `// ${script}`);
    }
    fake.ns.nuke("n00dles");
    fake.mutate.setServer("n00dles", { money: 1_750_000 });
    const launcher = createBatchLauncher(fake.ns, fixture.config);

    for (let tick = 0; tick < 200; tick += 1) {
      const observation = observe(fake.ns, { now: clock.now(), tick });
      launcher(
        { target: "n00dles", phase: "money", reason: "simulation" },
        { ns: fake.ns, config: fixture.config, observation, now: clock.now() },
      );
      await clock.advance(TICK_MS);
      // Let the last batch of this tick finish before checking.
      await clock.advance(300_000);
    }

    expect(fake.inspect().procs).toEqual([]);
    const n00dles = fake.inspect().servers.find((server) => server.hostname === "n00dles")!;
    expect(n00dles.security).toBeCloseTo(1, 9);
  });
});
