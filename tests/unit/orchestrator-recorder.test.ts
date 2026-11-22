import { describe, expect, it } from "vitest";
import type { ActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { runOrchestrator } from "../../packages/suite/src/orchestrator/loop";
import {
  CURRENT_RECORD_PATH,
  createRecorder,
  summaryPath,
  type Recorder,
  type RecorderEntry,
  type RunSummaryInput,
} from "../../packages/suite/src/orchestrator/recorder";
import type { OrchestratorEvent } from "../../packages/suite/src/orchestrator/types";
import { createFileSystem } from "../../packages/suite/src/testing/fileSystem";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { INSTALLED_30 } from "./orchestrator-fixtures";

function entry(tick: number): RecorderEntry {
  return {
    tick,
    phase: "money",
    decision: "batch",
    action: "exec",
    outcome: "ok",
    money: 1_000 + tick,
    hacking: 1,
    homeRam: 8,
  };
}

function summary(overrides: Partial<RunSummaryInput> = {}): RunSummaryInput {
  return {
    startedAt: 0,
    endedAt: 1,
    bitnode: "1",
    phaseReached: "money",
    augmentationsInstalled: [],
    daedalusInvited: false,
    peakIncomePerSec: 0,
    crashes: 0,
    ticks: 0,
    ...overrides,
  };
}

function parsedLines(fake: FakeNsHandle, path: string): Record<string, unknown>[] {
  return fake.fs
    .read(path)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("run recorder", () => {
  it("writes one cap marker at maxLines, then stops, without deleting anything", () => {
    const fs = createFileSystem();
    const paths: string[] = [];
    const recorder = createRecorder(
      {
        write: (path, data, mode) => {
          paths.push(path);
          fs.write(path, data, mode);
        },
      },
      { runId: "cap-run", maxLines: 3, now: () => 0 },
    );

    for (let tick = 0; tick < 10; tick += 1) {
      recorder.record(entry(tick));
    }

    const lines = fs.read(CURRENT_RECORD_PATH).trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[2]!)).toEqual({ event: "record_cap_reached" });
    expect(JSON.parse(lines[0]!).tick).toBe(0);
    expect(JSON.parse(lines[1]!).tick).toBe(1);
    expect(recorder.capped).toBe(true);

    recorder.record(entry(10));
    expect(fs.read(CURRENT_RECORD_PATH).trimEnd().split("\n")).toHaveLength(3);

    // No rotation target and, above all, no deletion API was touched.
    expect(new Set(paths)).toEqual(new Set([CURRENT_RECORD_PATH]));
    expect(fs.deletionAttempts()).toEqual([]);
  });

  it("warns once and disables recording when an append fails", () => {
    let appends = 0;
    const recorder = createRecorder(
      {
        write: (_path, _data, mode) => {
          if (mode === "a") {
            appends += 1;
            throw new Error("simulated disk full");
          }
        },
      },
      { runId: "fail-run", maxLines: 100, now: () => 0 },
    );

    expect(() => recorder.record(entry(0))).not.toThrow();
    expect(recorder.warnings).toHaveLength(1);
    expect(recorder.warnings[0]).toMatch(/append/i);
    expect(recorder.capped).toBe(false);

    recorder.record(entry(1));
    expect(recorder.warnings).toHaveLength(1);
    expect(appends).toBe(1);
  });

  it("overwrites the per-run summary file on every write", () => {
    const fs = createFileSystem();
    const recorder = createRecorder(
      { write: (path, data, mode) => fs.write(path, data, mode) },
      { runId: "summary-run", maxLines: 100, now: () => 5 },
    );

    expect(recorder.writeSummary(summary())).toBe(true);
    expect(recorder.writeSummary(summary({ endedAt: 9, phaseReached: "rep", ticks: 3 }))).toBe(
      true,
    );

    const onDisk = JSON.parse(fs.read(summaryPath("summary-run"))) as Record<string, unknown>;
    expect(onDisk).toMatchObject({
      runId: "summary-run",
      endedAt: 9,
      phaseReached: "rep",
      ticks: 3,
    });
    expect(fs.read(summaryPath("summary-run"))).not.toContain('"endedAt":1');
  });
});

describe("orchestrator recorder wiring", () => {
  it("records one entry per tick and writes a summary for a short run", async () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const recorder = createRecorder(fake.ns, {
      runId: "run-rec",
      maxLines: fixture.config.logging.maxLines,
      now: () => 1_000,
    });

    const result = await runOrchestrator({
      ns: fake.ns,
      config: fixture.config,
      runId: "run-rec",
      now: () => 1_000,
      maxTicks: 2,
      batchLauncher: () => ({ launched: 1 }),
      recorder,
    });

    expect(result.ticks).toBe(2);
    expect(recorder.warnings).toEqual([]);

    const entries = parsedLines(fake, CURRENT_RECORD_PATH).filter(
      (line) => line.event === undefined,
    );
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      tick: 0,
      phase: "money",
      decision: "root",
      action: "nuke",
      outcome: "ok",
      money: 1_000,
      hacking: 1,
      homeRam: 4,
      target: "foodnstuff",
    });
    expect(entries[1]).toMatchObject({ tick: 1, phase: "money" });

    const onDisk = JSON.parse(fake.fs.read(summaryPath("run-rec"))) as Record<string, unknown>;
    expect(onDisk).toMatchObject({
      runId: "run-rec",
      startedAt: 1_000,
      endedAt: 1_000,
      bitnode: "1",
      phaseReached: "money",
      augmentationsInstalled: [],
      daedalusInvited: false,
      crashes: 0,
      ticks: 2,
    });
  });

  it("writes no run files when no recorder is supplied", async () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });

    await runOrchestrator({
      ns: fake.ns,
      config: fixture.config,
      runId: "run-plain",
      now: () => 1_000,
      maxTicks: 2,
      batchLauncher: () => ({ launched: 1 }),
    });

    expect(fake.fs.exists(CURRENT_RECORD_PATH)).toBe(false);
    expect(fake.fs.exists(summaryPath("run-plain"))).toBe(false);
    expect(fake.fs.list().some((path) => path.startsWith("/data/runs/"))).toBe(false);
  });

  it("does not let a throwing recorder abort a tick", async () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const broken: Recorder = {
      record() {
        throw new Error("recorder exploded");
      },
      writeSummary() {
        throw new Error("summary exploded");
      },
      get capped() {
        return false;
      },
      get warnings() {
        return [];
      },
    };

    const result = await runOrchestrator({
      ns: fake.ns,
      config: fixture.config,
      runId: "run-broken-recorder",
      now: () => 1_000,
      maxTicks: 2,
      batchLauncher: () => ({ launched: 1 }),
      recorder: broken,
    });

    expect(result.ticks).toBe(2);
    expect(result.stoppedBecause).toBe("maxTicks");
  });

  it("rewrites the summary on phase change and on augmentation install", async () => {
    const fixture = loadBn1Fixture("sf4");
    const fake = createFakeNs({ fixture, scriptRam: {} });
    const inner = createRecorder(fake.ns, {
      runId: "run-rewrite",
      maxLines: fixture.config.logging.maxLines,
      now: () => 1_000,
    });
    const summaries: RunSummaryInput[] = [];
    const recorder: Recorder = {
      record: (item) => inner.record(item),
      writeSummary: (item) => {
        summaries.push(item);
        return inner.writeSummary(item);
      },
      get capped() {
        return inner.capped;
      },
      get warnings() {
        return inner.warnings;
      },
    };

    let executions = 0;
    const executor: ActionExecutor = {
      async execute(_decision, context) {
        executions += 1;
        if (executions === 1) {
          // Make the next observe/decide cycle enter the redpill phase.
          fake.mutate.setInstalled(INSTALLED_30);
          fake.mutate.setFaction("Daedalus", { invited: true, member: true, rep: 2_500_000 });
          fake.ns.singularity.purchaseAugmentation("Daedalus", "The Red Pill");
          const events: OrchestratorEvent[] = [
            { type: "augmentationInstalled", names: ["Buffer Overflow"], at: context.now },
          ];
          return { ledger: context.ledger, results: [], warnings: [], events };
        }
        return { ledger: context.ledger, results: [], warnings: [], events: [] };
      },
    };

    await runOrchestrator({
      ns: fake.ns,
      config: fixture.config,
      runId: "run-rewrite",
      now: () => 1_000,
      maxTicks: 2,
      executor,
      recorder,
    });

    expect(summaries.map((item) => [item.phaseReached, item.ticks])).toEqual([
      ["money", 0],
      ["money", 1],
      ["redpill", 2],
      ["redpill", 2],
    ]);
    expect(inner.warnings).toEqual([]);
    const onDisk = JSON.parse(fake.fs.read(summaryPath("run-rewrite"))) as Record<string, unknown>;
    expect(onDisk.phaseReached).toBe("redpill");
  });
});
