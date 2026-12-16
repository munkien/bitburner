import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/config-schema/src/index";
import { planProgression } from "../../packages/suite/src/progression/planner";
import {
  classifyDonationRefusal,
  createLedger,
  donationRefusalFor,
  recordDonationRefusal,
} from "../../packages/suite/src/orchestrator/ledger";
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
    const decision = decide(donationObservation({ node: 6 }), config, createLedger("run", 0));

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
    const config = donationConfig({
      policy: { mode: "auto", donationMinRep: 0, donationMaxCostRatio: 1 },
    });
    const member = decide(donationObservation(), config, createLedger("run", 0));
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

  it("records a state-dependent refusal and falls back to work without retrying every tick", async () => {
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
    expect(result.warnings.join(" ")).toMatch(/refused by the game/i);
    expect(result.warnings.join(" ")).toMatch(/state-dependent refusal \(favor\)/);
    expect(fake.ns.getPlayer().money).toBe(20_000_000_000);
    const faction = fake.inspect().factions.find((candidate) => candidate.name === "CyberSec");
    expect(faction?.rep).toBe(0);
    expect(result.ledger.donationRefusals).toEqual([
      {
        faction: "CyberSec",
        node: 1,
        kind: "state",
        reason: "favor",
        at: 1_000,
        isMember: true,
        favor: 0,
        favorRequired: 150,
        money: 20_000_000_000,
        amount: 10_000_000_000,
      },
    ]);

    const fallback = planProgression(donationObservation({ favor: 0 }), config, result.ledger);
    expect(fallback.intent).toMatchObject({ kind: "work", faction: "CyberSec" });
    expect(fallback.reason).toMatch(/previously refused/i);

    const nextTick = planProgression(
      { ...donationObservation({ favor: 0 }), now: 1_001 },
      config,
      result.ledger,
    );
    expect(nextTick.intent).toMatchObject({ kind: "work", faction: "CyberSec" });
    expect(nextTick.reason).toMatch(/previously refused/i);
  });

  it("classifies a transient money race from live state instead of a stale observation", async () => {
    const fake = fakeWorld();
    const config = donationConfig();
    const executor = createActionExecutor(fake.ns, { config });
    const observation = observe(fake.ns);
    // Another module spends the wallet after this tick observed it.
    fake.mutate.setMoney(500);

    const result = await executor.execute(donationDecision(), {
      observation,
      ledger: createLedger("run", 0),
      now: 2_000,
    });

    expect(result.results[0]?.ok).toBe(false);
    expect(donationRefusalFor(result.ledger, "CyberSec", 1)).toMatchObject({
      kind: "state",
      reason: "money",
      money: 500,
      amount: 10_000_000_000,
    });
  });

  it("keeps a local live-balance refusal state-dependent even if later live reads disagree", async () => {
    const fake = fakeWorld();
    const config = donationConfig();
    const observation = observe(fake.ns);
    fake.mutate.setMoney(500);
    let playerReads = 0;
    const changingNs = new Proxy(fake.ns, {
      get(target, property, receiver) {
        if (property === "getPlayer") {
          return () => {
            playerReads += 1;
            const player = target.getPlayer();
            return playerReads === 1 ? player : { ...player, money: 20_000_000_000 };
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });

    const result = await createActionExecutor(changingNs, { config }).execute(donationDecision(), {
      observation,
      ledger: createLedger("run", 0),
      now: 2_000,
    });

    expect(result.results[0]?.ok).toBe(false);
    expect(donationRefusalFor(result.ledger, "CyberSec", 1)).toMatchObject({
      kind: "state",
      reason: "money",
      money: 500,
      amount: 10_000_000_000,
    });
    expect(donationRefusalFor(result.ledger, "CyberSec", 1)?.kind).not.toBe("permanent");
  });

  it("keeps the refusal retryable when live precondition reads fail", async () => {
    const fake = fakeWorld({ favor: 0 });
    const config = donationConfig();
    const observation = observe(fake.ns);
    const failingNs = new Proxy(fake.ns, {
      get(target, property, receiver) {
        if (property === "getPlayer") {
          return (): never => {
            throw new Error("live player read failed");
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const executor = createActionExecutor(failingNs, { config });

    const result = await executor.execute(donationDecision(), {
      observation,
      ledger: createLedger("run", 0),
      now: 2_000,
    });

    expect(result.results[0]?.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/state-dependent refusal \(unknown\)/);
    expect(donationRefusalFor(result.ledger, "CyberSec", 1)).toMatchObject({
      kind: "state",
      reason: "unknown",
    });

    // Money changes every tick from income; an unknown refusal must stay
    // bounded by the cooldown instead of retrying every tick.
    const changedMoney = planProgression(
      { ...donationObservation({ money: 25_000_000_000 }), now: 3_000 },
      config,
      result.ledger,
    );
    expect(changedMoney.intent).toMatchObject({ kind: "work", faction: "CyberSec" });
    expect(changedMoney.reason).toMatch(/previously refused/i);
    const afterCooldown = planProgression(
      { ...donationObservation({ money: 25_000_000_000 }), now: 302_000 },
      config,
      result.ledger,
    );
    expect(afterCooldown.intent).toMatchObject({ kind: "donate", faction: "CyberSec" });
  });

  it("keeps a permanent game-rule refusal disabled on its BitNode only", () => {
    const config = donationConfig();
    const ledger = recordDonationRefusal(createLedger("run", 0), {
      faction: "CyberSec",
      node: 1,
      at: 1_000,
      isMember: true,
      favor: 200,
      favorRequired: 150,
      money: 20_000_000_000,
      amount: 10_000_000_000,
    });

    expect(donationRefusalFor(ledger, "CyberSec", 1)).toMatchObject({
      kind: "permanent",
      reason: "permanent",
    });
    const blocked = planProgression(donationObservation({ node: 1 }), config, ledger);
    expect(blocked.intent).toMatchObject({ kind: "work", faction: "CyberSec" });
    expect(blocked.reason).toMatch(/permanently refused/i);

    const afterCooldown = planProgression(
      { ...donationObservation({ node: 1 }), now: 1_000_000 },
      config,
      ledger,
    );
    expect(afterCooldown.intent).toMatchObject({ kind: "work" });

    const nextNode = planProgression(donationObservation({ node: 6 }), config, ledger);
    expect(nextNode.intent).toMatchObject({ kind: "donate", faction: "CyberSec" });
  });

  it("retries a state-dependent refusal after favor, money or membership changes", () => {
    const config = donationConfig();
    const base = createLedger("run", 0);
    const favorRefusal = recordDonationRefusal(base, {
      faction: "CyberSec",
      node: 1,
      at: 1_000,
      isMember: true,
      favor: 0,
      favorRequired: 150,
      money: 20_000_000_000,
      amount: 10_000_000_000,
    });
    const moneyRefusal = recordDonationRefusal(base, {
      faction: "CyberSec",
      node: 1,
      at: 1_000,
      isMember: true,
      favor: 200,
      favorRequired: 150,
      money: 1_000,
      amount: 10_000_000_000,
    });
    const membershipRefusal = recordDonationRefusal(base, {
      faction: "CyberSec",
      node: 1,
      at: 1_000,
      isMember: false,
      favor: 200,
      favorRequired: 150,
      money: 20_000_000_000,
      amount: 10_000_000_000,
    });

    expect(
      planProgression(donationObservation({ favor: 150 }), config, favorRefusal).intent,
    ).toMatchObject({ kind: "donate", faction: "CyberSec" });
    expect(
      planProgression(donationObservation({ money: 20_000_000_000 }), config, moneyRefusal).intent,
    ).toMatchObject({ kind: "donate", faction: "CyberSec" });
    expect(
      planProgression(donationObservation({ member: true }), config, membershipRefusal).intent,
    ).toMatchObject({ kind: "donate", faction: "CyberSec" });

    // Isolation: the same BitNode still blocks while its state is unchanged, while BN6 is free.
    const blocked = planProgression(donationObservation({ favor: 0 }), config, favorRefusal);
    expect(blocked.reason).toMatch(/previously refused/i);
    const otherNode = planProgression(
      donationObservation({ node: 6, favor: 0 }),
      config,
      favorRefusal,
    );
    expect(otherNode.reason).not.toMatch(/previously refused/i);
  });

  it("reconsiders a state-dependent refusal after the configured cooldown", () => {
    const config = donationConfig({
      policy: { mode: "donation", donationRetryCooldownMs: 5_000 },
    });
    const ledger = recordDonationRefusal(createLedger("run", 0), {
      faction: "CyberSec",
      node: 1,
      at: 1_000,
      isMember: false,
      favor: 200,
      favorRequired: 150,
      money: 20_000_000_000,
      amount: 10_000_000_000,
    });
    const observation = donationObservation({ member: false });

    const waiting = planProgression({ ...observation, now: 5_999 }, config, ledger);
    expect(waiting.intent).toMatchObject({ kind: "work" });
    expect(waiting.reason).toMatch(/previously refused/i);
    const reconsidered = planProgression({ ...observation, now: 6_000 }, config, ledger);
    expect(reconsidered.intent).toMatchObject({ kind: "donate", faction: "CyberSec" });
    const decision = decide({ ...observation, now: 6_000 }, config, ledger);
    expect(decision.actions[0]).toMatchObject({ type: "joinFaction", faction: "CyberSec" });
    expect(decision.savingFor).toEqual({
      name: "donation to CyberSec",
      price: 10_000_000_000,
    });
  });

  it("honors a per-BitNode cooldown override for state-dependent refusals", () => {
    const config = donationConfig({
      policy: { mode: "donation", donationRetryCooldownMs: 300_000 },
      bitnodeOverrides: { "6": { donationRetryCooldownMs: 500 } },
    });
    const base = createLedger("run", 0);
    const bn6Ledger = recordDonationRefusal(base, {
      faction: "CyberSec",
      node: 6,
      at: 1_000,
      isMember: false,
      favor: 200,
      favorRequired: 150,
      money: 20_000_000_000,
      amount: 10_000_000_000,
    });
    const bn1Ledger = recordDonationRefusal(bn6Ledger, {
      faction: "CyberSec",
      node: 1,
      at: 1_000,
      isMember: false,
      favor: 200,
      favorRequired: 150,
      money: 20_000_000_000,
      amount: 10_000_000_000,
    });

    const bn6 = planProgression(
      { ...donationObservation({ node: 6, member: false }), now: 2_000 },
      config,
      bn1Ledger,
    );
    const bn1 = planProgression(
      { ...donationObservation({ node: 1, member: false }), now: 2_000 },
      config,
      bn1Ledger,
    );

    expect(bn6.intent).toMatchObject({ kind: "donate", faction: "CyberSec" });
    expect(bn1.intent).toMatchObject({ kind: "work" });
    expect(bn1.reason).toMatch(/previously refused/i);
  });

  it("clears the remembered refusal after a successful donation", async () => {
    const fake = fakeWorld();
    const config = donationConfig();
    const executor = createActionExecutor(fake.ns, { config });
    const observation = observe(fake.ns);
    const ledger = recordDonationRefusal(createLedger("run", 0), {
      faction: "CyberSec",
      node: 1,
      at: 100,
      isMember: true,
      favor: 0,
      favorRequired: 150,
      money: 20_000_000_000,
      amount: 10_000_000_000,
    });

    const result = await executor.execute(donationDecision(), {
      observation,
      ledger,
      now: 1_000,
    });

    expect(result.results[0]?.ok).toBe(true);
    expect(result.ledger.donationRefusals).toEqual([]);
  });
});

describe("progression donation: refusal classification", () => {
  it("separates membership, favor and money refusals from permanent ones", () => {
    const base = {
      isMember: true,
      favor: 200,
      favorRequired: 150,
      money: 20_000_000_000,
      amount: 10_000_000_000,
    };
    expect(classifyDonationRefusal({ ...base, isMember: false })).toEqual({
      kind: "state",
      reason: "membership",
    });
    expect(classifyDonationRefusal({ ...base, favor: 100 })).toEqual({
      kind: "state",
      reason: "favor",
    });
    expect(classifyDonationRefusal({ ...base, money: 100 })).toEqual({
      kind: "state",
      reason: "money",
    });
    expect(classifyDonationRefusal(base)).toEqual({
      kind: "permanent",
      reason: "permanent",
    });
    expect(classifyDonationRefusal(base, { liveReadsComplete: false })).toEqual({
      kind: "state",
      reason: "unknown",
    });
  });
});
