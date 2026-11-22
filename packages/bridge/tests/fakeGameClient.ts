import { WebSocket } from "ws";
import {
  OK_RESULT,
  errorResponse,
  hasGameExtension,
  parseRequestText,
  successResponse,
  type Method,
  type RemoteFileEntry,
  type RemoteFileMetadata,
  type RemoteServerInfo,
  type RfaRequest,
  type RfaResponse,
} from "../src/protocol";
import type { SaveFileResult } from "../src/save";

/**
 * A fake **game-side** Remote API client.
 *
 * This is the corrected counterpart to `packages/suite/src/testing/fakeRemoteApi.ts`,
 * which is a WebSocket *server* (tool-as-client). The real game is the WebSocket
 * client: it dials the bridge and answers requests. This fake does the same, so
 * bridge tests exercise the real direction (B1).
 *
 * It keeps an in-memory per-server file map, implements all eleven v3.0.1
 * methods (including `deleteFile`, so tests can prove the bridge never calls
 * it), and records every request and raw frame for assertions.
 */

interface StoredFile {
  content: string;
  atime: number;
  btime: number;
  mtime: number;
}

export interface FakeGameClientOptions {
  readonly servers?: readonly RemoteServerInfo[];
  /** Text save returned when `binary` is false. */
  readonly saveString?: string;
  /** Bytes returned when `binary` is true (one character per byte on the wire). */
  readonly saveBytes?: Uint8Array;
  readonly binary?: boolean;
  readonly identifier?: string;
  readonly definitionFile?: string;
  readonly ramPerLine?: number;
  /** Set false to model a game that stops answering (timeout tests). */
  readonly autoRespond?: boolean;
  /**
   * Delay before each reply. A function receives the request and its 0-based
   * index, so a test can answer the second request first (id-correlation test).
   */
  readonly responseDelayMs?: number | ((request: RfaRequest | null, index: number) => number);
  readonly now?: () => number;
}

export interface FakeGameClient {
  /** Dial the bridge and resolve once the socket is open. */
  connect(url: string): Promise<void>;
  close(): Promise<void>;
  readonly connected: boolean;
  /** Valid requests observed, in arrival order. */
  readonly requests: readonly RfaRequest[];
  /** Every text frame observed, including malformed ones. */
  readonly rawFrames: readonly string[];
  /** Methods that produced a handler call (e.g. pushFile, deleteFile). */
  readonly calls: readonly Method[];
  /** Send an arbitrary frame from the game to the bridge. */
  sendRaw(raw: string): void;
  /** Parse and answer one request without a socket. */
  respondTo(raw: string): RfaResponse;
  /** Seed a file so the mirror sees a pre-existing game state. */
  seedFile(server: string, filename: string, content: string): void;
  /** Current file names on a server, sorted. */
  fileNames(server?: string): string[];
  /** Current content map on a server (name -> content). */
  files(server?: string): Map<string, string>;
  file(server: string, filename: string): string | undefined;
}

export function createFakeGameClient(options: FakeGameClientOptions = {}): FakeGameClient {
  const servers: RemoteServerInfo[] =
    options.servers === undefined
      ? [{ hostname: "home", hasAdminRights: true, purchasedByPlayer: false }]
      : [...options.servers];
  const binary = options.binary ?? true;
  const saveBytes = options.saveBytes ?? new Uint8Array([1, 2, 3, 255]);
  const saveString = options.saveString ?? '{"ctor":"BitburnerSaveObject"}';
  const identifier = options.identifier ?? "fake-save-identifier";
  const definitionFile = options.definitionFile ?? "declare interface NS {}\n";
  const ramPerLine = options.ramPerLine ?? 1;
  const autoRespond = options.autoRespond ?? true;
  const clock = options.now ?? Date.now;

  const store = new Map<string, Map<string, StoredFile>>();
  for (const server of servers) {
    store.set(server.hostname, new Map());
  }

  const requests: RfaRequest[] = [];
  const rawFrames: string[] = [];
  const calls: Method[] = [];
  let socket: WebSocket | undefined;
  let closeRequested: Promise<void> | undefined;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let tick = 0;

  const stamp = (): number => {
    tick += 1;
    return clock() + tick;
  };

  const serverFiles = (hostname: string): Map<string, StoredFile> => {
    const files = store.get(hostname);
    if (files === undefined) {
      throw new Error(`Invalid hostname: ${hostname}`);
    }
    return files;
  };

  const pathFor = (filename: string): string => {
    if (!hasGameExtension(filename)) {
      throw new Error(`Invalid file extension. Filename: ${filename}`);
    }
    if (filename.includes("\\") || filename.split("/").includes("..")) {
      throw new Error(`Invalid file path: ${filename}`);
    }
    const normalized = filename.startsWith("/") ? filename : `/${filename}`;
    return normalized.replace(/\/+/g, "/");
  };

  const fileFor = (hostname: string, filename: string): StoredFile => {
    const file = serverFiles(hostname).get(pathFor(filename));
    if (file === undefined) {
      throw new Error(`File does not exist. Filename: ${filename}`);
    }
    return file;
  };

  const metadata = (filename: string, file: StoredFile): RemoteFileMetadata => ({
    filename,
    atime: file.atime,
    btime: file.btime,
    mtime: file.mtime,
  });

  const stringParam = (params: Record<string, unknown> | undefined, key: string): string => {
    const value = params?.[key];
    if (typeof value !== "string") {
      throw new Error(`Missing or invalid param: ${key}`);
    }
    return value;
  };

  const handlers: Record<Method, (params: Record<string, unknown> | undefined) => unknown> = {
    pushFile(params) {
      const filename = pathFor(stringParam(params, "filename"));
      const content = stringParam(params, "content");
      const hostname = stringParam(params, "server");
      const files = serverFiles(hostname);
      const existing = files.get(filename);
      const now = stamp();
      files.set(filename, {
        content,
        atime: existing?.atime ?? now,
        btime: existing?.btime ?? now,
        mtime: now,
      });
      return OK_RESULT;
    },
    getFile(params) {
      const file = fileFor(stringParam(params, "server"), stringParam(params, "filename"));
      file.atime = stamp();
      return file.content;
    },
    getFileMetadata(params) {
      const filename = pathFor(stringParam(params, "filename"));
      return metadata(filename, fileFor(stringParam(params, "server"), filename));
    },
    deleteFile(params) {
      const hostname = stringParam(params, "server");
      const filename = pathFor(stringParam(params, "filename"));
      const files = serverFiles(hostname);
      if (!files.delete(filename)) {
        throw new Error(`File does not exist. Filename: ${filename}`);
      }
      return OK_RESULT;
    },
    getFileNames(params) {
      return [...serverFiles(stringParam(params, "server")).keys()].sort();
    },
    getAllFiles(params) {
      return [...serverFiles(stringParam(params, "server")).entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([filename, file]): RemoteFileEntry => {
          file.atime = stamp();
          return { filename, content: file.content };
        });
    },
    getAllFileMetadata(params) {
      return [...serverFiles(stringParam(params, "server")).entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([filename, file]) => metadata(filename, file));
    },
    calculateRam(params) {
      const filename = pathFor(stringParam(params, "filename"));
      if (!/\.(?:js|jsx|ts|tsx|script)$/i.test(filename)) {
        throw new Error(`File is not a script. Filename: ${filename}`);
      }
      const content = fileFor(stringParam(params, "server"), filename).content;
      const lines = content.split("\n").filter((line) => line.trim().length > 0).length;
      return lines * ramPerLine;
    },
    getDefinitionFile() {
      return definitionFile;
    },
    getSaveFile(): SaveFileResult {
      return {
        identifier,
        binary,
        save: binary ? bytesToBinaryString(saveBytes) : saveString,
      };
    },
    getAllServers() {
      return servers.map((server) => ({ ...server }));
    },
  };

  interface Handled {
    readonly reply: RfaResponse;
    readonly request: RfaRequest | null;
    readonly index: number;
  }

  const handle = (raw: string): Handled => {
    rawFrames.push(raw);
    const parsed = parseRequestText(raw);
    if (!parsed.ok) {
      return { reply: parsed.response, request: null, index: requests.length };
    }
    const request = parsed.request;
    const index = requests.length;
    requests.push(request);
    try {
      const handler = handlers[request.method];
      const params =
        request.params === undefined ? undefined : (request.params as Record<string, unknown>);
      calls.push(request.method);
      return { reply: successResponse(request.id, handler(params)), request, index };
    } catch (error) {
      return {
        reply: errorResponse(request.id, error instanceof Error ? error.message : String(error)),
        request,
        index,
      };
    }
  };

  const replyFor = (handled: Handled): void => {
    if (socket === undefined || socket.readyState !== WebSocket.OPEN) {
      return;
    }
    socket.send(JSON.stringify(handled.reply));
  };

  const clearTimers = (): void => {
    for (const timer of timers) {
      clearTimeout(timer);
    }
    timers.clear();
  };

  const onMessage = (data: WebSocket.RawData): void => {
    const raw = decode(data);
    const handled = handle(raw);
    if (!autoRespond) {
      return;
    }
    const delay =
      typeof options.responseDelayMs === "function"
        ? options.responseDelayMs(handled.request, handled.index)
        : (options.responseDelayMs ?? 0);
    if (delay <= 0) {
      replyFor(handled);
      return;
    }
    const timer = setTimeout(() => {
      timers.delete(timer);
      replyFor(handled);
    }, delay);
    timers.add(timer);
  };

  return {
    connect(url: string): Promise<void> {
      if (socket !== undefined) {
        return Promise.reject(new Error("fake game: already connected"));
      }
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(url);
        socket = ws;
        const onError = (error: Error): void => {
          ws.off("open", onOpen);
          if (socket === ws) {
            socket = undefined;
          }
          reject(error);
        };
        const onOpen = (): void => {
          ws.off("error", onError);
          ws.on("error", () => undefined);
          resolve();
        };
        ws.once("open", onOpen);
        ws.once("error", onError);
        ws.on("message", onMessage);
        ws.on("close", () => {
          clearTimers();
          if (socket === ws) {
            socket = undefined;
          }
        });
      });
    },

    close(): Promise<void> {
      if (closeRequested !== undefined) {
        return closeRequested;
      }
      const ws = socket;
      socket = undefined;
      clearTimers();
      if (ws === undefined || ws.readyState === WebSocket.CLOSED) {
        return Promise.resolve();
      }
      closeRequested = new Promise<void>((resolve) => {
        ws.once("close", () => resolve());
        if (ws.readyState === WebSocket.CONNECTING) {
          ws.terminate();
          return;
        }
        if (ws.readyState === WebSocket.CLOSING) {
          return;
        }
        ws.close();
      }).finally(() => {
        closeRequested = undefined;
      });
      return closeRequested;
    },

    get connected(): boolean {
      return socket !== undefined && socket.readyState === WebSocket.OPEN;
    },

    get requests(): readonly RfaRequest[] {
      return [...requests];
    },

    get rawFrames(): readonly string[] {
      return [...rawFrames];
    },

    get calls(): readonly Method[] {
      return [...calls];
    },

    sendRaw(raw: string): void {
      if (socket === undefined || socket.readyState !== WebSocket.OPEN) {
        throw new Error("fake game: not connected");
      }
      socket.send(raw);
    },

    respondTo(raw: string): RfaResponse {
      return handle(raw).reply;
    },

    seedFile(server: string, filename: string, content: string): void {
      const files = serverFiles(server);
      const normalized = pathFor(filename);
      const now = stamp();
      files.set(normalized, { content, atime: now, btime: now, mtime: now });
    },

    fileNames(server = "home"): string[] {
      return [...serverFiles(server).keys()].sort();
    },

    files(server = "home"): Map<string, string> {
      return new Map(
        [...serverFiles(server).entries()].map(([filename, file]) => [filename, file.content]),
      );
    },

    file(server: string, filename: string): string | undefined {
      return serverFiles(server).get(pathFor(filename))?.content;
    },
  };
}

function bytesToBinaryString(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkSize = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return chunks.join("");
}

function decode(data: WebSocket.RawData): string {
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
