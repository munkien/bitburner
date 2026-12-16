import { describe, expect, it } from "vitest";
import { runOrchestrator, writeStatus } from "../../packages/suite/src/orchestrator/loop";
import {
  LEDGER_CORRUPT_PATH,
  LEDGER_PATH,
  STATUS_PATH,
  createLedger,
  loadLedger,
  persistLedger,
} from "../../packages/suite/src/orchestrator/ledger";
import type { NsPort } from "../../packages/suite/src/orchestrator/ns";
import type { Status } from "../../packages/suite/src/orchestrator/types";
import {
  RESTART_ACK_PATH,
  RESTART_REQUEST_PATH,
  supervisorTick,
  type SupervisorNs,
} from "../../packages/suite/src/supervisor";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { createFileSystem, type HomeFileSystem } from "../../packages/suite/src/testing/fileSystem";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

/**
 * Regression guard for the in-game append bug: v3.0.1 `ns.write` defaults to
 * mode "a", so every overwrite site must pass "w" explicitly. A second write
 * without "w" concatenates JSON objects and makes the file unparseable.
 */

function fsWriter(fs: HomeFileSystem): Pick<NsPort, "write"> {
  return { write: (path, data, mode) => fs.write(path, data, mode) };
}

function fsIo(fs: HomeFileSystem): Pick<NsPort, "read" | "write"> {
  return {
    read: (path) => fs.read(path),
    write: (path, data, mode) => fs.write(path, data, mode),
  };
}

function status(updatedAt: number): Status {
  return {
    updatedAt,
    runId: "run-write-modes",
    phase: "money",
    target: "",
    hackingLevel: 1,
    money: 1_000,
    incomePerSec: 0,
    nextGoal: "observe",
    thresholds: { reserve: 1_000_000_000 },
    warnings: [],
    runState: "running",
  };
}

function assertSingleJsonObject(raw: string): Record<string, unknown> {
  // JSON.parse would reject concatenated objects. Re-serialising also proves
  // there is no trailing second document or partial append.
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  expect(raw).toBe(`${JSON.stringify(parsed, null, 2)}\n`);
  return parsed;
}

describe("ns.write overwrite sites (v3.0.1 append default)", () => {
  it("writeStatus overwrites so two ticks leave one parseable status object", () => {
    const fs = createFileSystem();

    expect(writeStatus(fsWriter(fs), status(1_000))).toBe(true);
    expect(writeStatus(fsWriter(fs), status(2_000))).toBe(true);

    const parsed = assertSingleJsonObject(fs.read(STATUS_PATH));
    expect(parsed.updatedAt).toBe(2_000);
  });

  it("persistLedger overwrites so two persists leave the latest parseable ledger", () => {
    const fs = createFileSystem();
    const first = createLedger("run-1", 1_000);
    const latest = {
      ...first,
      lastRunId: "run-2",
      milestones: [{ id: "daedalus_invited", at: 2_000 }],
    };

    expect(persistLedger(fsIo(fs), first)).toBe(true);
    expect(persistLedger(fsIo(fs), latest)).toBe(true);

    const parsed = assertSingleJsonObject(fs.read(LEDGER_PATH));
    expect(parsed).toEqual(latest);

    const loaded = loadLedger(fsIo(fs), { now: 3_000, runId: "run-3" });
    expect(loaded.corrupt).toBe(false);
    expect(loaded.ledger).toEqual(latest);
    expect(fs.exists(LEDGER_CORRUPT_PATH)).toBe(false);
  });

  it("quarantine overwrites a previous quarantine instead of appending to it", () => {
    const fs = createFileSystem();
    const firstCorrupt = '{"version":1,"lastRunId":"run-1"';
    const sentinel = "LEFTOVER-QUARANTINE-FROM-AN-EARLIER-RUN";
    fs.seed(LEDGER_CORRUPT_PATH, sentinel);
    fs.seed(LEDGER_PATH, firstCorrupt);

    const first = loadLedger(fsIo(fs), { now: 1_000, runId: "run-corrupt-1" });
    expect(first.corrupt).toBe(true);
    // Exactly the current raw payload: not "sentinel" + raw.
    expect(fs.read(LEDGER_CORRUPT_PATH)).toBe(firstCorrupt);
    expect(fs.read(LEDGER_CORRUPT_PATH)).not.toContain(sentinel);

    const secondCorrupt = "{ second: not json }";
    fs.seed(LEDGER_PATH, secondCorrupt);
    const second = loadLedger(fsIo(fs), { now: 2_000, runId: "run-corrupt-2" });
    expect(second.corrupt).toBe(true);
    // Exactly the latest raw payload: not the first payload appended to the second.
    expect(fs.read(LEDGER_CORRUPT_PATH)).toBe(secondCorrupt);
    expect(fs.read(LEDGER_CORRUPT_PATH)).not.toContain("run-1");
  });

  it("supervisor ack writes overwrite, so repeated restarts leave one parseable ack", () => {
    const fs = createFileSystem();
    const ns: SupervisorNs = {
      read: (path) => fs.read(path),
      write: (path, data, mode) => fs.write(path, data, mode),
      fileExists: (path) => fs.exists(path),
      sleep: async () => undefined,
      tprint: () => undefined,
      exec: () => 42,
      kill: () => true,
      isRunning: () => false,
    };

    fs.seed(
      RESTART_REQUEST_PATH,
      JSON.stringify({ runId: "run-1", hash: "abc", files: ["/main.ts"] }),
    );
    expect(supervisorTick(ns, 10)).toBe(true);

    fs.seed(
      RESTART_REQUEST_PATH,
      JSON.stringify({ runId: "run-2", hash: "def", files: ["/main.ts"] }),
    );
    expect(supervisorTick(ns, 20)).toBe(true);

    const raw = fs.read(RESTART_ACK_PATH);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed).toMatchObject({ runId: "run-2", hash: "def", restartedAt: 20 });
    // The supervisor writes compact JSON without a trailing newline.
    expect(raw).toBe(JSON.stringify(parsed, null, 2));
  });

  it("a multi-tick orchestrator run leaves a small, single-document status file", async () => {
    const fixture = loadBn1Fixture("fresh");
    const fake = createFakeNs({ fixture, scriptRam: {} });

    const result = await runOrchestrator({
      ns: fake.ns,
      config: fixture.config,
      runId: "run-write-modes",
      now: () => 1_000,
      maxTicks: 3,
      // Keep the test on the file-write path; the fake batch executor awaits
      // simulated hack completion otherwise.
      batchLauncher: () => ({ launched: 1 }),
    });

    expect(result.ticks).toBe(3);

    const raw = fake.fs.read(STATUS_PATH);
    const parsed = assertSingleJsonObject(raw);
    expect(parsed).toMatchObject({ runId: "run-write-modes", updatedAt: 1_000 });
    // Five appended pretty objects would be far larger and unparseable.
    expect(raw.length).toBeLessThan(20_000);

    const ledger = JSON.parse(fake.fs.read(LEDGER_PATH)) as Record<string, unknown>;
    expect(ledger.lastRunId).toBe("run-write-modes");
  });
});
