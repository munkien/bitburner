import { spawn } from "node:child_process";
import { existsSync, watch, type FSWatcher } from "node:fs";
import path from "node:path";
import type { BridgeServer } from "./server";
import { diffTrees, mirrorRepo, readTree, treeHash, type TreeFile } from "./mirror";
import { createRunId, RESTART_REQUEST_PATH, type RestartRequest } from "./restart";

/**
 * Repo → game mirror with a restart handshake.
 *
 * `prepare` rebuilds the upload directory (bundling via tools/push.mjs). The
 * bridge never pushes TypeScript: the game's loader resolves imports itself and
 * cannot handle a multi-file tree reliably.
 *
 * The bridge cannot execute anything, so after a push it writes
 * `/data/restart.request.json`; the in-game supervisor performs the restart.
 *
 * Every successful sync writes exactly one restart request. A failed prepare or
 * push writes none; the next change (or reconnect) retries. Syncs are
 * serialized: edits that arrive while a rebuild is running coalesce into the
 * next debounce window instead of starting an overlapping sync.
 */
export const DEFAULT_DEBOUNCE_MS = 250;

export interface MirrorOptions {
  readonly server: BridgeServer;
  readonly outDir: string;
  /** Directory to watch for source edits (never the output dir). */
  readonly watchDir: string;
  /** Extra files to watch non-recursively, e.g. the repo's root config.json. */
  readonly watchFiles?: readonly string[];
  /** Game server name for pushes (the CLI's `--server`). Defaults to "home". */
  readonly gameServer?: string;
  /** Rebuild the upload directory from source. Called before every push. */
  readonly prepare: () => Promise<void> | void;
  readonly debounceMs?: number;
  readonly log?: (line: string) => void;
}

export interface PushSummary {
  /** Files whose content was pushed (added + changed). */
  readonly files: number;
  readonly bytes: number;
  readonly restart: boolean;
  readonly runId?: string;
}

export interface SyncSummary {
  readonly pushed: number;
  readonly restart: boolean;
  readonly removed: readonly string[];
  readonly runId?: string;
}

export interface Mirror {
  readonly pushAll: () => Promise<PushSummary>;
  readonly sync: () => Promise<SyncSummary>;
  readonly startWatching: () => void;
  readonly stop: () => void;
  readonly hash: () => string;
}

/** The prepared upload directory disappeared (or was never created). */
export class MissingMirrorDirectoryError extends Error {
  public constructor(directory: string) {
    super(`mirror directory missing: ${directory}`);
    this.name = "MissingMirrorDirectoryError";
  }
}

/** Rebuild the upload directory by spawning tools/push.mjs. */
export function defaultPrepare(mirrorDir: string, repoRoot: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [path.join(repoRoot, "tools", "push.mjs"), "--out", mirrorDir],
      { cwd: repoRoot, stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      reject(error);
    });
    child.once("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const detail = stderr.trim();
      reject(
        new Error(
          `prepare failed (exit ${String(code)})${detail.length === 0 ? "" : `: ${detail}`}`,
        ),
      );
    });
  });
}

export function createMirror(options: MirrorOptions): Mirror {
  const log = options.log ?? ((line: string) => console.log(line));
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const gameServer = options.gameServer ?? "home";
  const watchFiles = options.watchFiles ?? [];

  let tree = new Map<string, TreeFile>();
  let timer: NodeJS.Timeout | undefined;
  let watchers: FSWatcher[] = [];
  let watchStopped = false;
  let pendingRestart: readonly string[] | undefined;
  let chain: Promise<void> = Promise.resolve();

  /** One task at a time: prepare/push never overlap. */
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const next = chain.then(task, task);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  /** Prepare, then read the assembled tree. Never touches the live `tree`. */
  const refresh = async (): Promise<Map<string, TreeFile>> => {
    await options.prepare();
    if (!existsSync(options.outDir)) {
      throw new MissingMirrorDirectoryError(options.outDir);
    }
    return readTree(options.outDir);
  };

  const writeRestart = async (
    files: readonly string[],
    current: ReadonlyMap<string, TreeFile>,
  ): Promise<string> => {
    const runId = createRunId(Date.now());
    const request: RestartRequest = {
      requestedAt: Date.now(),
      requestedBy: "watch",
      runId,
      files: [...files].sort(),
      hash: treeHash(current),
    };
    await options.server.request("pushFile", {
      filename: RESTART_REQUEST_PATH,
      content: JSON.stringify(request, null, 2),
      server: gameServer,
    });
    return runId;
  };

  /**
   * Write the one restart request for a successful sync. If only this write
   * fails, remember the pushed set so the next sync/reconnect retries the
   * handshake even when the files already match.
   */
  const requestRestart = async (
    files: readonly string[],
    current: ReadonlyMap<string, TreeFile>,
  ): Promise<string> => {
    try {
      const runId = await writeRestart(files, current);
      pendingRestart = undefined;
      return runId;
    } catch (error) {
      pendingRestart = [...files].sort();
      throw error;
    }
  };

  const pushAll = (): Promise<PushSummary> =>
    serial(async () => {
      await options.prepare();
      if (!existsSync(options.outDir)) {
        throw new MissingMirrorDirectoryError(options.outDir);
      }
      // Compare against the game's own tree so a reconnect pushes only files
      // whose content really differs. Never deletes.
      const result = await mirrorRepo(options.server, {
        localDir: options.outDir,
        server: gameServer,
        log,
      });
      const current = readTree(options.outDir);
      tree = current;

      let files = result.pushed;
      if (files.length === 0 && pendingRestart !== undefined) {
        files = pendingRestart;
      }
      if (files.length === 0) {
        return { files: 0, bytes: 0, restart: false };
      }

      const runId = await requestRestart(files, current);
      log(`bridge: pushed ${String(result.pushed.length)} file(s), restart requested (${runId})`);
      return { files: result.pushed.length, bytes: result.bytes, restart: true, runId };
    });

  const sync = (): Promise<SyncSummary> =>
    serial(async () => {
      const previous = tree;
      const current = await refresh();
      const diff = diffTrees(previous, current);
      const touched = [...diff.added, ...diff.changed].sort((left, right) =>
        left.gamePath.localeCompare(right.gamePath),
      );

      if (touched.length === 0) {
        if (pendingRestart === undefined) {
          return { pushed: 0, restart: false, removed: diff.removed };
        }
        const files = pendingRestart;
        const runId = await requestRestart(files, current);
        tree = current;
        log(`bridge: restart retried (${runId})`);
        return { pushed: 0, restart: true, removed: diff.removed, runId };
      }

      for (const file of touched) {
        await options.server.request("pushFile", {
          filename: file.gamePath,
          content: file.content,
          server: gameServer,
        });
      }
      // Only advance the baseline once every file push succeeded, so a failed
      // push is retried on the next change/reconnect.
      tree = current;

      const runId = await requestRestart(
        touched.map((file) => file.gamePath),
        current,
      );
      log(`bridge: pushed ${String(touched.length)} file(s), restart requested (${runId})`);
      if (diff.removed.length > 0) {
        log(
          `bridge: ${String(diff.removed.length)} file(s) removed locally and NOT deleted in game (C2): ${diff.removed.join(", ")}`,
        );
      }
      return { pushed: touched.length, restart: true, removed: diff.removed, runId };
    });

  const closeWatchers = (): void => {
    for (const watcher of watchers.splice(0)) {
      try {
        watcher.close();
      } catch {
        // A watcher that already failed has nothing to close.
      }
    }
  };

  const stop = (): void => {
    watchStopped = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    closeWatchers();
  };

  const failWatch = (message: string): void => {
    if (watchStopped) {
      return;
    }
    log(`${message}; watcher stopped (the bridge server keeps running)`);
    stop();
  };

  const scheduleSync = (): void => {
    if (watchStopped) {
      return;
    }
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = undefined;
      void sync().catch((error: unknown) => {
        if (error instanceof MissingMirrorDirectoryError) {
          failWatch(`bridge: ${error.message}`);
          return;
        }
        log(
          `bridge: sync failed: ${error instanceof Error ? error.message : String(error)}; waiting for the next change`,
        );
      });
    }, debounceMs);
  };

  const startWatching = (): void => {
    if (watchStopped || watchers.length > 0) {
      return;
    }
    if (!existsSync(options.watchDir)) {
      // One log line, no watcher, the server stays up.
      watchStopped = true;
      log(`bridge: watch directory missing: ${options.watchDir}; watcher not started`);
      return;
    }

    const install = (target: string, recursive: boolean): void => {
      try {
        const watcher = watch(target, { recursive }, scheduleSync);
        watcher.on("error", (error: unknown) => {
          failWatch(
            `bridge: watch error: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
        watchers.push(watcher);
      } catch (error) {
        failWatch(`bridge: watch error: ${error instanceof Error ? error.message : String(error)}`);
      }
    };

    install(options.watchDir, true);
    for (const file of watchFiles) {
      if (!existsSync(file)) {
        log(`bridge: watch file missing: ${file}`);
        continue;
      }
      install(file, false);
    }

    if (watchers.length > 0) {
      const extras = watchFiles.length === 0 ? "" : ` (plus ${String(watchFiles.length)} file(s))`;
      log(`bridge: watching ${options.watchDir}${extras}`);
    }
  };

  return {
    pushAll,
    sync,
    startWatching,
    stop,
    hash: () => treeHash(tree),
  };
}
