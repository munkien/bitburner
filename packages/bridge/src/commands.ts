import { hasGameExtension, isPlainObject, OK_RESULT } from "./protocol";
import type { RemoteRequester } from "./mirror";

/**
 * UI command -> suite command-file channel (B4).
 *
 * There is no privileged control API inside the game. The bridge writes one
 * JSON file per command through `pushFile`; the in-game suite polls that
 * directory and acts on new files. The target budget is 2 seconds from this
 * call to the suite observing the file.
 *
 * Contract with the suite (also documented in packages/bridge/README.md):
 *   - Files live at `/data/commands/<id>.json`, ids are filename-safe.
 *   - The suite polls at most every 2s, e.g. `ns.ls("home", "/data/commands/")`.
 *   - It records processed ids (there is no delete path; C2) and ignores ids it
 *     has already handled, including across a suite restart.
 *   - Newest `issuedAt` wins when several files arrive between polls.
 */

export const COMMAND_DIRECTORY = "/data/commands";
export const COMMAND_KIND = "bridge-command";
/** B4: the suite must observe a pushed command within this budget. */
export const COMMAND_PICKUP_BUDGET_MS = 2_000;

export interface CommandEnvelope {
  readonly kind: typeof COMMAND_KIND;
  readonly id: string;
  readonly command: string;
  readonly args: unknown;
  readonly issuedAt: number;
  readonly source: "bridge";
}

export interface PushCommandOptions {
  readonly server?: string;
  /** Override for deterministic tests; otherwise generated from the clock. */
  readonly id?: string;
  readonly args?: unknown;
  readonly now?: () => number;
}

export interface PushedCommand {
  readonly id: string;
  readonly path: string;
  readonly payload: CommandEnvelope;
}

const COMMAND_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Ids become filenames; reject separators, `..` and anything else surprising. */
export function isCommandId(value: string): boolean {
  return COMMAND_ID.test(value) && !value.includes("..");
}

/** The game path for a command id. Throws before any write for an unsafe id. */
export function commandFilePath(id: string): string {
  if (!isCommandId(id)) {
    throw new Error(`bridge: invalid command id ${JSON.stringify(id)}`);
  }
  return `${COMMAND_DIRECTORY}/${id}.json`;
}

export function createCommandId(now: number): string {
  const stamp = Math.floor(now).toString(36);
  const random = Math.random().toString(36).slice(2, 8).padEnd(6, "0");
  return `${stamp}-${random}`;
}

/** Validate a command payload read back from the game (for tests and tooling). */
export function isCommandEnvelope(value: unknown): value is CommandEnvelope {
  return (
    isPlainObject(value) &&
    value["kind"] === COMMAND_KIND &&
    typeof value["id"] === "string" &&
    isCommandId(value["id"]) &&
    typeof value["command"] === "string" &&
    typeof value["issuedAt"] === "number" &&
    value["source"] === "bridge"
  );
}

/**
 * Push one command file. Resolves only after the game confirms the write with
 * `"OK"`, so a caller can treat the returned promise as "it is on home".
 */
export async function pushCommand(
  requester: RemoteRequester,
  command: string,
  options: PushCommandOptions = {},
): Promise<PushedCommand> {
  if (command.trim().length === 0) {
    throw new Error("bridge: command must be a non-empty string");
  }

  const now = options.now ?? Date.now;
  const issuedAt = now();
  const id = options.id ?? createCommandId(issuedAt);
  const path = commandFilePath(id);
  if (!hasGameExtension(path)) {
    throw new Error(`bridge: command path ${path} is not a pushable game file`);
  }

  const payload: CommandEnvelope = {
    kind: COMMAND_KIND,
    id,
    command,
    args: options.args ?? {},
    issuedAt,
    source: "bridge",
  };
  const server = options.server ?? "home";
  const content = `${JSON.stringify(payload, null, 2)}\n`;

  const result = await requester.request<unknown>("pushFile", {
    filename: path,
    content,
    server,
  });
  if (result !== OK_RESULT) {
    throw new Error(`bridge: pushFile ${path} returned ${JSON.stringify(result)}`);
  }

  return { id, path, payload };
}
