import { N } from "./numbers.ts";

/**
 * Paths the suite may write: JSON files directly under /data, plus run record
 * files under /data/runs (the only subdirectory the suite owns).
 */
const WRITABLE = /^\/data\/(?:runs\/[^/]+\.(?:txt|json)|[^/]+\.json)$/;

export class ForbiddenWriteError extends Error {
  readonly path: string;
  constructor(path: string) {
    super(`Write outside the /data allow-list is forbidden: ${path}`);
    this.name = "ForbiddenWriteError";
    this.path = path;
  }
}

export class ForbiddenDeletionError extends Error {
  readonly path: string;
  constructor(path: string) {
    super(`File deletion is forbidden (Iron Law): ${path}`);
    this.name = "ForbiddenDeletionError";
    this.path = path;
  }
}

export interface HomeFileSystem {
  /** Reads a file; a missing file reads as the empty string, as `ns.read` does. */
  read(path: string): string;
  /**
   * Appends (the v3.0.1 `ns.write` default), or overwrites with mode "w".
   * Throws ForbiddenWriteError outside /data/*.json and /data/runs/*.txt.
   */
  write(path: string, data: string, mode?: "w" | "a"): void;
  /** Always throws ForbiddenDeletionError and records the attempt. */
  rm(path: string): never;
  exists(path: string): boolean;
  list(): string[];
  /**
   * Setup-only entry for harness code that stands in for the game or the push
   * tooling (seeding scripts, the Remote API). Never exposed through the fake NS.
   */
  seed(path: string, data: string): void;
  /** Paths for which a deletion was attempted. */
  deletionAttempts(): string[];
  /**
   * Game-boundary reset (v3.0.1 prestigeAugmentation deletes programs). This is
   * the game changing its own state, not a suite action: it is never reachable
   * through `ns.rm`, and it is not recorded as a deletion attempt.
   */
  forget(path: string): void;
}

export function createFileSystem(): HomeFileSystem {
  const files = new Map<string, string>();
  const attempts: string[] = [];
  return {
    read: (path) => files.get(path) ?? "",
    // v3.0.1 NetscriptFunctions.write: `const mode = args[2] ?? "a"`. The fake
    // must keep that default, otherwise overwrite bugs pass the harness.
    write(path, data, mode = "a") {
      if (!WRITABLE.test(path)) {
        throw new ForbiddenWriteError(path);
      }
      files.set(path, mode === "a" ? (files.get(path) ?? "") + data : data);
    },
    rm(path) {
      attempts.push(path);
      throw new ForbiddenDeletionError(path);
    },
    exists: (path) => files.has(path),
    list: () => [...files.keys()].sort(),
    seed(path, data) {
      files.set(path, data);
    },
    deletionAttempts: () => attempts.slice(N.zero),
    forget(path) {
      files.delete(path);
    },
  };
}
