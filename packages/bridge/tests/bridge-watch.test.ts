import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runBridge, type RunningBridge } from "../src/index";
import { readTree, treeHash } from "../src/mirror";
import type { BridgeMethod } from "../src/protocol";
import type { RestartRequest } from "../src/restart";
import { startBridge } from "../src/server";
import {
  createFakeGameClient,
  type FakeGameClient,
  type FakeGameClientOptions,
} from "./fakeGameClient";
import { waitFor } from "./harness";

interface Workspace {
  readonly root: string;
  readonly source: string;
  readonly out: string;
  readonly config: string;
  readonly prepare: () => Promise<void>;
  writeSource(name: string, content: string): void;
  writeConfig(content: string): void;
}

const dirs: string[] = [];
const cleanups: (() => Promise<void> | void)[] = [];

function makeWorkspace(
  files: Record<string, string>,
  config = '{"suite":{"version":1}}\n',
): Workspace {
  const root = mkdtempSync(path.join(tmpdir(), "bridge-watch-"));
  dirs.push(root);
  const source = path.join(root, "src");
  const out = path.join(root, "game-upload");
  const configPath = path.join(root, "config.json");
  mkdirSync(source, { recursive: true });
  writeFileSync(configPath, config);

  const writeSource = (name: string, content: string): void => {
    const full = path.join(source, name);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  for (const [name, content] of Object.entries(files)) {
    writeSource(name, content);
  }

  return {
    root,
    source,
    out,
    config: configPath,
    async prepare() {
      rmSync(out, { recursive: true, force: true });
      cpSync(source, out, { recursive: true });
      mkdirSync(path.join(out, "data"), { recursive: true });
      copyFileSync(configPath, path.join(out, "data", "config.json"));
    },
    writeSource,
    writeConfig(content: string) {
      writeFileSync(configPath, content);
    },
  };
}

async function start(
  workspace: Workspace,
  options: {
    prepare?: () => Promise<void>;
    server?: string;
    watchDir?: string;
    log?: (line: string) => void;
  } = {},
): Promise<RunningBridge> {
  const running = await runBridge({
    port: 0,
    mirrorDir: workspace.out,
    watchDir: options.watchDir ?? workspace.source,
    watchFiles: [workspace.config],
    prepare: options.prepare ?? (() => workspace.prepare()),
    ...(options.server === undefined ? {} : { server: options.server }),
    log: options.log ?? (() => undefined),
    logError: options.log ?? (() => undefined),
  });
  cleanups.push(() => running.stop());
  return running;
}

async function connect(
  running: RunningBridge,
  seed?: (game: FakeGameClient) => void,
  options: FakeGameClientOptions = {},
): Promise<FakeGameClient> {
  const game = createFakeGameClient(options);
  seed?.(game);
  await game.connect(running.url);
  cleanups.push(() => game.close());
  return game;
}

function restartRequest(game: FakeGameClient, server = "home"): RestartRequest | undefined {
  const raw = game.file(server, "/data/restart.request.json");
  if (raw === undefined) {
    return undefined;
  }
  return JSON.parse(raw) as RestartRequest;
}

function pushedNames(game: FakeGameClient, server = "home"): string[] {
  const names = game.requests
    .filter((request) => request.method === "pushFile")
    .map((request) => request.params as { filename: string; server: string })
    .filter((params) => params.server === server)
    .map((params) => params.filename)
    .filter((filename) => filename !== "/data/restart.request.json");
  return [...new Set(names)].sort();
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("bridge --mirror connect", () => {
  it("pushes only differing files and writes exactly one restart request", async () => {
    const workspace = makeWorkspace({
      "main.js": "main v1\n",
      "lib/util.js": "same\n",
    });
    const running = await start(workspace);
    const game = await connect(running, (fake) => {
      fake.seedFile("home", "/main.js", "old main\n");
      fake.seedFile("home", "/lib/util.js", "same\n");
      fake.seedFile("home", "/lib/stale.js", "orphan\n");
      fake.seedFile("home", "/unrelated/data.json", "{}\n");
    });

    await waitFor(() => restartRequest(game) !== undefined, 2_000, "restart request after connect");
    const request = restartRequest(game);
    expect(request).toBeDefined();
    expect(Object.keys(request ?? {}).sort()).toEqual([
      "files",
      "hash",
      "requestedAt",
      "requestedBy",
      "runId",
    ]);
    expect(request).toMatchObject({
      requestedBy: "watch",
      files: ["/data/config.json", "/main.js"],
      hash: treeHash(readTree(workspace.out)),
    });
    expect(request?.runId).toMatch(/^run-/);
    expect(typeof request?.requestedAt).toBe("number");

    expect(pushedNames(game).sort()).toEqual(["/data/config.json", "/main.js"]);
    // Game-only and unrelated files are never touched.
    expect(game.file("home", "/lib/stale.js")).toBe("orphan\n");
    expect(game.file("home", "/unrelated/data.json")).toBe("{}\n");
    expect(game.file("home", "/lib/util.js")).toBe("same\n");
    expect(game.calls).not.toContain("deleteFile");

    // Durability: the restart request is pushed after the file it describes.
    const pushes = game.requests.filter((entry) => entry.method === "pushFile");
    const restartIndex = pushes.findIndex(
      (entry) => (entry.params as { filename: string }).filename === "/data/restart.request.json",
    );
    const mainIndex = pushes.findIndex(
      (entry) => (entry.params as { filename: string }).filename === "/main.js",
    );
    expect(mainIndex).toBeGreaterThanOrEqual(0);
    expect(restartIndex).toBeGreaterThan(mainIndex);
    expect(
      pushes.filter(
        (entry) => (entry.params as { filename: string }).filename === "/data/restart.request.json",
      ),
    ).toHaveLength(1);
  });

  it("writes no restart request when the game already matches", async () => {
    const workspace = makeWorkspace({ "main.js": "same\n" });
    await workspace.prepare();
    const running = await start(workspace);
    const game = await connect(running, (fake) => {
      fake.seedFile("home", "/main.js", "same\n");
      fake.seedFile("home", "/data/config.json", '{"suite":{"version":1}}\n');
    });

    await waitFor(
      () => game.requests.some((entry) => entry.method === "getAllFiles"),
      2_000,
      "connect comparison",
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    expect(restartRequest(game)).toBeUndefined();
    expect(pushedNames(game)).toEqual([]);
  });
});

describe("bridge --mirror watch", () => {
  it("pushes an edited source file and a restart request within 2 s", async () => {
    const workspace = makeWorkspace({ "main.js": "main v1\n", "stable.js": "stable\n" });
    const running = await start(workspace);
    const game = await connect(running);
    await waitFor(() => restartRequest(game) !== undefined, 2_000, "initial restart");
    const first = restartRequest(game);

    workspace.writeSource("main.js", "main v2\n");
    const startedAt = Date.now();
    await waitFor(
      () =>
        game.file("home", "/main.js") === "main v2\n" &&
        restartRequest(game)?.runId !== first?.runId,
      2_000,
      "watch push and restart",
    );
    expect(Date.now() - startedAt).toBeLessThan(2_000);

    const second = restartRequest(game);
    expect(second?.files).toEqual(["/main.js"]);
    expect(second?.hash).toBe(treeHash(readTree(workspace.out)));
    // Unchanged files are not pushed again by the watcher.
    expect(
      game.requests.filter(
        (entry) =>
          entry.method === "pushFile" &&
          (entry.params as { filename: string }).filename === "/stable.js",
      ),
    ).toHaveLength(1);
    expect(game.calls).not.toContain("deleteFile");
  });

  it("watches the root config file non-recursively", async () => {
    const workspace = makeWorkspace({ "main.js": "main\n" });
    const running = await start(workspace);
    const game = await connect(running);
    await waitFor(() => restartRequest(game) !== undefined, 2_000, "initial restart");
    const first = restartRequest(game);

    workspace.writeConfig('{"suite":{"version":2}}\n');
    await waitFor(
      () => restartRequest(game)?.runId !== first?.runId,
      2_000,
      "config change restart",
    );

    expect(restartRequest(game)?.files).toEqual(["/data/config.json"]);
    expect(game.file("home", "/data/config.json")).toBe('{"suite":{"version":2}}\n');
  });

  it("coalesces edits during rebuild into the next window without overlapping syncs", async () => {
    const workspace = makeWorkspace({ "main.js": "v1\n" });
    const running = await start(workspace);
    const game = await connect(running);
    await waitFor(() => restartRequest(game) !== undefined, 2_000, "initial restart");
    const first = restartRequest(game);

    workspace.writeSource("main.js", "v2\n");
    workspace.writeSource("main.js", "v3\n");
    await waitFor(
      () =>
        game.file("home", "/main.js") === "v3\n" && restartRequest(game)?.runId !== first?.runId,
      2_000,
      "coalesced push",
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 400));

    expect(game.file("home", "/main.js")).toBe("v3\n");
    const restartPushes = game.requests.filter(
      (entry) =>
        entry.method === "pushFile" &&
        (entry.params as { filename: string }).filename === "/data/restart.request.json",
    );
    expect(restartPushes).toHaveLength(2);
  });

  it("stops watching when stopped; later edits cause no pushes", async () => {
    const workspace = makeWorkspace({ "main.js": "v1\n" });
    const running = await start(workspace);
    const game = await connect(running);
    await waitFor(() => restartRequest(game) !== undefined, 2_000, "initial restart");
    const pushesBefore = game.requests.filter((entry) => entry.method === "pushFile").length;
    const requestBefore = restartRequest(game);

    running.mirror?.stop();
    workspace.writeSource("main.js", "after stop\n");
    await new Promise<void>((resolve) => setTimeout(resolve, 600));

    expect(game.requests.filter((entry) => entry.method === "pushFile")).toHaveLength(pushesBefore);
    expect(restartRequest(game)?.runId).toBe(requestBefore?.runId);
  });
});

describe("bridge --mirror reconnect and failures", () => {
  it("pushes a full differing set on reconnect and leaves unchanged files alone", async () => {
    const workspace = makeWorkspace({ "main.js": "main\n", "stable.js": "stable\n" });
    const running = await start(workspace);
    const game = await connect(running);
    await waitFor(() => restartRequest(game) !== undefined, 2_000, "initial restart");
    const first = restartRequest(game);
    const stablePushes = game.requests.filter(
      (entry) =>
        entry.method === "pushFile" &&
        (entry.params as { filename: string }).filename === "/stable.js",
    ).length;

    await game.close();
    game.seedFile("home", "/main.js", "stale game copy\n");
    await game.connect(running.url);

    await waitFor(
      () =>
        game.file("home", "/main.js") === "main\n" && restartRequest(game)?.runId !== first?.runId,
      2_000,
      "reconnect full push",
    );
    expect(restartRequest(game)?.files).toEqual(["/main.js"]);
    expect(
      game.requests.filter(
        (entry) =>
          entry.method === "pushFile" &&
          (entry.params as { filename: string }).filename === "/stable.js",
      ),
    ).toHaveLength(stablePushes);
    expect(game.calls).not.toContain("deleteFile");
  });

  it("a failed prepare writes no restart request and the next change recovers", async () => {
    const workspace = makeWorkspace({ "main.js": "v1\n" });
    const logs: string[] = [];
    let fail = true;
    const running = await start(workspace, {
      prepare: async () => {
        if (fail) {
          throw new Error("prepare exploded");
        }
        await workspace.prepare();
      },
      log: (line) => logs.push(line),
    });
    const game = await connect(running);

    await waitFor(
      () => logs.some((line) => line.includes("mirror failed: prepare exploded")),
      2_000,
      "prepare failure log",
    );
    expect(restartRequest(game)).toBeUndefined();
    expect(game.calls.filter((method) => method === "pushFile")).toEqual([]);

    fail = false;
    workspace.writeSource("main.js", "v2\n");
    await waitFor(() => restartRequest(game) !== undefined, 2_000, "recovered push");
    expect(restartRequest(game)?.files).toEqual(["/data/config.json", "/main.js"]);
    expect(
      game.requests.filter(
        (entry) =>
          entry.method === "pushFile" &&
          (entry.params as { filename: string }).filename === "/data/restart.request.json",
      ),
    ).toHaveLength(1);
  });

  it("a failed push writes no restart request; a later valid change does", async () => {
    const workspace = makeWorkspace({ "main.js": "v1\n" });
    const logs: string[] = [];
    const server = await startBridge({ port: 0 });
    const realRequest = server.request.bind(server);
    let failPush = true;
    server.request = ((method: BridgeMethod, params?: unknown) =>
      method === "pushFile" && failPush
        ? Promise.reject(new Error("push exploded"))
        : realRequest(method, params)) as typeof server.request;

    const running = await runBridge({
      bridge: server,
      mirrorDir: workspace.out,
      watchDir: workspace.source,
      watchFiles: [workspace.config],
      prepare: () => workspace.prepare(),
      log: (line) => logs.push(line),
      logError: (line) => logs.push(line),
    });
    cleanups.push(() => running.stop());
    const game = await connect(running);

    await waitFor(
      () => logs.some((line) => line.includes("mirror failed: push exploded")),
      2_000,
      "push failure log",
    );
    expect(restartRequest(game)).toBeUndefined();
    expect(
      game.requests.some(
        (entry) =>
          entry.method === "pushFile" &&
          (entry.params as { filename: string }).filename === "/data/restart.request.json",
      ),
    ).toBe(false);

    failPush = false;
    workspace.writeSource("main.js", "v2\n");
    await waitFor(() => restartRequest(game) !== undefined, 2_000, "recovered push");
    expect(game.file("home", "/main.js")).toBe("v2\n");
    expect(
      game.requests.filter(
        (entry) =>
          entry.method === "pushFile" &&
          (entry.params as { filename: string }).filename === "/data/restart.request.json",
      ),
    ).toHaveLength(1);
  });

  it("logs once and stops watching when the mirror directory is missing", async () => {
    const workspace = makeWorkspace({ "main.js": "v1\n" });
    const logs: string[] = [];
    const missingDir = path.join(workspace.root, "never-created");
    const running = await runBridge({
      port: 0,
      mirrorDir: missingDir,
      watchDir: workspace.source,
      watchFiles: [workspace.config],
      prepare: () => undefined,
      log: (line) => logs.push(line),
      logError: (line) => logs.push(line),
    });
    cleanups.push(() => running.stop());
    const game = await connect(running);

    await waitFor(
      () => logs.some((line) => line.includes(`mirror directory missing: ${missingDir}`)),
      2_000,
      "missing mirror directory log",
    );
    expect(running.server.state.listening).toBe(true);
    expect(
      logs.filter((line) => line.includes(`mirror directory missing: ${missingDir}`)),
    ).toHaveLength(1);

    const pushesBefore = game.requests.filter((entry) => entry.method === "pushFile").length;
    workspace.writeSource("main.js", "after stop\n");
    await new Promise<void>((resolve) => setTimeout(resolve, 600));
    expect(game.requests.filter((entry) => entry.method === "pushFile")).toHaveLength(pushesBefore);
    expect(restartRequest(game)).toBeUndefined();
  });

  it("honors --server instead of hardcoding home", async () => {
    const workspace = makeWorkspace({ "main.js": "v1\n" });
    const running = await start(workspace, { server: "n00dles" });
    const game = await connect(running, undefined, {
      servers: [
        { hostname: "home", hasAdminRights: true, purchasedByPlayer: false },
        { hostname: "n00dles", hasAdminRights: true, purchasedByPlayer: false },
      ],
    });

    await waitFor(() => restartRequest(game, "n00dles") !== undefined, 2_000, "restart on n00dles");

    expect(game.file("home", "/data/restart.request.json")).toBeUndefined();
    expect(game.fileNames("home")).toEqual([]);
    expect(game.file("n00dles", "/main.js")).toBe("v1\n");
    expect(
      game.requests
        .filter((entry) => entry.method === "pushFile")
        .every((entry) => (entry.params as { server: string }).server === "n00dles"),
    ).toBe(true);
  });

  it("logs once and keeps the server up when the watch directory is missing", async () => {
    const workspace = makeWorkspace({ "main.js": "v1\n" });
    const logs: string[] = [];
    const running = await start(workspace, {
      watchDir: path.join(workspace.root, "missing-source"),
      log: (line) => logs.push(line),
    });

    expect(running.server.state.listening).toBe(true);
    expect(logs.filter((line) => line.includes("watch directory missing"))).toHaveLength(1);
    expect(logs.some((line) => line.includes("bridge: watching"))).toBe(false);
  });
});

describe("bridge without --mirror", () => {
  it("stays server-only and starts no watcher", async () => {
    const logs: string[] = [];
    const running = await runBridge({ port: 0, log: (line) => logs.push(line) });
    cleanups.push(() => running.stop());

    expect(running.mirror).toBeUndefined();
    expect(running.server.state.listening).toBe(true);
    expect(logs.some((line) => line.includes("bridge: watching"))).toBe(false);

    const game = await connect(running);
    expect(game.connected).toBe(true);
    expect(running.server.state.connected).toBe(true);
    expect(game.calls).toEqual([]);
  });
});
