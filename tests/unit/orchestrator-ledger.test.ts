import { describe, expect, it } from "vitest";
import {
  LEDGER_CORRUPT_PATH,
  LEDGER_PATH,
  LedgerBackupError,
  createLedger,
  currentCyclePurchases,
  isLedger,
  loadLedger,
  persistLedger,
  recordAugmentationInstall,
  recordAugmentationPurchase,
  recordDonationRefusal,
  clearDonationRefusal,
  donationRefusalFor,
  isDonationRefused,
  recordMilestone,
} from "../../packages/suite/src/orchestrator/ledger";
import type { LedgerIo } from "../../packages/suite/src/orchestrator/ns";

function memoryIo(): LedgerIo & { files: Map<string, string>; writes: string[] } {
  const files = new Map<string, string>();
  const writes: string[] = [];
  return {
    files,
    writes,
    read: (path) => files.get(path) ?? "",
    write(path, data, mode = "a") {
      writes.push(path);
      // Faithful to v3.0.1 `ns.write`: the default is append, so a lost "w"
      // must surface here rather than in the game.
      files.set(path, mode === "a" ? (files.get(path) ?? "") + data : data);
    },
  };
}

describe("orchestrator ledger", () => {
  it("creates a ledger on first load and persists it", () => {
    const io = memoryIo();
    const result = loadLedger(io, { now: 5_000, runId: "run-1" });
    expect(result.corrupt).toBe(false);
    expect(result.warnings).toContain("ledger: created");
    expect(result.ledger.lastRunId).toBe("run-1");
    expect(result.ledger.bitnodes["1"]).toEqual({
      status: "in_progress",
      startedAt: 5_000,
      completedAt: null,
    });
    expect(JSON.parse(io.files.get(LEDGER_PATH) ?? "")).toEqual(result.ledger);
  });

  it("preserves unknown fields across writes", () => {
    const io = memoryIo();
    const stored = {
      ...createLedger("run-1", 1),
      futureFeature: { level: 7 },
    };
    io.files.set(LEDGER_PATH, JSON.stringify(stored));
    const loaded = loadLedger(io, { now: 2, runId: "run-2" });
    expect(loaded.corrupt).toBe(false);
    const updated = recordMilestone(loaded.ledger, "daedalus_invited", 9);
    expect(persistLedger(io, updated)).toBe(true);
    const reread = JSON.parse(io.files.get(LEDGER_PATH) ?? "") as Record<string, unknown>;
    expect(reread.futureFeature).toEqual({ level: 7 });
    expect(reread.milestones).toEqual([{ id: "daedalus_invited", at: 9 }]);
  });

  it("quarantines a corrupt ledger and recreates a valid one without deleting anything", () => {
    const io = memoryIo();
    const corrupt = "{ this is not json";
    io.files.set(LEDGER_PATH, corrupt);

    const result = loadLedger(io, { now: 10, runId: "run-2" });

    expect(result.corrupt).toBe(true);
    expect(result.warnings.join(" ")).toMatch(/quarantined/i);
    expect(io.files.get(LEDGER_CORRUPT_PATH)).toBe(corrupt);
    const recreated = JSON.parse(io.files.get(LEDGER_PATH) ?? "");
    expect(recreated.lastRunId).toBe("run-2");
    expect(recreated.version).toBe(1);
    expect(result.ledger).toEqual(recreated);
  });

  it("refuses to overwrite a corrupt ledger when the quarantine copy fails", () => {
    const writes: string[] = [];
    const io: LedgerIo = {
      read: () => "not-json",
      write(path) {
        writes.push(path);
        if (path === LEDGER_CORRUPT_PATH) {
          throw new Error("no space");
        }
      },
    };
    expect(() => loadLedger(io, { now: 1, runId: "run" })).toThrow(LedgerBackupError);
    expect(writes).toEqual([LEDGER_CORRUPT_PATH]);
  });

  it("returns false when a ledger write fails", () => {
    const io: LedgerIo = {
      read: () => "",
      write: () => {
        throw new Error("disk full");
      },
    };
    expect(persistLedger(io, createLedger("run", 1))).toBe(false);
  });

  it("records purchases before install and understands the current cycle", () => {
    const ledger = createLedger("run", 0);
    const purchased = recordAugmentationPurchase(ledger, "Gen I", "CyberSec", 10);
    expect(purchased.augmentations).toEqual([
      { name: "Gen I", faction: "CyberSec", installedAt: null, purchasedAt: 10 },
    ]);
    expect(currentCyclePurchases(purchased).map((a) => a.name)).toEqual(["Gen I"]);

    const installed = recordAugmentationInstall(purchased, ["Gen I"], 20);
    expect(installed.augmentations[0]?.installedAt).toBe(20);
    expect(installed.lastInstallAt).toBe(20);
    expect(currentCyclePurchases(installed)).toEqual([]);

    const nextCycle = recordAugmentationPurchase(installed, "Gen II", "CyberSec", 30);
    expect(currentCyclePurchases(nextCycle).map((a) => a.name)).toEqual(["Gen II"]);
  });

  it("reconciles an augmentation observed in the game but missing from the ledger", () => {
    const ledger = createLedger("run", 0);
    const installed = recordAugmentationInstall(ledger, ["Gen I"], 20);
    expect(installed.augmentations).toEqual([
      { name: "Gen I", faction: "unknown", installedAt: 20, purchasedAt: 20 },
    ]);
  });

  it("records structured donation refusals, refreshes them in place and clears them", () => {
    const base = createLedger("run", 0);
    const input = {
      faction: "CyberSec",
      node: 1,
      at: 100,
      isMember: true,
      favor: 0,
      favorRequired: 150,
      money: 20_000_000_000,
      amount: 10_000_000_000,
    };
    const refused = recordDonationRefusal(base, input);
    expect(refused.donationRefusals).toEqual([
      { ...input, kind: "state", reason: "favor" },
    ]);
    expect(isLedger(JSON.parse(JSON.stringify(refused)))).toBe(true);
    expect(isDonationRefused(refused, "CyberSec", 1)).toBe(true);
    expect(isDonationRefused(refused, "CyberSec", 6)).toBe(false);

    const refreshed = recordDonationRefusal(refused, { ...input, at: 200, favor: 200, money: 1 });
    expect(refreshed.donationRefusals).toHaveLength(1);
    expect(donationRefusalFor(refreshed, "CyberSec", 1)).toMatchObject({
      at: 200,
      reason: "money",
    });

    const cleared = clearDonationRefusal(refreshed, "CyberSec", 1);
    expect(cleared.donationRefusals).toEqual([]);
    expect(isDonationRefused(cleared, "CyberSec", 1)).toBe(false);
  });

  it("accepts legacy string refusals as retryable and rejects malformed entries", () => {
    const legacy = {
      ...createLedger("run", 0),
      donationRefusals: ["1:CyberSec"],
    };
    expect(isLedger(legacy)).toBe(true);
    expect(donationRefusalFor(legacy, "CyberSec", 1)).toMatchObject({
      kind: "state",
      reason: "legacy",
      at: 0,
    });
    expect(isLedger({ ...legacy, donationRefusals: [{ faction: "CyberSec" }] })).toBe(false);
    const entry = {
      faction: "CyberSec",
      node: 1,
      kind: "state",
      reason: "favor",
      at: 0,
      isMember: true,
      favor: 0,
      favorRequired: 150,
      money: 0,
      amount: 0,
    };
    expect(isLedger({ ...legacy, donationRefusals: [entry] })).toBe(true);
    expect(
      isLedger({
        ...legacy,
        donationRefusals: [
          {
            ...entry,
            reason: "unknown",
          },
        ],
      }),
    ).toBe(true);
    expect(
      isLedger({
        ...legacy,
        donationRefusals: [
          {
            ...entry,
            reason: "unknown2",
          },
        ],
      }),
    ).toBe(false);
    expect(
      isLedger({
        ...legacy,
        donationRefusals: [
          {
            ...entry,
            reason: "permanent",
          },
        ],
      }),
    ).toBe(false);
  });
});
