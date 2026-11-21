import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isPlainObject, OK_RESULT, type BridgeMethod } from "./protocol";

/**
 * Repo -> game mirror.
 *
 * The game is the source of truth for *runtime* state, but the repo is the
 * source of truth for *files*: on a conflict the local content wins (B3). Files
 * that disappeared locally are reported, never deleted (C2). `deleteFile` is
 * not in `BridgeMethod`, so this module cannot even name the destructive call.
 *
 * Two layers live here:
 *   - `readTree` / `diffTrees` / `treeHash`: the assembled upload directory used
 *     by the watcher and the restart handshake.
 *   - `readRepoTree` / `mirrorRepo`: a direct directory -> game push that reads
 *     the game's file list first and pushes only what changed.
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

/**
 * The game accepts only text/script extensions through pushFile (its
 * `hasTextExtension` + `hasScriptExtension`). This is the mirror allowlist;
 * anything else in the repo is skipped and never sent.
 */
export const MIRROR_EXTENSIONS = [
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".script",
  ".txt",
  ".json",
  ".css",
] as const;

/** Never descend into these when mirroring a repository root. */
export const DEFAULT_IGNORED_DIRECTORIES = [
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
] as const;

export interface RemoteRequester {
  request<T = unknown>(method: BridgeMethod, params?: unknown): Promise<T>;
}

export interface RepoFile extends TreeFile {
  readonly mtimeMs: number;
}

export interface ReadRepoOptions {
  readonly extensions?: readonly string[];
  readonly ignoredDirectories?: readonly string[];
}

function normalizeExtensions(extensions: readonly string[]): Set<string> {
  return new Set(
    extensions.map((extension) => {
      const lower = extension.toLowerCase();
      return lower.startsWith(".") ? lower : `.${lower}`;
    }),
  );
}

/** Read a local directory, keeping only the allowlisted extensions. */
export function readRepoTree(root: string, options: ReadRepoOptions = {}): Map<string, RepoFile> {
  const extensions = normalizeExtensions(options.extensions ?? MIRROR_EXTENSIONS);
  const ignored = new Set(options.ignoredDirectories ?? DEFAULT_IGNORED_DIRECTORIES);
  const tree = new Map<string, RepoFile>();
  walkRepo(tree, root, "", extensions, ignored);
  return tree;
}

function walkRepo(
  tree: Map<string, RepoFile>,
  root: string,
  prefix: string,
  extensions: ReadonlySet<string>,
  ignored: ReadonlySet<string>,
): void {
  for (const entry of readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      // Do not follow links out of the mirror root.
      continue;
    }
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!ignored.has(entry.name)) {
        walkRepo(tree, root, relative, extensions, ignored);
      }
      continue;
    }
    if (!extensions.has(path.extname(entry.name))) {
      continue;
    }
    const localPath = path.join(root, relative);
    const content = readFileSync(localPath, "utf8");
    const stats = statSync(localPath);
    tree.set(`/${relative}`, {
      gamePath: `/${relative}`,
      localPath,
      content,
      bytes: stats.size,
      mtimeMs: stats.mtimeMs,
    });
  }
}

export interface GameFileMetadata {
  readonly atime?: unknown;
  readonly btime?: unknown;
  readonly mtime?: unknown;
}

export interface GameFile {
  readonly filename: string;
  readonly content: string;
  readonly metadata?: GameFileMetadata;
}

/** Normalize a filename from either side to the game's leading-slash form. */
export function normalizeGamePath(filename: string): string {
  const withSlash = filename.startsWith("/") ? filename : `/${filename}`;
  return path.posix.normalize(withSlash);
}

function readMetadataMap(entries: unknown): Map<string, GameFileMetadata> {
  const metadata = new Map<string, GameFileMetadata>();
  if (!Array.isArray(entries)) {
    return metadata;
  }
  for (const entry of entries) {
    if (!isPlainObject(entry) || typeof entry["filename"] !== "string") {
      continue;
    }
    const value: GameFileMetadata = {};
    const candidate: Record<string, unknown> = {};
    for (const key of ["atime", "btime", "mtime"] as const) {
      if (key in entry) {
        candidate[key] = entry[key];
      }
    }
    Object.assign(value, candidate);
    metadata.set(normalizeGamePath(entry["filename"]), value);
  }
  return metadata;
}

/**
 * Read the game's file tree: `getAllFiles` for content (the authoritative
 * comparison) and `getAllFileMetadata` for timestamps used only as reporting
 * context, since equal mtimes do not prove equal content.
 *
 * Metadata failure is non-fatal: content comparison still gives the correct
 * repo-wins result, so a game build without the metadata method can still sync.
 */
export async function readGameTree(
  requester: RemoteRequester,
  server: string,
  log?: (line: string) => void,
): Promise<Map<string, GameFile>> {
  const raw = await requester.request<unknown>("getAllFiles", { server });
  if (!Array.isArray(raw)) {
    throw new Error("bridge: getAllFiles returned an unexpected payload");
  }

  const contents = new Map<string, string>();
  for (const entry of raw) {
    if (
      !isPlainObject(entry) ||
      typeof entry["filename"] !== "string" ||
      typeof entry["content"] !== "string"
    ) {
      throw new Error("bridge: getAllFiles returned a malformed file entry");
    }
    contents.set(normalizeGamePath(entry["filename"]), entry["content"]);
  }

  let metadata = new Map<string, GameFileMetadata>();
  try {
    metadata = readMetadataMap(await requester.request<unknown>("getAllFileMetadata", { server }));
  } catch (error) {
    log?.(
      `bridge: getAllFileMetadata unavailable (${error instanceof Error ? error.message : String(error)}); comparing content only`,
    );
  }

  const tree = new Map<string, GameFile>();
  for (const [filename, content] of contents) {
    const fileMetadata = metadata.get(filename);
    tree.set(
      filename,
      fileMetadata === undefined
        ? { filename, content }
        : { filename, content, metadata: fileMetadata },
    );
  }
  return tree;
}

export interface MirrorOptions {
  readonly localDir: string;
  readonly server?: string;
  readonly extensions?: readonly string[];
  readonly ignoredDirectories?: readonly string[];
  readonly log?: (line: string) => void;
}

export interface MirrorResult {
  /** Every path pushed, added + changed, sorted. */
  readonly pushed: readonly string[];
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly unchanged: readonly string[];
  /**
   * Files that exist in the game in a directory the mirror owns but have no
   * local counterpart. They are reported and left untouched (C2).
   */
  readonly gameOnly: readonly string[];
  /** Bytes of file content pushed. */
  readonly bytes: number;
  readonly localFiles: number;
  readonly gameFiles: number;
}

/**
 * Push a local directory to the game, changing only files whose content differs.
 * The repo wins on every conflict. No file is ever deleted.
 */
export async function mirrorRepo(
  requester: RemoteRequester,
  options: MirrorOptions,
): Promise<MirrorResult> {
  const server = options.server ?? "home";
  const log = options.log ?? (() => undefined);
  const local = readRepoTree(options.localDir, {
    ...(options.extensions === undefined ? {} : { extensions: options.extensions }),
    ...(options.ignoredDirectories === undefined
      ? {}
      : { ignoredDirectories: options.ignoredDirectories }),
  });
  const game = await readGameTree(requester, server, log);

  const added: string[] = [];
  const changed: string[] = [];
  const unchanged: string[] = [];

  for (const [filename, file] of local) {
    const remote = game.get(filename);
    if (remote === undefined) {
      added.push(filename);
    } else if (remote.content !== file.content) {
      changed.push(filename);
    } else {
      unchanged.push(filename);
    }
  }

  added.sort();
  changed.sort();
  unchanged.sort();
  const pushed = [...added, ...changed].sort();

  let bytes = 0;
  for (const filename of pushed) {
    const file = local.get(filename);
    if (file === undefined) {
      continue;
    }
    const result = await requester.request<unknown>("pushFile", {
      filename,
      content: file.content,
      server,
    });
    if (result !== OK_RESULT) {
      throw new Error(`bridge: pushFile ${filename} returned ${JSON.stringify(result)}`);
    }
    bytes += file.bytes;
  }

  // Report (never apply) deletions. Only files in directories the local tree
  // owns are interesting; unrelated game files (the suite's own data) are not.
  const ownedDirectories = new Set<string>();
  for (const filename of local.keys()) {
    ownedDirectories.add(path.posix.dirname(filename));
  }
  const gameOnly = [...game.keys()]
    .filter(
      (filename) => !local.has(filename) && ownedDirectories.has(path.posix.dirname(filename)),
    )
    .sort();

  log(
    `bridge: mirror ${String(local.size)} local / ${String(game.size)} game file(s): ` +
      `${String(added.length)} added, ${String(changed.length)} changed, ` +
      `${String(unchanged.length)} unchanged, ${String(gameOnly.length)} game-only left untouched`,
  );

  return {
    pushed,
    added,
    changed,
    unchanged,
    gameOnly,
    bytes,
    localFiles: local.size,
    gameFiles: game.size,
  };
}
