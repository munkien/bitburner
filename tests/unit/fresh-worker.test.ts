import { describe, expect, it } from "vitest";
import {
  discoverHosts,
  freshActionForStep,
  freshWorldDaemonState,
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
  it("discovers the scanned network and picks n00dles from the fresh rooted set", () => {
    const { fake, ns } = fakeFresh();
    const hosts = discoverHosts(ns);
    expect(hosts).toContain("home");
    expect(hosts).toContain("n00dles");
    expect(hosts).toContain("w0r1d_d43m0n");
    expect(selectFreshTarget(ns, hosts, 1)).toBeUndefined();
    expect(ns.nuke("n00dles")).toBe(true);
    expect(ns.nuke("foodnstuff")).toBe(true);
    expect(selectFreshTarget(ns, hosts, 1)).toBe("n00dles");
    expect(fake.calls.some((call) => call.method === "getServer")).toBe(false);
  });

  it("walks locate -> climb -> root -> hack on the locked world-daemon state machine", () => {
    const { fake, ns } = fakeFresh();
    const hosts = discoverHosts(ns);
    expect(freshWorldDaemonState(ns, hosts.filter((host) => host !== "w0r1d_d43m0n"), 1)).toEqual(
      { kind: "locate" },
    );
    expect(freshWorldDaemonState(ns, hosts, 1)).toEqual({ kind: "climb", required: 3_000 });
    expect(freshWorldDaemonState(ns, hosts, 3_000)).toEqual({ kind: "root", required: 3_000 });
    fake.mutate.setServer("w0r1d_d43m0n", { hasAdminRights: true });
    expect(freshWorldDaemonState(ns, hosts, 3_000)).toEqual({ kind: "hack", required: 3_000 });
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
