/** Restart handshake helpers shared by the bridge and its tests. */
export const RESTART_REQUEST_PATH = "/data/restart.request.json";
export const RESTART_ACK_PATH = "/data/restart.ack.json";

export interface RestartRequest {
  readonly requestedAt: number;
  readonly requestedBy: string;
  readonly runId: string;
  readonly files: readonly string[];
  readonly hash: string;
}

export function createRunId(now: number): string {
  return `run-${Math.floor(now).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function isRestartRequest(value: unknown): value is RestartRequest {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.runId === "string" &&
    typeof candidate.hash === "string" &&
    Array.isArray(candidate.files)
  );
}
