/**
 * Remote API wire protocol, Bitburner v3.0.1.
 *
 * Direction matters: the **game is the WebSocket client**. It dials the bridge
 * configured in Options -> Remote API, so the bridge is the server. There is no
 * application-level handshake; the socket opening is the handshake.
 *
 * Envelopes are JSON-RPC-2.0-shaped but deliberately not strict:
 *
 *   { jsonrpc: "2.0", id, method, params }   request  (bridge -> game)
 *   { jsonrpc: "2.0", id, result }           success  (game -> bridge)
 *   { jsonrpc: "2.0", id, error }            failure  (game -> bridge)
 *
 * `error` is a plain string. There are no notifications and no batch support.
 * Sources (tag v3.0.1):
 *   - src/Documentation/doc/en/programming/remote_api.md
 *   - src/RemoteFileAPI/Remote.ts
 *   - src/RemoteFileAPI/MessageHandlers.ts
 *
 * Everything a peer sends is untrusted input, including a body that is `null`,
 * an array, a string or a number. The parsers below never throw for those
 * shapes; they return a well-formed error response instead.
 */

export const JSONRPC_VERSION = "2.0" as const;

/**
 * The complete v3.0.1 method table. `deleteFile` is part of the protocol, but
 * C2 forbids deletion: the bridge must never issue it. Use `BridgeMethod` for
 * anything the bridge is allowed to send.
 */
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

export type Method = (typeof METHODS)[number];

/** Methods the bridge may issue. The deletion method is deliberately absent. */
export type BridgeMethod = Exclude<Method, "deleteFile">;

/** JSON-RPC ids in v3.0.1 are numbers; strings and null are accepted defensively. */
export type RpcId = number | string | null;

export interface RfaRequest {
  readonly jsonrpc: typeof JSONRPC_VERSION;
  readonly id: RpcId;
  readonly method: Method;
  readonly params?: unknown;
}

export interface RfaSuccess {
  readonly jsonrpc: typeof JSONRPC_VERSION;
  readonly id: RpcId;
  readonly result: unknown;
}

export interface RfaFailure {
  readonly jsonrpc: typeof JSONRPC_VERSION;
  readonly id: RpcId;
  readonly error: string;
}

export type RfaResponse = RfaSuccess | RfaFailure;

/** `getAllServers` deliberately returns only these three fields (v3.0.1). */
export interface RemoteServerInfo {
  readonly hostname: string;
  readonly hasAdminRights: boolean;
  readonly purchasedByPlayer: boolean;
}

/** `getFileMetadata` / `getAllFileMetadata` entries. */
export interface RemoteFileMetadata {
  readonly filename: string;
  readonly atime: number;
  readonly btime: number;
  readonly mtime: number;
}

/** `getAllFiles` entries. */
export interface RemoteFileEntry {
  readonly filename: string;
  readonly content: string;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isMethod(value: string): value is Method {
  return (METHODS as readonly string[]).includes(value);
}

/** True for methods the bridge is permitted to put on the wire. */
export function isBridgeMethod(value: string): value is BridgeMethod {
  return isMethod(value) && value !== "deleteFile";
}

/**
 * A successful pushFile result. Every other method returns its own shape; this
 * helper exists so callers can check writes without repeating string literals.
 */
export const OK_RESULT = "OK";

/**
 * Extensions the game accepts through pushFile/getFile/... (its
 * `hasTextExtension` or `hasScriptExtension`). The game's check is
 * case-sensitive, so this one is too. Anything else is rejected by the game
 * before the handler runs, so the bridge checks before pushing.
 */
const GAME_EXTENSION = /\.(?:js|jsx|ts|tsx|script|txt|json|css)$/;

export function hasGameExtension(filename: string): boolean {
  return GAME_EXTENSION.test(filename);
}

export function successResponse(id: RpcId, result: unknown): RfaSuccess {
  return { jsonrpc: JSONRPC_VERSION, id, result };
}

export function errorResponse(id: RpcId, error: string): RfaFailure {
  return { jsonrpc: JSONRPC_VERSION, id, error };
}

export type ParsedRequest =
  | { readonly ok: true; readonly request: RfaRequest }
  | { readonly ok: false; readonly response: RfaFailure };

function failure(id: RpcId, error: string): ParsedRequest {
  return { ok: false, response: errorResponse(id, error) };
}

function usableId(value: unknown): value is RpcId {
  return typeof value === "number" || typeof value === "string" || value === null;
}

/**
 * Validate an already-parsed request body.
 *
 * The method is narrowed to the v3.0.1 union; an unknown method produces an
 * error reply that preserves whatever id the caller supplied, which is what the
 * game itself does for an unknown message.
 */
export function parseRequestBody(body: unknown): ParsedRequest {
  if (!isPlainObject(body)) {
    return failure(null, "Invalid request: expected a JSON object");
  }

  if (!usableId(body["id"])) {
    return failure(null, "Invalid request: missing or invalid id");
  }
  const id = body["id"];

  const method = body["method"];
  if (typeof method !== "string" || method.length === 0) {
    return failure(id, "Invalid request: missing method");
  }
  if (!isMethod(method)) {
    return failure(id, `Unknown method: ${method}`);
  }

  const params = body["params"];
  if (params !== undefined && params !== null && !isPlainObject(params)) {
    return failure(id, "Invalid params: expected an object");
  }

  const request: RfaRequest =
    params === undefined || params === null
      ? { jsonrpc: JSONRPC_VERSION, id, method }
      : { jsonrpc: JSONRPC_VERSION, id, method, params };
  return { ok: true, request };
}

/** Parse a raw text frame as a request. Syntax errors become `id: null` replies. */
export function parseRequestText(raw: string): ParsedRequest {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return failure(null, "Parse error: invalid JSON");
  }
  return parseRequestBody(body);
}

/**
 * Parse a response frame. Returns `null` for anything that cannot be correlated
 * (malformed JSON, non-object body, missing id), so a stray frame cannot throw
 * into the socket handler. `error` takes precedence when both keys appear.
 */
export function parseResponseBody(body: unknown): RfaResponse | null {
  if (!isPlainObject(body) || !usableId(body["id"])) {
    return null;
  }
  const id = body["id"];
  if ("error" in body) {
    const error = body["error"];
    return errorResponse(
      id,
      typeof error === "string" ? error : (JSON.stringify(error) ?? String(error)),
    );
  }
  if ("result" in body) {
    return successResponse(id, body["result"]);
  }
  return null;
}

export function parseResponseText(raw: string): RfaResponse | null {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  return parseResponseBody(body);
}
