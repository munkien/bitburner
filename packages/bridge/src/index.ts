#!/usr/bin/env node
/**
 * Bridge CLI: listen for the game, push the bundled suite, restart on change.
 *
 *   npm run bridge -- --port 12525
 *
 * The game must be pointed at 127.0.0.1:12525 (Options → Remote API). The bridge
 * binds loopback only (U9); nothing leaves the machine.
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { BridgeServer } from "./server";
import { createMirror } from "./mirror-runner";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const outDir = path.join(root, "game-upload");
const suiteSrc = path.join(root, "packages", "suite", "src");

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

/** Rebuild game-upload with the single shared bundler. */
async function prepare(): Promise<void> {
  await run("node", [path.join(root, "tools", "push.mjs"), "--out", outDir], { cwd: root });
}

const server = new BridgeServer({ port });
const mirror = createMirror({
  server,
  outDir,
  watchDir: suiteSrc,
  prepare,
});

let connected = false;

server.onConnection((isConnected) => {
  connected = isConnected;
  if (!connected) {
    console.log("bridge: game disconnected; waiting for reconnect");
    return;
  }
  console.log("bridge: game connected; bundling and pushing the full tree");
  void mirror
    .pushAll()
    .then(() => mirror.startWatching())
    .catch((error) => console.error(`bridge: initial push failed: ${String(error)}`));
});

const actualPort = await server.start();
console.log(`bridge: listening on ws://127.0.0.1:${actualPort}`);
console.log(`bridge: in Bitburner set hostname 127.0.0.1 and port ${actualPort}`);

const shutdown = async (): Promise<void> => {
  mirror.stop();
  await server.stop();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
