import { describe, expect, it } from "vitest";
import {
  FRESH_WORKER_SCRIPT,
  ORCHESTRATOR_SUPERVISOR_SCRIPT,
  main,
  routeBootstrap,
  type RouterNs,
} from "../../packages/suite/src/main";
import { chooseBootstrap } from "../../packages/suite/src/bootstrap/router";

const PRESENT = {
  supervisorPresent: true,
  workerPresent: true,
  freshPresent: true,
};

describe("main.ts bootstrap router", () => {
  it("chooses the fresh 4 GB economy worker when the full stack does not fit", () => {
    const plan = chooseBootstrap({
      homeMaxRam: 4,
      supervisorRam: 3.7,
      workerRam: 1_418.7,
      ...PRESENT,
    });
    expect(plan.target).toBe(FRESH_WORKER_SCRIPT);
    expect(plan.reason).toMatch(/cannot hold/i);
  });

  it("chooses the supervisor when home RAM holds supervisor plus orchestrator worker", () => {
    const plan = chooseBootstrap({
      homeMaxRam: 2_048,
      supervisorRam: 3.7,
      workerRam: 1_418.7,
      ...PRESENT,
    });
    expect(plan.target).toBe(ORCHESTRATOR_SUPERVISOR_SCRIPT);
    expect(plan.reason).toMatch(/home RAM 2048 GB covers/i);
  });

  it("does not mistake a missing supervisor or worker for a fitting full stack", () => {
    expect(
      chooseBootstrap({
        homeMaxRam: 4_096,
        supervisorRam: 3.7,
        workerRam: 1_418.7,
        supervisorPresent: false,
        workerPresent: true,
        freshPresent: true,
      }).target,
    ).toBe(FRESH_WORKER_SCRIPT);
    expect(
      chooseBootstrap({
        homeMaxRam: 4_096,
        supervisorRam: 3.7,
        workerRam: 1_418.7,
        supervisorPresent: true,
        workerPresent: false,
        freshPresent: true,
      }).target,
    ).toBe(FRESH_WORKER_SCRIPT);
  });

  it("reports missing scripts instead of spawning a known-missing fresh worker", async () => {
    const plan = chooseBootstrap({
      homeMaxRam: 4,
      supervisorRam: 3.7,
      workerRam: 1_418.7,
      supervisorPresent: false,
      workerPresent: false,
      freshPresent: false,
    });
    expect(plan.target).toBe("");
    expect(plan.reason).toMatch(/missing bootstrap scripts/i);

    const spawned: string[] = [];
    const printed: string[] = [];
    const ns: RouterNs = {
      getServerMaxRam: () => 4,
      getScriptRam: () => 3.7,
      fileExists: () => false,
      spawn: (script) => {
        spawned.push(script);
      },
      tprint: (...args) => {
        printed.push(args.map(String).join(" "));
      },
    };
    await main(ns);
    expect(spawned).toEqual([]);
    expect(printed.join(" ")).toMatch(/missing bootstrap scripts/i);
  });

  it("routes through the game RAM reads and spawns the selected script", async () => {
    function routerNs(homeMaxRam: number) {
      const spawned: { script: string; threads: number | undefined }[] = [];
      const printed: string[] = [];
      const ns: RouterNs = {
        getServerMaxRam: () => homeMaxRam,
        getScriptRam: (script) =>
          script === ORCHESTRATOR_SUPERVISOR_SCRIPT
            ? 3.7
            : script === "orchestrator/worker.ts"
              ? 1_418.7
              : 3.8,
        fileExists: () => true,
        spawn: (script, threads) => {
          spawned.push({ script, threads: typeof threads === "number" ? threads : undefined });
        },
        tprint: (...args) => {
          printed.push(args.map(String).join(" "));
        },
      };
      return { ns, spawned, printed };
    }

    const fresh = routerNs(4);
    expect(routeBootstrap(fresh.ns).target).toBe(FRESH_WORKER_SCRIPT);
    await main(fresh.ns);
    expect(fresh.spawned).toEqual([{ script: FRESH_WORKER_SCRIPT, threads: 1 }]);
    expect(fresh.printed.join(" ")).toContain(FRESH_WORKER_SCRIPT);

    const full = routerNs(2_048);
    expect(routeBootstrap(full.ns).target).toBe(ORCHESTRATOR_SUPERVISOR_SCRIPT);
    await main(full.ns);
    expect(full.spawned).toEqual([{ script: ORCHESTRATOR_SUPERVISOR_SCRIPT, threads: 1 }]);
    expect(full.printed.join(" ")).toContain(ORCHESTRATOR_SUPERVISOR_SCRIPT);
  });

  it("treats missing or unreadable script RAM as not fitting the full stack", () => {
    const ns: RouterNs = {
      getServerMaxRam: () => 4_096,
      getScriptRam: () => {
        throw new Error("missing script");
      },
      fileExists: () => true,
      spawn: () => undefined,
      tprint: () => undefined,
    };
    expect(routeBootstrap(ns).target).toBe(FRESH_WORKER_SCRIPT);
  });
});
