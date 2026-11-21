#!/usr/bin/env node
/**
 * Bridge CLI.
 *
 *   npm run bridge -- --port 12525
 *
 * The game dials this process from Options -> Remote API; the bridge listens.
 * Bind loopback only (U9): nothing leaves the machine.
 *
 * Optional one-shot mirror after each connection:
 *
 *   npm run bridge -- --port 12525 --mirror ./game-upload
 *
 * The CLI has no third-party argument parser and no runtime network calls
 * beyond the local WebSocket server.
 */
import { parseArgs } from "node:util";
import { mirrorRepo } from "./mirror";
import { DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT, startBridge, type BridgeServer } from "./server";

const HELP = `bridge — Bitburner Remote API server

Usage:
  npm run bridge -- [--port <port>] [--host <loopback>] [--mirror <dir>]
                      [--server <game-server>]

Options:
  --port, -p   TCP port to listen on (default ${String(DEFAULT_BRIDGE_PORT)}; 0 = ephemeral)
  --host       Loopback interface (default ${DEFAULT_BRIDGE_HOST})
  --mirror     Push this local directory to the game when it connects
  --server     Game server for mirror pushes (default "home")
  --help, -h   Show this text

Then in Bitburner: Options -> Remote API -> set the same host and port.
`;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

function parsePort(raw: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`invalid port ${JSON.stringify(raw)}`);
  }
  return port;
}

function formatSeen(ms: number | null): string {
  return ms === null ? "never" : new Date(ms).toISOString();
}

function stateLine(server: BridgeServer): string {
  const state = server.state;
  return (
    `connected=${String(state.connected)} ` +
    `connects=${String(state.connectCount)} ` +
    `disconnects=${String(state.disconnectCount)} ` +
    `reconnects=${String(state.reconnectCount)} ` +
    `pending=${String(state.pendingRequests)} ` +
    `lastSeen=${formatSeen(state.lastSeenAt)}`
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      port: { type: "string", short: "p" },
      host: { type: "string" },
      mirror: { type: "string" },
      server: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: false,
  });

  if (values.help === true) {
    console.log(HELP);
    return;
  }

  const host = values.host ?? DEFAULT_BRIDGE_HOST;
  if (!LOOPBACK.has(host)) {
    throw new Error(`refusing to bind ${JSON.stringify(host)}: the bridge is localhost-only (U9)`);
  }
  const port = parsePort(values.port ?? process.env["BRIDGE_PORT"] ?? String(DEFAULT_BRIDGE_PORT));
  const mirrorDir = values.mirror;
  const mirrorServer = values.server ?? "home";

  const server = await startBridge({ host, port });
  console.log(`bridge: listening on ${server.url}`);
  console.log(
    `bridge: in Bitburner use Options -> Remote API with hostname ${server.host} and port ${String(server.port)}`,
  );
  console.log(`bridge: state ${stateLine(server)}`);

  server.onConnection((connected) => {
    if (connected) {
      console.log(`bridge: game connected; state ${stateLine(server)}`);
      if (mirrorDir !== undefined) {
        void mirrorRepo(server, { localDir: mirrorDir, server: mirrorServer })
          .then((result) => {
            console.log(
              `bridge: mirror pushed ${String(result.pushed.length)} file(s) ` +
                `(${String(result.bytes)} bytes); ${String(result.gameOnly.length)} game-only file(s) left untouched`,
            );
          })
          .catch((error: unknown) => {
            console.error(
              `bridge: mirror failed: ${error instanceof Error ? error.message : String(error)}`,
            );
          });
      }
      return;
    }
    console.log(`bridge: game disconnected; state ${stateLine(server)}`);
    console.log("bridge: waiting for the game to reconnect");
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`bridge: ${signal} received; stopping`);
    await server.stop();
    console.log(`bridge: stopped; state ${stateLine(server)}`);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

void main().catch((error: unknown) => {
  console.error(`bridge: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
