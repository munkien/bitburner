import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { hasGameExtension } from "./protocol";

/**
 * What gets pushed: the suite source the game runs, plus the operator's config.
 *
 * Test-only code (`testing/`, `simulation/`) is excluded — it imports `ws` and
 * node built-ins that the in-game loader cannot resolve. A file that would fail
 * in-game is caught here, before the push, not after a reload.
 */
export interface TreeFile {
  /** Path inside the game, e.g. `/orchestrator/loop.ts`. */
  readonly gamePath: string;
  /** Absolute path on this machine. */
  readonly localPath: string;
  readonly content: string;
  readonly bytes: number;
}

const EXCLUDED_DIRS = new Set(["testing", "simulation"]);

export interface BuildTreeOptions {
  readonly suiteSrc: string;
  readonly configFile: string;
}

export function buildTree(options: BuildTreeOptions): Map<string, TreeFile> {
  const tree = new Map<string, TreeFile>();
  addDirectory(tree, options.suiteSrc, "");
  const configContent = readFileSync(options.configFile, "utf8");
  tree.set("/data/config.json", {
    gamePath: "/data/config.json",
    localPath: options.configFile,
    content: configContent,
    bytes: Buffer.byteLength(configContent),
  });
  return tree;
}

function addDirectory(tree: Map<string, TreeFile>, root: string, prefix: string): void {
  for (const entry of readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) {
        continue;
      }
      addDirectory(tree, root, relative);
      continue;
    }
    if (!entry.name.endsWith(".ts")) {
      continue;
    }
    const localPath = path.join(root, relative);
    const content = readFileSync(localPath, "utf8");
    const gamePath = `/${relative}`;
    tree.set(gamePath, {
      gamePath,
      localPath,
      content,
      bytes: statSync(localPath).size,
    });
  }
}

export interface TreeDiff {
  readonly added: readonly TreeFile[];
  readonly changed: readonly TreeFile[];
  readonly removed: readonly string[];
}

/** Compare the previous tree to the next one. Removals are reported, never applied. */
export function diffTrees(
  previous: ReadonlyMap<string, TreeFile>,
  next: ReadonlyMap<string, TreeFile>,
): TreeDiff {
  const added: TreeFile[] = [];
  const changed: TreeFile[] = [];
  const removed: string[] = [];
  for (const [gamePath, file] of next) {
    const before = previous.get(gamePath);
    if (before === undefined) {
      added.push(file);
    } else if (before.content !== file.content) {
      changed.push(file);
    }
  }
  for (const gamePath of previous.keys()) {
    if (!next.has(gamePath)) {
      removed.push(gamePath);
    }
  }
  return { added, changed, removed };
}

/** A stable hash of the pushed set, used as the restart token the suite watches. */
export function treeHash(tree: ReadonlyMap<string, TreeFile>): string {
  const hash = createHash("sha256");
  for (const gamePath of [...tree.keys()].sort()) {
    const file = tree.get(gamePath);
    if (file === undefined) continue;
    hash.update(gamePath);
    hash.update("\0");
    hash.update(file.content);
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

/** Guard: everything leaving the bridge must be a path the game accepts. */
export function unpushablePaths(tree: ReadonlyMap<string, TreeFile>): string[] {
  return [...tree.keys()].filter((gamePath) => !hasGameExtension(gamePath));
}
