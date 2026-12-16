import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/config-schema/src/index";
import { planProgression } from "../../packages/suite/src/progression/planner";
import { createLedger } from "../../packages/suite/src/orchestrator/ledger";
import { decide } from "../../packages/suite/src/orchestrator/decide";
import { createActionExecutor } from "../../packages/suite/src/orchestrator/act";
import { observe } from "../../packages/suite/src/orchestrator/observe";
import type { Decision } from "../../packages/suite/src/orchestrator/types";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import { bitNodeProfileMultipliers } from "../../packages/suite/src/campaign/profiles";
import {
  GEN1,
  makeAugmentation,
  makeBitnodeObservation,
  makeConfig,
  makeFaction,
  makeObservation,
} from "./orchestrator-fixtures";

function policy(
  overrides: Partial<Config["factions"]["reputationPolicy"]> = {},
): Config["factions"]["reputationPolicy"] {
  return { ...makeConfig().factions.reputationPolicy, ...overrides };
}

function donationConfig(
  options: {
    readonly reserve?: number;
    readonly policy?: Partial<Config["factions"]["reputationPolicy"]>;
    readonly bitnodeOverrides?: Config["factions"]["reputationPolicy"]["bitnodeOverrides"];
  } = {},
): Config {
  return makeConfig({
    spending: { ...makeConfig().spending, reserve: options.reserve ?? 0 },
    augmentations: { priority: [GEN1], keepReserve: 0 },
    factions: {
      priority: ["CyberSec"],
      repTargets: {},
      reputationPolicy: policy({
        ...options.policy,
        ...(options.bitnodeOverrides === undefined
          ? {}
          : { bitnodeOverrides: options.bitnodeOverrides }),
      }),
    },
  });
}

function donationObservation(
  options: {
    readonly node?: number;
    readonly rep?: number;
    readonly favor?: number;
    readonly money?: number;
    readonly targetRep?: number;
    readonly member?: boolean;
    readonly favorToDonate?: number;
  } = {},
) {
  const targetRep = options.targetRep ?? 10_000;
  return makeObservation({
    player: {
      money: options.money ?? 20_000_000_000,
      hackingLevel: 10,
      portOpeners: [],
      factionRepMultiplier: 1,
    },
    factions: [
      makeFaction({
        name: "CyberSec",
        rep: options.rep ?? 0,
        favor: options.favor ?? 200,
        isMember: options.member ?? true,
        augmentations: [GEN1],
      }),
    ],
    augmentations: [
      makeAugmentation({
        name: GEN1,
        price: 70_000_000,
        repRequirement: targetRep,
        factions: ["CyberSec"],
      }),
    ],
    favorToDonate: options.favorToDonate ?? 150,
    bitnode: makeBitnodeObservation(options.node ?? 1),
  });
}

describe("progression donation: policy routing", () => {
  it("switches between work and donation at the configured reputation bar", () => {
    const config = donationConfig({
      policy: { mode: "auto", donationMinRep: 10_000, donationMaxCostRatio: 1 },
    });

    const below = planProgression(
      donationObservation({ targetRep: 9_999 }),
      config,
      createLedger("run", 0),
    );
    const atBar = planProgression(
      donationObservation({ targetRep: 10_000 }),
      config,
      createLedger("run", 0),
    );

    expect(below.intent).toMatchObject({ kind: "work", faction: "CyberSec" });
    expect(atBar.intent).toMatchObject({
      kind: "donate",
      faction: "CyberSec",
      targetRep: 10_000,
      amount: 10_000_000_000,
    });
  });

  it("switches at the configured cost ratio of spendable money", () => {
    const observation = donationObservation({ money: 20_000_000_000, targetRep: 10_000 });

    const tooExpensive = planProgression(
      observation,
      donationConfig({ policy: { mode: "auto", donationMinRep: 0, donationMaxCostRatio: 0.4 } }),
      createLedger("run", 0),
    );
    const allowed = planProgression(
      observation,
      donationConfig({ policy: { mode: "auto", donationMinRep: 0, donationMaxCostRatio: 0.5 } }),
      createLedger("run", 0),
    );

    expect(tooExpensive.intent).toMatchObject({ kind: "work" });
    expect(allowed.intent).toMatchObject({ kind: "donate", amount: 10_000_000_000 });
  });

  it("refuses donation when the single budget/reserve function disallows the spend", () => {
    const observation = donationObservation({
      money: 20_000_000_000,
      targetRep: 10_000,
    });
    const plan = planProgression(
      observation,
      donationConfig({
        reserve: 15_000_000_000,
        policy: { mode: "donation", donationMinRep: 0, donationMaxCostRatio: 1 },
      }),
      createLedger("run", 0),
    );

    expect(plan.intent).toMatchObject({ kind: "work" });
  });

  it("never donates in work mode and refuses when favor is below getFavorToDonate", () => {
    const workMode = planProgression(
      donationObservation(),
      donationConfig({ policy: { mode: "work" } }),
      createLedger("run", 0),
    );
    const noFavor = planProgression(
      donationObservation({ favor: 0 }),
      donationConfig(),
      createLedger("run", 0),
    );

    expect(workMode.intent).toMatchObject({ kind: "work" });
    expect(noFavor.intent).toMatchObject({ kind: "work" });
  });

  it("uses BN1 and BN6 profiles with a per-BitNode policy override", () => {
    const config = donationConfig({
      policy: { mode: "auto", donationMinRep: 0, donationMaxCostRatio: 1 },
      bitnodeOverrides: { "6": { mode: "work" } },
    });

    const bn1 = planProgression(donationObservation({ node: 1 }), config, createLedger("run", 0));
    const bn6 = planProgression(donationObservation({ node: 6 }), config, createLedger("run", 0));

    expect(bn1.intent).toMatchObject({ kind: "donate" });
    expect(bn6.intent).toMatchObject({ kind: "work" });
    expect(bitNodeProfileMultipliers(1).FactionWorkRepGain).toBe(1);
    expect(bitNodeProfileMultipliers(6).FactionWorkRepGain).toBe(1);
    expect(bitNodeProfileMultipliers(1).FavorToDonateToFaction).toBe(1);
    expect(bitNodeProfileMultipliers(6).FavorToDonateToFaction).toBe(1);
    expect(bitNodeProfileMultipliers(3).FavorToDonateToFaction).toBe(0.5);
    expect(bitNodeProfileMultipliers(8).FavorToDonateToFaction).toBe(0);
    expect(bitNodeProfileMultipliers(12, 1).FavorToDonateToFaction).toBeGreaterThan(1);
  });

  it("computes donation amount from the profile rep multiplier and player faction_rep", () => {
    const config = donationConfig({
      policy: { mode: "auto", donationMinRep: 0, donationMaxCostRatio: 1 },
    });
    const bn2 = planProgression(
      donationObservation({ node: 2, money: 30_000_000_000 }),
      config,
      createLedger("run", 0),
    );
    const playerMult = planProgression(
      {
        ...donationObservation({ node: 1 }),
        player: {
          money: 20_000_000_000,
          hackingLevel: 10,
          portOpeners: [],
          factionRepMultiplier: 2,
        },
      },
      config,
      createLedger("run", 0),
    );

    // BN2 FactionWorkRepGain is 0.5, so 10k rep costs 2 * 10k * 1e6 = 2e10.
    expect(bn2.intent).toMatchObject({ kind: "donate", amount: 20_000_000_000 });
    expect(playerMult.intent).toMatchObject({ kind: "donate", amount: 5_000_000_000 });
  });

  it("falls back to work with zero or negative rep multipliers and ignores malformed overrides", () => {
    const config = donationConfig({
      policy: { mode: "auto", donationMinRep: 10_000, donationMaxCostRatio: 0.4 },
      bitnodeOverrides: { "6": { mode: "garbage" as never, donationMaxCostRatio: 2 } },
    });
    const zero = planProgression(
      {
        ...donationObservation(),
        player: {
          money: 20_000_000_000,
          hackingLevel: 10,
          portOpeners: [],
          factionRepMultiplier: 0,
        },
      },
      config,
      createLedger("run", 0),
    );
    const negative = planProgression(
      {
        ...donationObservation(),
        player: {
          money: 20_000_000_000,
          hackingLevel: 10,
          portOpeners: [],
          factionRepMultiplier: -1,
        },
      },
      config,
      createLedger("run", 0),
    );
    const malformedBase = planProgression(
      donationObservation({ targetRep: 9_999 }),
      {
        ...config,
        factions: {
          ...config.factions,
          reputationPolicy: {
            ...config.factions.reputationPolicy,
            mode: "garbage" as never,
          },
        },
      },
      createLedger("run", 0),
    );
    const malformedOverride = planProgression(
      donationObservation({ node: 6, money: 20_000_000_000, targetRep: 10_000 }),
      config,
      createLedger("run", 0),
    );

    expect(zero.intent).toMatchObject({ kind: "work" });
    expect(negative.intent).toMatchObject({ kind: "work" });
    // Invalid base mode falls back to the default auto policy (bar honored).
    expect(malformedBase.intent).toMatchObject({ kind: "work" });
    // Invalid override leaves keep the validated base mode and ratio.
    expect(malformedOverride.intent).toMatchObject({ kind: "work" });
  });

  it("reports the effective per-BitNode thresholds on the decision", () => {
    const config = {
      ...donationConfig({
        policy: { mode: "auto", donationMinRep: 0, donationMaxCostRatio: 1 },
        bitnodeOverrides: { "6": { mode: "work" } },
      }),
      augmentations: {
        ...donationConfig().augmentations,
        bitnodeOverrides: { "6": { minInstallCount: 2 } },
      },
    };
    const decision = decide(
      donationObservation({ node: 6 }),
      config,
      createLedger("run", 0),
    );

    expect(decision.thresholds).toMatchObject({ minInstallCount: 2, factionRepMode: "work" });
  });

  it("ignores null per-BitNode override entries without throwing", () => {
    const base = donationConfig({
      policy: { mode: "auto", donationMinRep: 0, donationMaxCostRatio: 1 },
    });
    const config: Config = {
      ...base,
      augmentations: {
        ...base.augmentations,
        bitnodeOverrides: { "1": null as never },
      },
      factions: {
        ...base.factions,
        reputationPolicy: {
          ...base.factions.reputationPolicy,
          bitnodeOverrides: { "1": null as never },
        },
      },
    };

    const plan = planProgression(donationObservation({ node: 1 }), config, createLedger("run", 0));

    expect(plan.intent).toMatchObject({ kind: "donate" });
  });

  it("turns the donation plan into a donate action, joining first when needed", () => {
    const config = donationConfig({ policy: { mode: "auto", donationMinRep: 0, donationMaxCostRatio: 1 } });
    const member = decide(
      donationObservation(),
      config,
      createLedger("run", 0),
    );
    const inviteOnly = decide(
      donationObservation({ member: false }),
      config,
      createLedger("run", 0),
    );

    expect(member.phase).toBe("rep");
    expect(member.actions[0]).toMatchObject({
      type: "donateToFaction",
      faction: "CyberSec",
      amount: 10_000_000_000,
      targetRep: 10_000,
    });
    expect(inviteOnly.actions[0]).toMatchObject({ type: "joinFaction", faction: "CyberSec" });
    expect(inviteOnly.savingFor).toEqual({
      name: "donation to CyberSec",
      price: 10_000_000_000,
    });
  });
});

describe("progression donation: executor guards", () => {
  function fakeWorld(options: { favor?: number; money?: number; member?: boolean } = {}) {
    const fake = createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
    fake.mutate.setMoney(options.money ?? 20_000_000_000);
    fake.mutate.setFaction("CyberSec", {
      invited: true,
      member: options.member ?? true,
      rep: 0,
      favor: options.favor ?? 200,
    });
    return fake;
  }

  function donationDecision(amount = 10_000_000_000): Decision {
    return {
      phase: "rep",
      target: "CyberSec",
      nextGoal: "donate for reputation",
      reason: "test donation",
      actions: [
        {
          type: "donateToFaction",
          faction: "CyberSec",
          amount,
          targetRep: 10_000,
          reason: "test donation",
        },
      ],
      warnings: [],
      thresholds: {},
      parked: false,
    };
  }

  it("donates within the reserve and raises reputation by the game formula", async () => {
    const fake = fakeWorld();
    const config = donationConfig();
    const executor = createActionExecutor(fake.ns, { config });
    const observation = observe(fake.ns);

    const result = await executor.execute(donationDecision(), {
      observation,
      ledger: createLedger("run", 0),
      now: 1_000,
    });

    expect(result.results[0]).toMatchObject({ action: "donateToFaction", ok: true });
    expect(fake.ns.getFavorToDonate()).toBe(150);
    expect(fake.ns.getPlayer().money).toBe(10_000_000_000);
    const faction = fake.inspect().factions.find((candidate) => candidate.name === "CyberSec");
    expect(faction?.rep).toBeCloseTo(10_000, 6);
    expect(fake.calls.some((call) => call.method === "singularity.donateToFaction")).toBe(true);
  });

  it("refuses a donation that would breach the reserve without calling the game", async () => {
    const fake = fakeWorld();
    const config = donationConfig({ reserve: 15_000_000_000 });
    const executor = createActionExecutor(fake.ns, { config });
    const observation = observe(fake.ns);

    const result = await executor.execute(donationDecision(), {
      observation,
      ledger: createLedger("run", 0),
      now: 1_000,
    });

    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/below reserve/i);
    expect(fake.calls.some((call) => call.method === "singularity.donateToFaction")).toBe(false);
    expect(fake.ns.getPlayer().money).toBe(20_000_000_000);
  });

  it("surfaces a game refusal and records it so the planner falls back to work", async () => {
    const fake = fakeWorld({ favor: 0 });
    const config = donationConfig();
    const executor = createActionExecutor(fake.ns, { config });
    const observation = observe(fake.ns);

    const result = await executor.execute(donationDecision(), {
      observation,
      ledger: createLedger("run", 0),
      now: 1_000,
    });

    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/refused by the game|donation unavailable/i);
    expect(fake.ns.getPlayer().money).toBe(20_000_000_000);
    const faction = fake.inspect().factions.find((candidate) => candidate.name === "CyberSec");
    expect(faction?.rep).toBe(0);
    expect(result.ledger.donationRefusals).toEqual(["1:CyberSec"]);

    const fallback = planProgression(donationObservation(), config, result.ledger);
    expect(fallback.intent).toMatchObject({ kind: "work", faction: "CyberSec" });
    expect(fallback.reason).toMatch(/previously refused/i);

    const nextNode = planProgression(
      donationObservation({ node: 6 }),
      config,
      result.ledger,
    );
    expect(nextNode.intent).toMatchObject({ kind: "donate" });
  });
});
