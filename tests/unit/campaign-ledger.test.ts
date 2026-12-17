/**
 * K7 gate: campaign ledger across all twelve BitNodes, completion routing to
 * the next node, and active-node completion checks in the orchestrator.
 */
import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_SEQUENCE,
  campaignProgress,
  completeCampaignBitnode,
  isCampaignComplete,
  nextCampaignBitnode,
} from "../../packages/suite/src/campaign/index.ts";
import {
  WORLD_DAEMON,
  WORLD_DAEMON_HACKING_FLOOR,
  completeBitnode,
  destroyWorldDaemon,
} from "../../packages/suite/src/completion/worldDaemon.ts";
import { observe } from "../../packages/suite/src/orchestrator/observe.ts";
import { decide } from "../../packages/suite/src/orchestrator/decide.ts";
import {
  LEDGER_PATH,
  createLedger,
  isBitnodeComplete,
  loadLedger,
  persistLedger,
} from "../../packages/suite/src/orchestrator/ledger.ts";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs.ts";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures.ts";
import { bitNodeProfile, selectBitNodeStrategy } from "../../packages/suite/src/campaign/index.ts";
import { makeConfig, makeObservation, makeServer } from "./orchestrator-fixtures.ts";

describe("K7 campaign ledger", () => {
  it("marks all twelve BitNodes complete in sequence and passes the campaign gate", () => {
    let ledger = createLedger("campaign", 0);
    for (const node of CAMPAIGN_SEQUENCE) {
      expect(isBitnodeComplete(ledger, String(node))).toBe(false);
      ledger = completeCampaignBitnode(ledger, node, node * 1_000);
      expect(isBitnodeComplete(ledger, String(node))).toBe(true);
    }
    const progress = campaignProgress(ledger);
    expect(progress.completed).toEqual([...CAMPAIGN_SEQUENCE]);
    expect(progress.remaining).toEqual([]);
    expect(progress.complete).toBe(true);
    expect(isCampaignComplete(ledger)).toBe(true);
  });

  it("opens the next node in progress on completion but never resets a completed one", () => {
    const ledger = createLedger("campaign", 0);
    const completed = completeBitnode(ledger, 1_000, 1, [1, 2, 3]);
    expect(completed.bitnodes["1"]).toMatchObject({ status: "complete", completedAt: 1_000 });
    expect(completed.bitnodes["2"]).toMatchObject({ status: "in_progress", startedAt: 1_000 });
    expect(nextCampaignBitnode(1, [1, 2, 3])).toBe(2);
    expect(nextCampaignBitnode(3, [1, 2, 3])).toBe(1);
  });

  it("persists and reloads a completed twelve-node campaign ledger", () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    let ledger = createLedger("campaign", 0);
    for (const node of CAMPAIGN_SEQUENCE) {
      ledger = completeCampaignBitnode(ledger, node, node * 1_000);
    }
    expect(persistLedger(fake.ns, ledger)).toBe(true);
    expect(JSON.parse(fake.fs.read(LEDGER_PATH))).toEqual(ledger);
    const loaded = loadLedger(fake.ns, { now: 20_000, runId: "next" });
    expect(loaded.corrupt).toBe(false);
    expect(isCampaignComplete(loaded.ledger)).toBe(true);
  });

  it("autoAdvance=false marks only the completed node", () => {
    const ledger = createLedger("campaign", 0);
    const completed = completeBitnode(ledger, 1_000, 1, [1, 2], false);
    expect(completed.bitnodes["1"]?.status).toBe("complete");
    expect(completed.bitnodes["2"]).toBeUndefined();
  });
});

describe("campaign completion routing to the next BitNode", () => {
  it("calls destroyW0r1dD43m0n with the next node in the campaign sequence", async () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    fake.mutate.setSleeveWorld({ bitNode: 2 });
    fake.mutate.setHacking(WORLD_DAEMON_HACKING_FLOOR);
    fake.mutate.setInstalled(["The Red Pill"]);
    const base = loadBn1Fixture("sf4");
    for (const server of base.servers) {
      fake.mutate.setServer(server.hostname, { hasAdminRights: true });
    }
    fake.mutate.setServer(WORLD_DAEMON, { hasAdminRights: true });
    const observation = observe(fake.ns);
    expect(observation.bitnode?.node).toBe(2);
    const ledger = createLedger("run", 0);
    const outcome = await destroyWorldDaemon(WORLD_DAEMON, {
      ns: fake.ns,
      observation,
      now: 1_000,
      sequence: [1, 2, 3],
      commit: () => ({ ledger: completeBitnode(ledger, 1_000, 2, [1, 2, 3]), ok: true }),
    });
    expect(outcome.destroyed).toBe(true);
    expect(fake.calls).toContainEqual({
      method: "singularity.destroyW0r1dD43m0n",
      args: [3, "main.ts"],
    });
  });
});

describe("campaign current-node routing", () => {
  it("does not treat BN2 as complete when the ledger only completed BN1", () => {
    const fake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    fake.mutate.setSleeveWorld({ bitNode: 2 });
    const profile = selectBitNodeStrategy({ node: 2, level: 1 });
    const observation = makeObservation({
      player: { money: 1_000, hackingLevel: 100, portOpeners: [] },
      servers: [
        makeServer({
          hostname: "n00dles",
          hasAdminRights: true,
          moneyAvailable: 1_000_000,
          moneyMax: 1_000_000,
          requiredHackingSkill: 1,
        }),
      ],
      bitnode: {
        node: 2,
        level: 1,
        multipliers: profile.multipliers,
        multiplierSource: "profile",
        strategy: profile,
      },
    });
    let ledger = createLedger("run", 0);
    ledger = completeCampaignBitnode(ledger, 1, 1_000);
    const decision = decide(observation, makeConfig(), ledger);
    expect(decision.phase).not.toBe("worlddaemon");
    expect(decision.actions.some((action) => action.type === "runBatches")).toBe(true);
    expect(bitNodeProfile(2).focus).toBe("gang");
  });
});
