import { describe, expect, it } from "vitest";
import {
  discoverHosts,
  freshActionForStep,
  freshWorldDaemonState,
  installedOpeners,
  rootAvailableServers,
  selectFreshTarget,
} from "../../packages/suite/src/fresh/worker";
import { createFakeNs } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";
import type { FreshNs } from "../../packages/suite/src/fresh/worker";

function fakeFresh() {
  const fixture = loadBn1Fixture("fresh");
  const fake = createFakeNs({ fixture, scriptRam: {} });
  return { fake, ns: fake.ns as unknown as FreshNs };
}

describe("fresh economy worker logic (cheap getters only)", () => {
  it("discovers the scanned network, hides w0r1d_d43m0n until The Red Pill, and picks n00dles", () => {
    const { fake, ns } = fakeFresh();
    const hosts = discoverHosts(ns);
    expect(hosts).toContain("home");
    expect(hosts).toContain("n00dles");
    expect(hosts).not.toContain("w0r1d_d43m0n");
    expect(selectFreshTarget(ns, hosts, 1)).toBeUndefined();
    expect(ns.nuke("n00dles")).toBe(true);
    expect(ns.nuke("foodnstuff")).toBe(true);
    expect(selectFreshTarget(ns, hosts, 1)).toBe("n00dles");
    expect(fake.calls.some((call) => call.method === "getServer")).toBe(false);

    fake.mutate.setInstalled(["The Red Pill"]);
    expect(discoverHosts(ns)).toContain("w0r1d_d43m0n");
  });

  it("walks locate -> climb -> root -> hack on the locked world-daemon state machine", () => {
    const { fake, ns } = fakeFresh();
    const hidden = discoverHosts(ns);
    expect(freshWorldDaemonState(ns, hidden, 1)).toEqual({ kind: "locate" });
    fake.mutate.setInstalled(["The Red Pill"]);
    const hosts = discoverHosts(ns);
    expect(freshWorldDaemonState(ns, hosts, 1)).toEqual({ kind: "climb", required: 3_000 });
    expect(freshWorldDaemonState(ns, hosts, 3_000)).toEqual({ kind: "root", required: 3_000 });
    fake.mutate.setServer("w0r1d_d43m0n", { hasAdminRights: true });
    expect(freshWorldDaemonState(ns, hosts, 3_000)).toEqual({ kind: "hack", required: 3_000 });
  });

  it("roots a port-gated server only with installed port programs and logs the reason", () => {
    const { fake, ns } = fakeFresh();
    expect(installedOpeners(ns)).toEqual([]);
    const hosts = discoverHosts(ns);
    expect(rootAvailableServers(ns, hosts, 1)).not.toContain("CSEC");
    expect(fake.calls.some((call) => call.method === "brutessh")).toBe(false);

    fake.mutate.giveProgram("BruteSSH.exe");
    expect(installedOpeners(ns).map((opener) => opener.program)).toEqual(["BruteSSH.exe"]);
    expect(rootAvailableServers(ns, hosts, 54)).toContain("CSEC");
    expect(fake.calls.some((call) => call.method === "brutessh")).toBe(true);
    expect(fake.inspect().printLogs.join("\n")).toMatch(
      /\[fresh\] root target=CSEC rule=installed-port-openers/,
    );
  });

  it("cycles grow, hack and weaken deterministically for single-thread farming", () => {
    expect([0, 1, 2, 3, 4, 5].map(freshActionForStep)).toEqual([
      "grow",
      "hack",
      "weaken",
      "grow",
      "hack",
      "weaken",
    ]);
  });
});
