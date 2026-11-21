import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * The bridge pushes the *bundled* tree, not the TypeScript sources.
 *
 * The in-game loader resolves imports itself and cannot resolve directories,
 * package names, or extensionless paths. `tools/push.mjs` produces one file per
 * entrypoint with zero runtime imports; reading that output is the only shape
 * guaranteed to load.
 */
export interface TreeFile {
  /** Path inside the game, e.g. `/main.js`. */
  readonly gamePath: string;
  /** Absolute path on this machine. */
  readonly localPath: string;
  readonly content: string;
  readonly bytes: number;
}

const IGNORED = new Set(["RUN.md"]);

/** Read an assembled upload directory into a game-path map. */
export function readTree(outDir: string): Map<string, TreeFile> {
  const tree = new Map<string, TreeFile>();
  walk(tree, outDir, "");
  return tree;
}

function walk(tree: Map<string, TreeFile>, root: string, prefix: string): void {
  for (const entry of readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      walk(tree, root, relative);
      continue;
    }
    if (IGNORED.has(entry.name)) {
      continue;
    }
    const localPath = path.join(root, relative);
    const content = readFileSync(localPath, "utf8");
    tree.set(`/${relative}`, {
      gamePath: `/${relative}`,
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
