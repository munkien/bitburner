import { WebSocket } from "ws";
import { isBridgeMethod, parseResponseText, type BridgeMethod, type RfaRequest } from "./protocol";

/** The game answers slowly when its event loop is busy; 10s is generous. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

type SocketData = string | Buffer | ArrayBuffer | Buffer[];

export interface GameConnectionOptions {
  readonly requestTimeoutMs?: number;
  /** Injectable clock; defaults to `Date.now`. */
  readonly now?: () => number;
}

export class BridgeRequestTimeoutError extends Error {
  public readonly method: string;
  public readonly timeoutMs: number;

  public constructor(method: string, timeoutMs: number) {
    super(`bridge: ${method} timed out after ${String(timeoutMs)}ms`);
    this.name = "BridgeRequestTimeoutError";
    this.method = method;
    this.timeoutMs = timeoutMs;
  }
}

interface PendingRequest {
  readonly method: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * One accepted game socket.
 *
 * The bridge issues requests and the game answers, so correlation is by the
 * numeric id the bridge assigned. Each request has its own timer; a response
 * with an unknown id (or a frame that is not a response at all) is ignored.
 * Closing the socket rejects everything still in flight, which is what makes
 * B5's "disconnect is routine" behaviour safe.
 */
export class GameConnection {
  readonly #socket: WebSocket;
  readonly #requestTimeoutMs: number;
  readonly #now: () => number;
  readonly #pending = new Map<number, PendingRequest>();
  readonly #closeHandlers: ((connection: GameConnection) => void)[] = [];
  #nextId = 1;
  #disposed = false;
  #lastSeenAt: number;

  public constructor(socket: WebSocket, options: GameConnectionOptions = {}) {
    this.#socket = socket;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.#now = options.now ?? Date.now;
    this.#lastSeenAt = this.#now();

    socket.on("message", (data) => this.#onMessage(data));
    socket.on("close", () => this.#dispose("bridge: game disconnected"));
    // A socket error is always followed by close; without a listener `ws` would
    // emit an unhandled error event.
    socket.on("error", () => undefined);
  }

  public get connected(): boolean {
    return !this.#disposed && this.#socket.readyState === WebSocket.OPEN;
  }

  /** Timestamp of the last inbound frame, or of the accept when none arrived. */
  public get lastSeenAt(): number {
    return this.#lastSeenAt;
  }

  public get pendingCount(): number {
    return this.#pending.size;
  }

  public get requestTimeoutMs(): number {
    return this.#requestTimeoutMs;
  }

  /** Registers a close handler. Returns an unsubscribe function. */
  public onClose(handler: (connection: GameConnection) => void): () => void {
    this.#closeHandlers.push(handler);
    return () => {
      const index = this.#closeHandlers.indexOf(handler);
      if (index >= 0) {
        this.#closeHandlers.splice(index, 1);
      }
    };
  }

  /**
   * Issue one Remote API request and resolve with the game's `result`.
   *
   * `deleteFile` is excluded at the type level and rejected at runtime: C2 says
   * the bridge never deletes a game file.
   */
  public request<T = unknown>(method: BridgeMethod, params?: unknown): Promise<T> {
    if (!isBridgeMethod(method)) {
      return Promise.reject(
        new Error(`bridge: ${String(method)} is not a permitted bridge method (C2)`),
      );
    }
    if (!this.connected) {
      return Promise.reject(new Error("bridge: game is not connected"));
    }

    const id = this.#nextId++;
    const message: RfaRequest =
      params === undefined
        ? { jsonrpc: "2.0", id, method }
        : { jsonrpc: "2.0", id, method, params };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new BridgeRequestTimeoutError(method, this.#requestTimeoutMs));
      }, this.#requestTimeoutMs);

      this.#pending.set(id, {
        method,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      try {
        this.#socket.send(JSON.stringify(message), (error) => {
          if (!error) {
            return;
          }
          const pending = this.#pending.get(id);
          if (pending === undefined) {
            return;
          }
          clearTimeout(pending.timer);
          this.#pending.delete(id);
          pending.reject(error);
        });
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** Close gracefully and reject any in-flight requests. Idempotent. */
  public close(reason = "bridge: connection closed"): void {
    const wasOpen = this.#socket.readyState === WebSocket.OPEN;
    this.#dispose(reason);
    if (wasOpen) {
      this.#socket.close(1000, "bridge closing");
    }
  }

  /** Drop the socket immediately and reject any in-flight requests. Idempotent. */
  public terminate(reason = "bridge: connection terminated"): void {
    this.#dispose(reason);
    this.#socket.terminate();
  }

  #onMessage(data: SocketData): void {
    this.#lastSeenAt = this.#now();
    const response = parseResponseText(decode(data));
    if (response === null || typeof response.id !== "number") {
      return;
    }
    const pending = this.#pending.get(response.id);
    if (pending === undefined) {
      return;
    }
    this.#pending.delete(response.id);
    clearTimeout(pending.timer);
    if ("error" in response) {
      pending.reject(new Error(response.error));
    } else {
      pending.resolve(response.result);
    }
  }

  #dispose(reason: string): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;

    const error = new Error(reason);
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.#pending.clear();

    for (const handler of [...this.#closeHandlers]) {
      try {
        handler(this);
      } catch {
        // A bookkeeping handler must never prevent the remaining handlers or a
        // pending request from being cleaned up.
      }
    }
    this.#closeHandlers.length = 0;
  }
}

function decode(data: SocketData): string {
  if (typeof data === "string") {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  return Buffer.from(new Uint8Array(data)).toString("utf8");
}
