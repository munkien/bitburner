import { afterEach, describe, expect, it } from "vitest";
import { startBridge, type BridgeServer, type BridgeServerOptions } from "../src/server";
import {
  createFakeGameClient,
  type FakeGameClient,
  type FakeGameClientOptions,
} from "./fakeGameClient";
import { waitFor } from "./harness";

const servers: BridgeServer[] = [];
const games: FakeGameClient[] = [];

async function newServer(options: BridgeServerOptions = {}): Promise<BridgeServer> {
  const server = await startBridge({ ...options, port: 0 });
  servers.push(server);
  return server;
}

async function connectGame(
  server: BridgeServer,
  options: FakeGameClientOptions = {},
): Promise<FakeGameClient> {
  const game = createFakeGameClient(options);
  await game.connect(server.url);
  games.push(game);
  return game;
}

afterEach(async () => {
  for (const game of games.splice(0)) {
    await game.close();
  }
  for (const server of servers.splice(0)) {
    await server.stop();
  }
});

describe("BridgeServer", () => {
  it("binds an ephemeral port and reports the actual address", async () => {
    const server = await newServer();

    expect(server.port).toBeGreaterThan(0);
    expect(server.state.listening).toBe(true);
    expect(server.host).toBe("127.0.0.1");
    expect(server.url).toBe(`ws://127.0.0.1:${String(server.port)}`);
  });

  it("starts with no connection and zero bookkeeping", async () => {
    const server = await newServer();

    expect(server.state).toEqual({
      listening: true,
      host: "127.0.0.1",
      port: server.port,
      connected: false,
      lastSeenAt: null,
      connectCount: 0,
      disconnectCount: 0,
      reconnectCount: 0,
      pendingRequests: 0,
    });
  });

  it("refuses requests when no game is connected", async () => {
    const server = await newServer();

    await expect(server.request("getAllServers")).rejects.toThrow(/not connected/i);
  });

  it("counts connects and disconnects and keeps lastSeenAt", async () => {
    const server = await newServer();
    const game = await connectGame(server);
    await waitFor(() => server.state.connected, 1_000, "connect");

    expect(server.state.connectCount).toBe(1);
    expect(server.state.reconnectCount).toBe(0);
    expect(server.state.disconnectCount).toBe(0);
    expect(server.state.lastSeenAt).not.toBeNull();

    await game.close();
    await waitFor(() => !server.state.connected, 1_000, "disconnect");

    expect(server.state.disconnectCount).toBe(1);
    expect(server.state.connectCount).toBe(1);
    expect(server.state.lastSeenAt).not.toBeNull();
  });

  it("counts a later connection as a reconnect", async () => {
    const server = await newServer();
    const first = await connectGame(server);
    await waitFor(() => server.state.connected);
    await first.close();
    await waitFor(() => !server.state.connected);

    const second = await connectGame(server);
    await waitFor(() => server.state.connected);

    expect(server.state.connectCount).toBe(2);
    expect(server.state.disconnectCount).toBe(1);
    expect(server.state.reconnectCount).toBe(1);
    expect(await server.request<{ hostname: string }[]>("getAllServers")).toHaveLength(1);
    expect(second.connected).toBe(true);
  });

  it("replaces a stale socket rather than serving both", async () => {
    const server = await newServer();
    const first = await connectGame(server);
    await waitFor(() => server.state.connected);

    const second = await connectGame(server);
    await waitFor(() => !first.connected, 1_000, "first socket to be dropped");
    await waitFor(() => server.state.connected);

    expect(server.state.connectCount).toBe(2);
    expect(server.state.reconnectCount).toBe(1);
    expect(server.state.disconnectCount).toBe(0);

    await server.request("getAllServers");
    expect(second.calls).toContain("getAllServers");
    expect(first.calls).not.toContain("getAllServers");
  });

  it("reports connection transitions and supports unsubscribing", async () => {
    const server = await newServer();
    const states: boolean[] = [];
    const unsubscribe = server.onConnection((connected) => states.push(connected));

    const game = await connectGame(server);
    await waitFor(() => states.length === 1);
    expect(states).toEqual([true]);

    unsubscribe();
    await game.close();
    await waitFor(() => !server.state.connected);
    expect(states).toEqual([true]);
  });

  it("rejects in-flight requests and stops cleanly", async () => {
    const server = await newServer();
    const game = await connectGame(server, { autoRespond: false });
    await waitFor(() => server.state.connected);
    const pending = server.request("getAllServers");
    const rejection = expect(pending).rejects.toThrow(/stopping/i);

    await server.stop();

    await rejection;
    expect(server.state.listening).toBe(false);
    expect(server.state.connected).toBe(false);
    expect(server.state.disconnectCount).toBe(1);

    // Idempotent.
    await server.stop();
    await game.close();
  });
});
