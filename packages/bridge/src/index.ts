#!/usr/bin/env node
/**
 * Bridge CLI.
 *
 *   npm run bridge -- --port 12525
 *
 * The game dials this process from Options -> Remote API; the bridge listens.
 * Bind loopback only (U9): nothing leaves the machine.
 *
 * Optional continuous mirror:
 *
 *   npm run bridge -- --port 12525 --mirror ./game-upload
 *
 * On every connect the bridge rebuilds the upload directory, pushes files whose
 * content differs from the game's tree, and writes one restart request. It also
 * watches `packages/suite/src` (recursive) and the root `config.json`, rebuilding
 * and pushing changed files after a 250 ms debounce. The in-game supervisor
 * consumes `/data/restart.request.json`.
 *
 * The CLI has no third-party argument parser and no runtime network calls
 * beyond the local WebSocket server.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  createMirror,
  defaultPrepare,
  MissingMirrorDirectoryError,
  type Mirror,
} from "./mirror-runner";
import { DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT, startBridge, type BridgeServer } from "./server";

const HELP = `bridge — Bitburner Remote API server

Usage:
  npm run bridge -- [--port <port>] [--host <loopback>] [--mirror <dir>]
                      [--server <game-server>]

Options:
  --port, -p   TCP port to listen on (default ${String(DEFAULT_BRIDGE_PORT)}; 0 = ephemeral)
  --host       Loopback interface (default ${DEFAULT_BRIDGE_HOST})
  --mirror     Rebuild, push and watch this upload directory (--mirror <dir>)
  --server     Game server for mirror pushes (default "home")
  --help, -h   Show this text

Then in Bitburner: Options -> Remote API -> set the same host and port.
Run main.ts in-game; on a home that fits the full stack it spawns bootstrap/supervisor.ts, which consumes /data/restart.request.json.
`;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

/** Repo root, resolved from this module (packages/bridge/src/index.ts). */
export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
export const DEFAULT_WATCH_DIR = path.join(REPO_ROOT, "packages", "suite", "src");
export const DEFAULT_CONFIG_FILE = path.join(REPO_ROOT, "config.json");

/** Rebuild the upload directory (injected in tests, spawned in the CLI). */
export type Prepare = (mirrorDir: string) => Promise<void> | void;

export interface RunBridgeOptions {
  readonly host?: string;
  readonly port?: number;
  /**
   * Upload directory to rebuild/push/watch. When omitted the bridge is
   * server-only (today's behaviour without `--mirror`).
   */
  readonly mirrorDir?: string;
  /** Source directory watched recursively. Defaults to packages/suite/src. */
  readonly watchDir?: string;
  /** Extra files watched non-recursively. Defaults to the root config.json. */
  readonly watchFiles?: readonly string[];
  /** Injected rebuild step; defaults to spawning tools/push.mjs. */
  readonly prepare?: Prepare;
  /** Game server targeted by pushes (the CLI's `--server`). Defaults to "home". */
  readonly server?: string;
  readonly debounceMs?: number;
  readonly log?: (line: string) => void;
  readonly logError?: (line: string) => void;
  /** Use an already-started bridge (tests); otherwise runBridge starts one. */
  readonly bridge?: BridgeServer;
}

export interface RunningBridge {
  readonly server: BridgeServer;
  /** Alias for `server` (the already-started bridge). */
  readonly bridge: BridgeServer;
  readonly url: string;
  readonly mirror: Mirror | undefined;
  readonly stop: () => Promise<void>;
}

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

/**
 * Start the bridge and (when `mirrorDir` is given) the mirror watcher.
 *
 * Exported so tests can drive the exact CLI wiring with a fake game client,
 * an ephemeral port, a temp upload directory and an injected prepare step.
 */
export async function runBridge(options: RunBridgeOptions = {}): Promise<RunningBridge> {
  const log = options.log ?? ((line: string) => console.log(line));
  const logError = options.logError ?? ((line: string) => console.error(line));

  const bridge =
    options.bridge ??
    (await startBridge({
      ...(options.host === undefined ? {} : { host: options.host }),
      ...(options.port === undefined ? {} : { port: options.port }),
    }));

  log(`bridge: listening on ${bridge.url}`);
  log(
    `bridge: in Bitburner use Options -> Remote API with hostname ${bridge.host} and port ${String(bridge.port)}`,
  );

  const server = options.server ?? "home";
  const prepare: Prepare = options.prepare ?? ((dir: string) => defaultPrepare(dir, REPO_ROOT));
  let mirror: Mirror | undefined;

  if (options.mirrorDir !== undefined) {
    const mirrorDir = path.resolve(options.mirrorDir);
    mirror = createMirror({
      server: bridge,
      outDir: mirrorDir,
      watchDir: options.watchDir ?? DEFAULT_WATCH_DIR,
      watchFiles: options.watchFiles ?? [DEFAULT_CONFIG_FILE],
      gameServer: server,
      prepare: () => prepare(mirrorDir),
      ...(options.debounceMs === undefined ? {} : { debounceMs: options.debounceMs }),
      log,
    });
    mirror.startWatching();
  }

  const unsubscribe = bridge.onConnection((connected) => {
    if (connected) {
      log(`bridge: game connected; state ${stateLine(bridge)}`);
      if (mirror !== undefined) {
        void mirror
          .pushAll()
          .then((result) => {
            log(
              `bridge: mirror pushed ${String(result.files)} file(s) (${String(result.bytes)} bytes); ` +
                `${result.restart ? "restart requested" : "no changed files, no restart"}`,
            );
          })
          .catch((error: unknown) => {
            if (error instanceof MissingMirrorDirectoryError) {
              mirror?.stop();
              logError(
                `bridge: ${error.message}; watcher stopped (the bridge server keeps running)`,
              );
              return;
            }
            logError(
              `bridge: mirror failed: ${error instanceof Error ? error.message : String(error)}; ` +
                "no restart requested, waiting for the next change or reconnect",
            );
          });
      }
      return;
    }
    log(`bridge: game disconnected; state ${stateLine(bridge)}`);
    log("bridge: waiting for the game to reconnect");
  });

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) {
      return;
    }
    stopped = true;
    mirror?.stop();
    unsubscribe();
    await bridge.stop();
  };

  return { server: bridge, bridge, url: bridge.url, mirror, stop };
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

  const running = await runBridge({
    host,
    port,
    ...(mirrorDir === undefined ? {} : { mirrorDir }),
    server: mirrorServer,
  });
  console.log(`bridge: state ${stateLine(running.server)}`);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`bridge: ${signal} received; stopping`);
    await running.stop();
    console.log(`bridge: stopped; state ${stateLine(running.server)}`);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

// Only run the CLI when this module is the entrypoint; tests import runBridge.
const entrypoint = process.argv[1];
if (entrypoint !== undefined && path.resolve(entrypoint) === fileURLToPath(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(`bridge: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
