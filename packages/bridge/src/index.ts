#!/usr/bin/env node
/**
 * Bridge CLI: listen for the game, mirror the suite into it, restart on change.
 *
 *   npm run bridge -- --port 12525
 *
 * The game must be pointed at 127.0.0.1:12525 (Options → Remote API). The bridge
 * binds loopback only (U9); nothing leaves the machine.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BridgeServer } from "./server";
import { createMirror } from "./mirror-runner";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function flag(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] !== undefined
    ? (process.argv[index + 1] as string)
    : fallback;
}

const port = Number(flag("--port", process.env.BRIDGE_PORT ?? "12525"));
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(`bridge: invalid port ${String(port)}`);
  process.exit(1);
}

const server = new BridgeServer({ port });
const mirror = createMirror({
  server,
  suiteSrc: path.join(root, "packages", "suite", "src"),
  configFile: path.join(root, "config.json"),
});

let connected = false;

server.onConnection((isConnected) => {
  connected = isConnected;
  if (!connected) {
    console.log("bridge: game disconnected; waiting for reconnect");
    return;
  }
  console.log("bridge: game connected; pushing the full tree");
  void mirror
    .pushAll()
    .then(() => mirror.startWatching())
    .catch((error) => console.error(`bridge: initial push failed: ${String(error)}`));
});

const actualPort = await server.start();
console.log(`bridge: listening on ws://127.0.0.1:${actualPort}`);
console.log("bridge: set Bitburner Options → Remote API → hostname 127.0.0.1, port " + actualPort);

const shutdown = async (): Promise<void> => {
  mirror.stop();
  await server.stop();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

// Keep the process alive; the server holds the socket.
setInterval(() => {
  if (!connected) {
    return;
  }
}, 60_000);
