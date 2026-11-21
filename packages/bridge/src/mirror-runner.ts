import { watch, type FSWatcher } from "node:fs";
import type { BridgeServer } from "./server";
import { buildTree, diffTrees, treeHash, type TreeFile } from "./mirror";
import { createRunId } from "./restart";

/**
 * Repo → game mirror with a restart handshake.
 *
 * The bridge cannot execute anything (the Remote API has no exec), so after a
 * push it writes `/data/restart.request.json`. The in-game supervisor notices the
 * new hash, kills the running suite and re-runs `main.ts`.
 */
export interface MirrorOptions {
  readonly server: BridgeServer;
  readonly suiteSrc: string;
  readonly configFile: string;
  readonly debounceMs?: number;
  readonly log?: (line: string) => void;
}

export interface Mirror {
  /** Push every file (first connect, or after a reconnect). */
  readonly pushAll: () => Promise<{ files: number; bytes: number }>;
  /** Re-scan, push changes, and request a restart if anything changed. */
  readonly sync: () => Promise<{ pushed: number; restart: boolean; removed: readonly string[] }>;
  readonly startWatching: () => void;
  readonly stop: () => void;
  readonly hash: () => string;
}

export function createMirror(options: MirrorOptions): Mirror {
  const log = options.log ?? ((line: string) => console.log(line));
  const debounceMs = options.debounceMs ?? 250;
  let tree = new Map<string, TreeFile>();
  let timer: NodeJS.Timeout | undefined;
  let watcher: FSWatcher | undefined;

  const rebuild = (): void => {
    tree = buildTree({ suiteSrc: options.suiteSrc, configFile: options.configFile });
  };

  const pushAll = async (): Promise<{ files: number; bytes: number }> => {
    rebuild();
    let bytes = 0;
    for (const file of tree.values()) {
      await options.server.request("pushFile", {
        filename: file.gamePath,
        content: file.content,
        server: "home",
      });
      bytes += file.bytes;
    }
    log(`bridge: pushed ${tree.size} files (${bytes} bytes)`);
    return { files: tree.size, bytes };
  };

  const sync = async (): Promise<{
    pushed: number;
    restart: boolean;
    removed: readonly string[];
  }> => {
    const previous = tree;
    rebuild();
    const diff = diffTrees(previous, tree);
    const touched = [...diff.added, ...diff.changed];
    if (touched.length === 0) {
      return { pushed: 0, restart: false, removed: diff.removed };
    }
    for (const file of touched) {
      await options.server.request("pushFile", {
        filename: file.gamePath,
        content: file.content,
        server: "home",
      });
    }
    const runId = createRunId(Date.now());
    await options.server.request("pushFile", {
      filename: "/data/restart.request.json",
      content: JSON.stringify(
        {
          requestedAt: Date.now(),
          requestedBy: "watch",
          runId,
          files: touched.map((file) => file.gamePath).sort(),
          hash: treeHash(tree),
        },
        null,
        2,
      ),
      server: "home",
    });
    log(`bridge: pushed ${touched.length} file(s), restart requested (${runId})`);
    if (diff.removed.length > 0) {
      log(
        `bridge: ${diff.removed.length} file(s) removed locally and NOT deleted in game (C2): ${diff.removed.join(", ")}`,
      );
    }
    return { pushed: touched.length, restart: true, removed: diff.removed };
  };

  const startWatching = (): void => {
    if (watcher !== undefined) {
      return;
    }
    watcher = watch(options.suiteSrc, { recursive: true }, () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        void sync().catch((error) => log(`bridge: sync failed: ${String(error)}`));
      }, debounceMs);
    });
    watcher.on("error", (error) => log(`bridge: watch error: ${String(error)}`));
    log(`bridge: watching ${options.suiteSrc}`);
  };

  const stop = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    watcher?.close();
    watcher = undefined;
  };

  return {
    pushAll,
    sync,
    startWatching,
    stop,
    hash: () => treeHash(tree),
  };
}
