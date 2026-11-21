import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { BridgeServer } from "../../packages/bridge/src/server";

describe("bridge server", () => {
  it("starts on an ephemeral port and reports it", async () => {
    const bridge = new BridgeServer({ port: 0 });
    const port = await bridge.start();

    expect(port).toBeGreaterThan(0);
    await bridge.stop();
  });

  it("refuses requests when no game is connected", async () => {
    const bridge = new BridgeServer({ port: 0 });
    await bridge.start();

    await expect(bridge.request("getAllServers")).rejects.toThrow(/not connected/i);
    await bridge.stop();
  });

  it("sends a request to a connected game and resolves the reply", async () => {
    const bridge = new BridgeServer({ port: 0 });
    const port = await bridge.start();
    // The game connects to the bridge; simulate that with a client socket.
    const game = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise<void>((resolve) => game.once("open", () => resolve()));
    game.on("message", (data) => {
      const message = JSON.parse(data.toString()) as { id: number };
      game.send(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: [{ hostname: "home" }] }));
    });

    const result = await bridge.request<{ hostname: string }[]>("getAllServers");
    expect(result[0]?.hostname).toBe("home");

    game.close();
    await bridge.stop();
  });

  it("rejects a request when the game disconnects mid-flight", async () => {
    const bridge = new BridgeServer({ port: 0 });
    const port = await bridge.start();
    const game = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise<void>((resolve) => game.once("open", () => resolve()));

    const pending = bridge.request("getFile", { filename: "/a.ts", server: "home" });
    game.close();
    await expect(pending).rejects.toThrow(/disconnected/i);
    await bridge.stop();
  });

  it("reports connection state transitions", async () => {
    const bridge = new BridgeServer({ port: 0 });
    const states: boolean[] = [];
    bridge.onConnection((connected) => states.push(connected));
    const port = await bridge.start();
    const game = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise<void>((resolve) => game.once("open", () => resolve()));
    game.close();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(states[0]).toBe(true);
    expect(states.at(-1)).toBe(false);
    await bridge.stop();
  });
});
