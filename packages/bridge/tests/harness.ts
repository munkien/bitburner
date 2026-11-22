import { startBridge, type BridgeServer, type BridgeServerOptions } from "../src/server";
import {
  createFakeGameClient,
  type FakeGameClient,
  type FakeGameClientOptions,
} from "./fakeGameClient";

export interface HarnessOptions {
  readonly server?: BridgeServerOptions;
  readonly game?: FakeGameClientOptions;
}

export interface Harness {
  readonly server: BridgeServer;
  readonly game: FakeGameClient;
  readonly url: string;
  close(): Promise<void>;
}

/** Start a bridge on an ephemeral port and connect the fake game client to it. */
export async function startHarness(options: HarnessOptions = {}): Promise<Harness> {
  const server = await startBridge({ ...options.server, port: 0 });
  const game = createFakeGameClient(options.game);
  await game.connect(server.url);
  return {
    server,
    game,
    url: server.url,
    async close() {
      await game.close();
      await server.stop();
    },
  };
}

export async function waitFor(
  predicate: () => boolean,
  timeoutMs = 2_000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${label}`);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
}
