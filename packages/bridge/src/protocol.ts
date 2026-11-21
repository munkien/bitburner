/**
 * Remote API wire protocol, v3.0.1.
 *
 * The game is the WebSocket *client*; the bridge listens. Messages are
 * JSON-RPC-2.0-shaped but not strict: responses carry `result` XOR `error`
 * (a plain string), and there is no handshake beyond the socket opening.
 */
export interface RfaRequest {
  readonly jsonrpc: "2.0";
  readonly id: number;
  readonly method: string;
  readonly params?: unknown;
}

export interface RfaSuccess {
  readonly jsonrpc: "2.0";
  readonly id: number;
  readonly result: unknown;
}

export interface RfaFailure {
  readonly jsonrpc: "2.0";
  readonly id: number | null;
  readonly error: string;
}

export type RfaResponse = RfaSuccess | RfaFailure;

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

export interface ServerInfo {
  readonly hostname: string;
  readonly hasAdminRights: boolean;
  readonly purchasedByPlayer: boolean;
}

/**
 * The game only accepts script and text extensions through the file methods.
 * Pushing anything else is an error, so the mirror checks before sending.
 */
const EXTENSION = /\.(js|jsx|ts|tsx|script|txt|json)$/;

export function hasGameExtension(path: string): boolean {
  return EXTENSION.test(path);
}

export function isRfaRequest(value: unknown): value is RfaRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return typeof candidate.method === "string" && typeof candidate.id === "number";
}
