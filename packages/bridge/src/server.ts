import { WebSocketServer, type WebSocket } from "ws";
import type { AddressInfo } from "node:net";
import type { RfaRequest } from "./protocol";

/**
 * The Remote API server the game dials into.
 *
 * - One accepted connection at a time (the game opens one socket). A new
 *   connection replaces the old one deliberately: after a reload the old socket
 *   may be half-open and would otherwise keep stealing requests.
 * - Every request carries a numeric id; responses are matched by id with a
 *   timeout so a dead game cannot hang the caller forever.
 */
export interface BridgeServerOptions {
  readonly port: number;
  readonly host?: string;
  readonly requestTimeoutMs?: number;
}

export interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

export class BridgeServer {
  readonly #options: Required<BridgeServerOptions>;
  #wss: WebSocketServer | undefined;
  #socket: WebSocket | undefined;
  #nextId = 1;
  readonly #pending = new Map<number, Pending>();
  readonly #connectionHandlers: ((connected: boolean) => void)[] = [];

  constructor(options: BridgeServerOptions) {
    this.#options = {
      host: "127.0.0.1",
      requestTimeoutMs: 10_000,
      ...options,
    };
  }

  get connected(): boolean {
    return this.#socket !== undefined && this.#socket.readyState === 1;
  }

  onConnection(handler: (connected: boolean) => void): void {
    this.#connectionHandlers.push(handler);
  }

  async start(): Promise<number> {
    const wss = new WebSocketServer({ port: this.#options.port, host: this.#options.host });
    this.#wss = wss;
    wss.on("connection", (socket) => this.#accept(socket));
    await new Promise<void>((resolve, reject) => {
      wss.once("listening", resolve);
      wss.once("error", reject);
    });
    const address = wss.address() as AddressInfo;
    return address.port;
  }

  #accept(socket: WebSocket): void {
    if (this.#socket !== undefined) {
      this.#socket.removeAllListeners();
      this.#socket.terminate();
    }
    this.#socket = socket;
    this.#emitConnected(true);
    socket.on("message", (data) => this.#onMessage(data.toString()));
    socket.on("close", () => {
      if (this.#socket === socket) {
        this.#socket = undefined;
        this.#emitConnected(false);
      }
      this.#rejectAll(new Error("bridge: game disconnected"));
    });
    socket.on("error", () => {
      /* close follows */
    });
  }

  #onMessage(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    // A response only needs a numeric id; it has no method.
    if (typeof parsed !== "object" || parsed === null) {
      return;
    }
    const response = parsed as { id?: unknown; result?: unknown; error?: unknown };
    if (typeof response.id !== "number") {
      return;
    }
    const pending = this.#pending.get(response.id);
    if (pending === undefined) {
      return;
    }
    this.#pending.delete(response.id);
    clearTimeout(pending.timer);
    if ("error" in response && response.error !== undefined) {
      pending.reject(new Error(String(response.error)));
    } else {
      pending.resolve(response.result);
    }
  }

  #emitConnected(connected: boolean): void {
    for (const handler of this.#connectionHandlers) {
      handler(connected);
    }
  }

  #rejectAll(error: Error): void {
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.#pending.delete(id);
    }
  }

  /** Send one request and wait for the game's reply. */
  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    const socket = this.#socket;
    if (socket === undefined || socket.readyState !== 1) {
      return Promise.reject(new Error("bridge: game is not connected"));
    }
    const id = this.#nextId++;
    const message: RfaRequest = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params === undefined ? {} : { params }),
    };
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`bridge: ${method} timed out after ${this.#options.requestTimeoutMs}ms`));
      }, this.#options.requestTimeoutMs);
      this.#pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      socket.send(JSON.stringify(message), (error) => {
        if (error !== undefined && error !== null) {
          clearTimeout(timer);
          this.#pending.delete(id);
          reject(error);
        }
      });
    });
  }

  async stop(): Promise<void> {
    this.#rejectAll(new Error("bridge: stopping"));
    if (this.#socket !== undefined) {
      this.#socket.close();
      this.#socket = undefined;
    }
    const wss = this.#wss;
    this.#wss = undefined;
    if (wss !== undefined) {
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  }
}
