import { describe, expect, it } from "vitest";
import {
  calculateExp,
  calculateHackingExpGain,
  calculateSkill,
} from "../../packages/suite/src/testing/gameRules";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

function setup() {
  return createFakeNs({ fixture: loadBn1Fixture("sf4"), scriptRam: {} });
}

describe("mock game progression: v3.0.1 skill curve", () => {
  it("round-trips the documented experience curve", () => {
    for (const level of [1, 50, 200, 2500, 3000]) {
      expect(calculateSkill(calculateExp(level), 1), `level ${level}`).toBe(level);
    }
    expect(calculateSkill(0, 1)).toBe(1);
  });

  it("awards hacking experience per action thread", () => {
    // (3 + 0.3 * baseDifficulty) * expMult, straight from src/Hacking.ts.
    expect(calculateHackingExpGain(10, 1)).toBeCloseTo(6, 12);
    expect(calculateHackingExpGain(99, 2)).toBeCloseTo(65.4, 12);
    expect(calculateHackingExpGain(0, 1)).toBe(0);
  });
});

describe("mock game progression: actions become levels", () => {
  it("hack, grow and weaken raise hacking level and experience", async () => {
    const fake = setup();
    fake.ns.nuke("n00dles");
    expect(fake.ns.getHackingLevel()).toBe(1);
    expect(fake.inspect().expHacking).toBe(0);

    void fake.ns.hack("n00dles", { threads: 2 });
    await fake.clock.advance(fake.ns.getHackTime("n00dles"));
    void fake.ns.grow("n00dles", { threads: 10 });
    await fake.clock.advance(fake.ns.getGrowTime("n00dles"));
    void fake.ns.weaken("n00dles", { threads: 2 });
    await fake.clock.advance(fake.ns.getWeakenTime("n00dles"));

    expect(fake.inspect().expHacking).toBeGreaterThan(0);
    expect(fake.inspect().hacking).toBeGreaterThan(1);
    expect(fake.ns.getHackingLevel()).toBe(fake.inspect().hacking);
  });

  it("invites a faction only when its gate is met", () => {
    const fake = setup();
    expect(fake.ns.singularity.checkFactionInvitations()).not.toContain("CyberSec");

    fake.mutate.setHacking(50);

    expect(fake.ns.singularity.checkFactionInvitations()).toContain("CyberSec");
  });

  it("invites Daedalus only after 30 augmentations, $100b and level 2500", () => {
    const fake = setup();
    const fixture = loadBn1Fixture("sf4");
    const names = fixture.augmentations
      .map((augmentation) => augmentation.name)
      .filter((name) => name !== "The Red Pill");
    const first29 = names.slice(0, 29);

    fake.mutate.setInstalled(first29);
    fake.mutate.setMoney(100_000_000_000);
    fake.mutate.setHacking(2_500);
    expect(fake.ns.singularity.checkFactionInvitations()).not.toContain("Daedalus");

    fake.mutate.setInstalled([names[29]!]);

    expect(fake.ns.singularity.checkFactionInvitations()).toContain("Daedalus");
  });

  it("install applies the augmentation multiplier and resets money, not ownership", () => {
    const fake = setup();
    fake.mutate.setFaction("CyberSec", { invited: true, rep: 20_000 });
    fake.mutate.setMoney(200_000_000);
    expect(fake.ns.singularity.joinFaction("CyberSec")).toBe(true);

    expect(
      fake.ns.singularity.purchaseAugmentation("CyberSec", "Cranial Signal Processors - Gen I"),
    ).toBe(true);
    fake.mutate.setMoney(50_000_000);
    fake.ns.singularity.installAugmentations();

    const player = fake.ns.getPlayer() as unknown as { mults: { hacking: number } };
    expect(player.mults.hacking).toBeCloseTo(1.05, 12);
    expect(fake.inspect().installedAugmentations).toContain("Cranial Signal Processors - Gen I");
    expect(fake.inspect().money).toBe(1_000);
    expect(fake.inspect().expHacking).toBe(0);
  });
});
