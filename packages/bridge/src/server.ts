import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { DEFAULT_REQUEST_TIMEOUT_MS, GameConnection } from "./connection";
import type { BridgeMethod } from "./protocol";

/** Localhost only (U9). */
export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
/** Matches the game's documented example port. */
export const DEFAULT_BRIDGE_PORT = 12_525;

export interface BridgeServerOptions {
  /** 0 asks the OS for an ephemeral port (tests, smoke runs). */
  readonly port?: number;
  readonly host?: string;
  readonly requestTimeoutMs?: number;
  /** Injectable clock; defaults to `Date.now`. */
  readonly now?: () => number;
}

export interface BridgeState {
  readonly listening: boolean;
  readonly host: string;
  readonly port: number;
  readonly connected: boolean;
  readonly lastSeenAt: number | null;
  readonly connectCount: number;
  readonly disconnectCount: number;
  readonly reconnectCount: number;
  readonly pendingRequests: number;
}

/**
 * The Remote API server the game dials into.
 *
 * The game is the WebSocket client, so there is no handshake to perform: the
 * upgrade completing is the handshake. The server keeps exactly one active
 * connection. A second connection replaces the first deliberately, because a
 * reloaded game can leave a half-open socket behind that would otherwise keep
 * stealing requests.
 *
 * Disconnects are routine (B5), not exceptional. Counts are kept for the CLI
 * and UI; in-flight requests are rejected so no caller waits forever.
 */
export class BridgeServer {
  readonly #host: string;
  readonly #requestedPort: number;
  readonly #requestTimeoutMs: number;
  readonly #now: () => number;
  readonly #connectionHandlers: ((connected: boolean) => void)[] = [];

  #wss: WebSocketServer | undefined;
  #connection: GameConnection | undefined;
  #listening = false;
  #port: number;
  #lastSeenAt: number | null = null;
  #connectCount = 0;
  #disconnectCount = 0;
  #reconnectCount = 0;

  public constructor(options: BridgeServerOptions = {}) {
    this.#host = options.host ?? DEFAULT_BRIDGE_HOST;
    this.#requestedPort = options.port ?? DEFAULT_BRIDGE_PORT;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.#now = options.now ?? Date.now;
    this.#port = this.#requestedPort;
  }

  public get host(): string {
    return this.#host;
  }

  /** The bound port. Before `start()` this is the requested port (possibly 0). */
  public get port(): number {
    return this.#port;
  }

  public get url(): string {
    const host = this.#host.includes(":") ? `[${this.#host}]` : this.#host;
    return `ws://${host}:${String(this.#port)}`;
  }

  public get connected(): boolean {
    return this.#connection?.connected ?? false;
  }

  /** The current game connection, if any. */
  public get connection(): GameConnection | undefined {
    return this.#connection;
  }

  public get state(): BridgeState {
    return {
      listening: this.#listening,
      host: this.#host,
      port: this.#port,
      connected: this.connected,
      lastSeenAt: this.#connection?.lastSeenAt ?? this.#lastSeenAt,
      connectCount: this.#connectCount,
      disconnectCount: this.#disconnectCount,
      reconnectCount: this.#reconnectCount,
      pendingRequests: this.#connection?.pendingCount ?? 0,
    };
  }

  /** Subscribe to connect/disconnect transitions. Returns an unsubscribe function. */
  public onConnection(handler: (connected: boolean) => void): () => void {
    this.#connectionHandlers.push(handler);
    return () => {
      const index = this.#connectionHandlers.indexOf(handler);
      if (index >= 0) {
        this.#connectionHandlers.splice(index, 1);
      }
    };
  }

  /** Listen and resolve with the actual bound port. */
  public async start(): Promise<number> {
    if (this.#wss !== undefined) {
      return this.#port;
    }

    const wss = new WebSocketServer({
      port: this.#requestedPort,
      host: this.#host,
    });
    this.#wss = wss;
    wss.on("connection", (socket) => this.#accept(socket));
    // Listener errors during startup are handled by the promise below; after
    // startup an error must not crash the process.
    wss.on("error", () => undefined);

    try {
      await new Promise<void>((resolve, reject) => {
        const onListening = (): void => {
          wss.off("error", onError);
          resolve();
        };
        const onError = (error: Error): void => {
          wss.off("listening", onListening);
          reject(error);
        };
        wss.once("listening", onListening);
        wss.once("error", onError);
      });
    } catch (error) {
      this.#wss = undefined;
      try {
        wss.close();
      } catch {
        // The failed server has nothing to close.
      }
      throw error;
    }

    this.#port = (wss.address() as AddressInfo).port;
    this.#listening = true;
    return this.#port;
  }

  /**
   * Send one request to the connected game and wait for its correlated reply.
   * Rejects immediately when no game is connected.
   */
  public request<T = unknown>(method: BridgeMethod, params?: unknown): Promise<T> {
    const connection = this.#connection;
    if (connection === undefined || !connection.connected) {
      return Promise.reject(new Error("bridge: game is not connected"));
    }
    return connection.request<T>(method, params);
  }

  /** Close the game socket and stop listening. Idempotent. */
  public async stop(): Promise<void> {
    const connection = this.#connection;
    if (connection !== undefined) {
      connection.terminate("bridge: stopping");
    }
    this.#connection = undefined;
    this.#listening = false;

    const wss = this.#wss;
    this.#wss = undefined;
    if (wss === undefined) {
      return;
    }
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  }

  #accept(socket: WebSocket): void {
    const previous = this.#connection;
    const now = this.#now();
    const connection = new GameConnection(socket, {
      requestTimeoutMs: this.#requestTimeoutMs,
      now: this.#now,
    });

    this.#connection = connection;
    this.#connectCount += 1;
    if (this.#connectCount > 1) {
      this.#reconnectCount += 1;
    }
    this.#lastSeenAt = now;

    connection.onClose((closed) => {
      if (this.#connection !== closed) {
        return;
      }
      this.#connection = undefined;
      this.#disconnectCount += 1;
      this.#lastSeenAt = closed.lastSeenAt;
      this.#emitConnectionState(false);
    });

    // Replace after wiring the new connection so the old close handler cannot
    // clear the new state.
    if (previous !== undefined) {
      previous.terminate("bridge: replaced by a new game connection");
    }
    this.#emitConnectionState(true);
  }

  #emitConnectionState(connected: boolean): void {
    for (const handler of [...this.#connectionHandlers]) {
      try {
        handler(connected);
      } catch {
        // UI/CLI bookkeeping must not break the socket state machine.
      }
    }
  }
}

/** Convenience wrapper: construct, bind, and return a running server. */
export async function startBridge(options: BridgeServerOptions = {}): Promise<BridgeServer> {
  const server = new BridgeServer(options);
  await server.start();
  return server;
}
