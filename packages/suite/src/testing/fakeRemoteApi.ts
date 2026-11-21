import { WebSocket, WebSocketServer } from "ws";
import type { AddressInfo } from "node:net";
import { N } from "./numbers.ts";

/** Extensions the game accepts for pushed files: script and text files. */
const VALID_EXTENSION = /\.(js|jsx|ts|tsx|script|txt|json)$/;
/** Static text served for getDefinitionFile. */
const DEFINITION_FILE = "declare interface NS {}\n";
const SAVE_IDENTIFIER = "fake-save-identifier";

export const METHODS = [
  "pushFile",
  "getFile",
  "getFileMetadata",
  "deleteFile",
  "getFileNames",
  "getAllFiles",
  "getAllFileMetadata",
  "calculateRam",
  "getDefinitionFile",
  "getSaveFile",
  "getAllServers",
] as const;
export type RemoteMethod = (typeof METHODS)[number];

export interface FileMetadata {
  filename: string;
  atime: number;
  btime: number;
  mtime: number;
}

export interface RemoteServerInfo {
  hostname: string;
  hasAdminRights: boolean;
  purchasedByPlayer: boolean;
}

export interface SaveFileResult {
  identifier: string;
  binary: boolean;
  /**
   * The save payload. JSON has no byte type: when `binary` is true the game
   * sends one character per byte (char codes 0-255), not base64. A JSON string
   * preserves those code points, so the receiver recovers the exact bytes with
   * `charCodeAt`; base64 would be an invented second encoding the game does not use.
   */
  save: string;
}

export interface FakeRemoteApiOptions {
  servers?: RemoteServerInfo[];
  /** Text returned by getSaveFile when the save is not binary. */
  saveString?: string;
  /** Bytes returned by getSaveFile when the save is binary. */
  saveBytes?: Uint8Array;
  /** Whether getSaveFile reports a binary save. Defaults to true. */
  binary?: boolean;
  /** Per-line RAM cost used by calculateRam. */
  ramPerLine?: number;
}

interface RemoteFile {
  content: string;
  atime: number;
  btime: number;
  mtime: number;
}

interface RpcRequest {
  jsonrpc: string;
  id: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

type RpcId = number | string | null;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** JSON-RPC ids are strings, numbers or null; anything else is not a usable id. */
function requestId(body: Record<string, unknown>): RpcId {
  const id = body["id"];
  return typeof id === "string" || typeof id === "number" || id === null ? id : null;
}

class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export interface FakeRemoteApi {
  /** Starts listening on a loopback ephemeral port and resolves the ws:// URL. */
  start(): Promise<string>;
  stop(): Promise<void>;
  /** Files currently held for `server`, for assertions. */
  fileNames(server: string): string[];
}

function stringParam(params: Record<string, unknown> | undefined, key: string): string {
  const value = params?.[key];
  if (typeof value !== "string") {
    throw new RpcError(N.jsonRpcInvalidParams, `Missing or invalid param: ${key}`);
  }
  return value;
}

function checkFilename(filename: string): void {
  if (!VALID_EXTENSION.test(filename)) {
    throw new RpcError(
      N.jsonRpcInvalidParams,
      `Invalid file extension for ${filename}: expected a script or text file`,
    );
  }
}

/**
 * A stand-in for the game's Remote API endpoint, speaking JSON-RPC over a
 * WebSocket. Method names, parameter names and result shapes follow the game's
 * documented envelopes. The file map below belongs to this simulated game
 * endpoint only; it is never reachable from the fake NS.
 */
export function createFakeRemoteApi(options: FakeRemoteApiOptions = {}): FakeRemoteApi {
  const servers = options.servers ?? [
    { hostname: "home", hasAdminRights: true, purchasedByPlayer: false },
  ];
  const saveBytes = options.saveBytes ?? new Uint8Array([N.one, N.two]);
  const saveString = options.saveString ?? '{"version":1}';
  const binary = options.binary ?? true;
  const ramPerLine = options.ramPerLine ?? N.one;
  const store = new Map<string, Map<string, RemoteFile>>();
  let tick = N.fileTimeStart;
  let wss: WebSocketServer | undefined;

  const filesOf = (server: string): Map<string, RemoteFile> => {
    if (!servers.some((s) => s.hostname === server)) {
      throw new RpcError(N.jsonRpcServerError, `Server not found: ${server}`);
    }
    let files = store.get(server);
    if (!files) {
      files = new Map();
      store.set(server, files);
    }
    return files;
  };
  const fileOf = (server: string, filename: string): RemoteFile => {
    const file = filesOf(server).get(filename);
    if (!file) {
      throw new RpcError(N.jsonRpcServerError, `File not found: ${filename} on ${server}`);
    }
    return file;
  };
  const stamp = (): number => tick++ * N.thousand;
  const metadata = (filename: string, file: RemoteFile): FileMetadata => ({
    filename,
    atime: file.atime,
    btime: file.btime,
    mtime: file.mtime,
  });

  const handlers: Record<RemoteMethod, (params?: Record<string, unknown>) => unknown> = {
    pushFile(params) {
      const filename = stringParam(params, "filename");
      const content = stringParam(params, "content");
      const files = filesOf(stringParam(params, "server"));
      checkFilename(filename);
      const now = stamp();
      const existing = files.get(filename);
      files.set(filename, {
        content,
        atime: existing?.atime ?? now,
        btime: existing?.btime ?? now,
        mtime: now,
      });
      return "OK";
    },
    getFile: (params) => {
      const file = fileOf(stringParam(params, "server"), stringParam(params, "filename"));
      file.atime = stamp();
      return file.content;
    },
    getFileMetadata(params) {
      const filename = stringParam(params, "filename");
      return metadata(filename, fileOf(stringParam(params, "server"), filename));
    },
    deleteFile(params) {
      const filename = stringParam(params, "filename");
      const files = filesOf(stringParam(params, "server"));
      fileOf(stringParam(params, "server"), filename);
      files.delete(filename);
      return "OK";
    },
    getFileNames: (params) => [...filesOf(stringParam(params, "server")).keys()].sort(),
    getAllFiles: (params) => {
      const files = filesOf(stringParam(params, "server"));
      return [...files.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([filename, file]) => {
          file.atime = stamp();
          return { filename, content: file.content };
        });
    },
    getAllFileMetadata: (params) =>
      [...filesOf(stringParam(params, "server")).entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([filename, file]) => metadata(filename, file)),
    calculateRam(params) {
      const content = fileOf(
        stringParam(params, "server"),
        stringParam(params, "filename"),
      ).content;
      return content.split("\n").filter((line) => line.trim()).length * ramPerLine;
    },
    getDefinitionFile: () => DEFINITION_FILE,
    getSaveFile: (): SaveFileResult => ({
      identifier: SAVE_IDENTIFIER,
      binary,
      save: binary
        ? Array.from(saveBytes, (byte) => String.fromCharCode(byte)).join("")
        : saveString,
    }),
    getAllServers: () => servers.map((s) => ({ ...s })),
  };

  const errorReply = (id: RpcId, code: number, message: string) => ({
    jsonrpc: N.jsonRpcVersion,
    id,
    error: message,
    code,
  });

  const invalidRequest = (id: RpcId) => errorReply(id, N.jsonRpcInvalidRequest, "Invalid Request");

  const respond = (raw: string): unknown => {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return invalidRequest(null);
    }
    if (!isPlainObject(body)) {
      // Arrays, null, strings and numbers are valid JSON but not JSON-RPC requests.
      return invalidRequest(null);
    }
    const id = requestId(body);
    const method = body["method"];
    if (typeof method !== "string" || method.length === N.zero) {
      return invalidRequest(id);
    }
    const params = body["params"];
    if (params !== undefined && !isPlainObject(params)) {
      return errorReply(id, N.jsonRpcInvalidParams, "Invalid params");
    }
    const request: RpcRequest = {
      jsonrpc: typeof body["jsonrpc"] === "string" ? body["jsonrpc"] : N.jsonRpcVersion,
      id,
      method,
    };
    if (params !== undefined) {
      request.params = params;
    }
    try {
      if (!(METHODS as readonly string[]).includes(request.method)) {
        throw new RpcError(N.jsonRpcMethodNotFound, `Method not found: ${request.method}`);
      }
      const result = handlers[request.method as RemoteMethod](request.params);
      return { jsonrpc: N.jsonRpcVersion, id: request.id, result };
    } catch (error) {
      if (!(error instanceof RpcError)) {
        throw error;
      }
      return errorReply(request.id, error.code, error.message);
    }
  };

  return {
    start: () =>
      new Promise((resolve, reject) => {
        const server = new WebSocketServer({ host: N.loopbackHost, port: N.loopbackPort });
        wss = server;
        server.on("connection", (socket) => {
          socket.on("message", (data) => {
            socket.send(JSON.stringify(respond(String(data))));
          });
        });
        server.once("error", reject);
        server.once("listening", () => {
          resolve(`ws://${N.loopbackHost}:${String((server.address() as AddressInfo).port)}`);
        });
      }),
    stop: () =>
      new Promise((resolve) => {
        if (!wss) {
          resolve();
          return;
        }
        for (const client of wss.clients) {
          client.terminate();
        }
        wss.close(() => {
          resolve();
        });
      }),
    fileNames: (server) => [...filesOf(server).keys()].sort(),
  };
}

export interface RemoteClient {
  /** Sends one request and resolves its `result`; rejects with the server's error message. */
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  /** Sends a raw text frame and resolves the next reply, including id-less error replies. */
  sendRaw(payload: string): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

/** Minimal test client for the fake endpoint: one in-flight request at a time per id. */
export function connectRemoteClient(url: string): Promise<RemoteClient> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const waiting = new Map<number, (message: Record<string, unknown>) => void>();
    const rawWaiters: ((message: Record<string, unknown>) => void)[] = [];
    let nextId = N.one;
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as Record<string, unknown>;
      const raw = rawWaiters.shift();
      if (raw) {
        raw(message);
        return;
      }
      const id = message["id"];
      if (typeof id !== "number") {
        return;
      }
      const done = waiting.get(id);
      waiting.delete(id);
      done?.(message);
    });
    socket.once("error", reject);
    socket.once("open", () => {
      resolve({
        call: (method, params) =>
          new Promise((ok, fail) => {
            const id = nextId++;
            waiting.set(id, (message) => {
              const error = message["error"];
              if (typeof error === "string") {
                fail(Object.assign(new Error(error), { code: message["code"] }));
              } else if (error !== undefined) {
                fail(new Error(`Malformed error reply: ${JSON.stringify(error)}`));
              } else {
                ok(message["result"]);
              }
            });
            socket.send(JSON.stringify({ jsonrpc: N.jsonRpcVersion, id, method, params }));
          }),
        sendRaw: (payload) =>
          new Promise((ok) => {
            rawWaiters.push(ok);
            socket.send(payload);
          }),
        close: () =>
          new Promise((done) => {
            socket.once("close", () => {
              done();
            });
            socket.close();
          }),
      });
    });
  });
}
