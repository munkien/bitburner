import { afterEach, describe, expect, it } from "vitest";
import { BridgeRequestTimeoutError } from "../src/connection";
import type { RemoteServerInfo } from "../src/protocol";
import { startHarness, type Harness, type HarnessOptions } from "./harness";

const active: Harness[] = [];

async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const running = await startHarness(options);
  active.push(running);
  return running;
}

afterEach(async () => {
  for (const running of active.splice(0)) {
    await running.close();
  }
});

describe("GameConnection", () => {
  it("round-trips getAllServers over the accepted socket", async () => {
    const h = await harness();
    const servers = await h.server.request<RemoteServerInfo[]>("getAllServers");

    expect(servers).toEqual([{ hostname: "home", hasAdminRights: true, purchasedByPlayer: false }]);
    expect(h.game.requests).toHaveLength(1);
    expect(h.game.requests[0]?.method).toBe("getAllServers");
    expect(h.game.requests[0]?.id).toBe(1);
  });

  it("correlates concurrent requests by id even when replies arrive out of order", async () => {
    const h = await harness({
      game: {
        // The first reply is deliberately slower, so it arrives second.
        responseDelayMs: (_request, index) => (index === 0 ? 60 : 0),
      },
    });

    const [servers, definition] = await Promise.all([
      h.server.request<RemoteServerInfo[]>("getAllServers"),
      h.server.request<string>("getDefinitionFile"),
    ]);

    expect(servers[0]?.hostname).toBe("home");
    expect(definition).toContain("interface NS");
    expect(h.game.requests.map((request) => request.id)).toEqual([1, 2]);
    expect(h.game.requests.map((request) => request.method)).toEqual([
      "getAllServers",
      "getDefinitionFile",
    ]);
  });

  it("rejects with a timeout and clears the pending entry", async () => {
    const h = await harness({
      server: { requestTimeoutMs: 40 },
      game: { autoRespond: false },
    });

    const error = await h.server.request("getAllServers").catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(BridgeRequestTimeoutError);
    expect(String(error)).toMatch(/timed out after 40ms/);
    expect(h.server.state.pendingRequests).toBe(0);
  });

  it("rejects an in-flight request when the game disconnects", async () => {
    const h = await harness({ game: { autoRespond: false } });
    const pending = h.server.request("getAllServers");
    const rejection = expect(pending).rejects.toThrow(/disconnected/i);

    await h.game.close();
    await rejection;

    expect(h.server.state.pendingRequests).toBe(0);
  });

  it("ignores malformed frames and responses with unknown ids", async () => {
    const h = await harness();
    await h.server.request("getAllServers");

    h.game.sendRaw("this is not json");
    h.game.sendRaw(JSON.stringify({ jsonrpc: "2.0", id: 999, result: "stale" }));
    h.game.sendRaw(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "already answered" }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    const second = await h.server.request<RemoteServerInfo[]>("getAllServers");
    expect(second[0]?.hostname).toBe("home");
  });

  it("surfaces a game error string as the rejection message", async () => {
    const h = await harness();

    await expect(
      h.server.request("getFile", { filename: "/missing.js", server: "home" }),
    ).rejects.toThrow(/File does not exist/);
  });

  it("refuses to issue deleteFile and sends nothing (C2)", async () => {
    const h = await harness();
    const callsBefore = h.game.calls.length;

    await expect(h.server.request("deleteFile" as never)).rejects.toThrow(/not a permitted/i);

    expect(h.game.calls).toHaveLength(callsBefore);
    expect(h.game.requests).toHaveLength(0);
  });

  it("tracks lastSeenAt from inbound replies", async () => {
    const h = await harness();
    const before = h.server.connection?.lastSeenAt ?? 0;

    await new Promise((resolve) => setTimeout(resolve, 5));
    await h.server.request("getAllServers");

    expect(h.server.connection?.lastSeenAt ?? 0).toBeGreaterThanOrEqual(before);
    expect(h.server.state.lastSeenAt).not.toBeNull();
  });
});
