import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mirrorRepo, readRepoTree } from "../src/mirror";
import { startHarness, type Harness } from "./harness";

const dirs: string[] = [];
const active: Harness[] = [];

function makeRepo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "bridge-mirror-"));
  dirs.push(root);
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(root, name);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

async function harness(): Promise<Harness> {
  const running = await startHarness();
  active.push(running);
  return running;
}

afterEach(async () => {
  for (const running of active.splice(0)) {
    await running.close();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("readRepoTree", () => {
  it("keeps only allowlisted extensions and skips ignored directories", () => {
    const root = makeRepo({
      "main.js": "main\n",
      "notes.md": "# notes\n",
      "data/config.json": "{}\n",
      "node_modules/vendor.js": "vendor\n",
      "nested/tool.ts": "tool\n",
    });

    const tree = readRepoTree(root);

    expect([...tree.keys()].sort()).toEqual(["/data/config.json", "/main.js", "/nested/tool.ts"]);
    expect(tree.get("/main.js")?.bytes).toBeGreaterThan(0);
  });

  it("accepts a custom extension allowlist", () => {
    const root = makeRepo({ "a.js": "a\n", "b.txt": "b\n", "c.json": "c\n" });

    expect([...readRepoTree(root, { extensions: [".txt"] }).keys()]).toEqual(["/b.txt"]);
  });

  it("includes the game's .css text extension", () => {
    const root = makeRepo({ "theme.css": "body {}\n", "notes.md": "# no\n" });

    expect([...readRepoTree(root).keys()]).toEqual(["/theme.css"]);
  });
});

describe("mirrorRepo", () => {
  it("pushes only added and changed files, and never deletes", async () => {
    const h = await harness();
    h.game.seedFile("home", "/unchanged.js", "same\n");
    h.game.seedFile("home", "/changed.js", "game version\n");
    h.game.seedFile("home", "/stale.js", "orphan\n");
    h.game.seedFile("home", "/other/thing.js", "unrelated\n");

    const root = makeRepo({
      "unchanged.js": "same\n",
      "changed.js": "repo version\n",
      "new.js": "new\n",
      "data/config.json": "{}\n",
      "notes.md": "# not pushed\n",
      "node_modules/vendor.js": "ignored\n",
    });

    const result = await mirrorRepo(h.server, { localDir: root });

    expect(result.added).toEqual(["/data/config.json", "/new.js"]);
    expect(result.changed).toEqual(["/changed.js"]);
    expect(result.unchanged).toEqual(["/unchanged.js"]);
    expect(result.pushed).toEqual(["/changed.js", "/data/config.json", "/new.js"]);
    expect(result.gameOnly).toEqual(["/stale.js"]);
    expect(result.localFiles).toBe(4);
    expect(result.gameFiles).toBe(4);
    expect(result.bytes).toBe(
      Buffer.byteLength("repo version\n") + Buffer.byteLength("{}\n") + Buffer.byteLength("new\n"),
    );

    expect(h.game.file("home", "/changed.js")).toBe("repo version\n");
    expect(h.game.file("home", "/new.js")).toBe("new\n");
    expect(h.game.file("home", "/data/config.json")).toBe("{}\n");
    // Repo wins, but the game-only file is still there: no deletion (C2).
    expect(h.game.file("home", "/stale.js")).toBe("orphan\n");
    expect(h.game.file("home", "/other/thing.js")).toBe("unrelated\n");

    expect(h.game.calls.filter((method) => method === "getAllFiles")).toHaveLength(1);
    expect(h.game.calls.filter((method) => method === "getAllFileMetadata")).toHaveLength(1);
    expect(h.game.calls.filter((method) => method === "pushFile")).toHaveLength(3);
    expect(h.game.calls).not.toContain("deleteFile");
  });

  it("is idempotent on a second run and leaves removals alone", async () => {
    const h = await harness();
    const root = makeRepo({ "main.js": "main\n", "data/config.json": "{}\n" });
    await mirrorRepo(h.server, { localDir: root });
    h.game.seedFile("home", "/stale.js", "orphan\n");

    const second = await mirrorRepo(h.server, { localDir: root });

    expect(second.pushed).toEqual([]);
    expect(second.added).toEqual([]);
    expect(second.changed).toEqual([]);
    expect(second.unchanged).toEqual(["/data/config.json", "/main.js"]);
    expect(second.gameOnly).toEqual(["/stale.js"]);
    expect(h.game.fileNames("home")).toEqual(["/data/config.json", "/main.js", "/stale.js"]);
  });

  it("honors a custom extension allowlist and reports game-only files", async () => {
    const h = await harness();
    h.game.seedFile("home", "/old.txt", "old\n");
    h.game.seedFile("home", "/ignored.js", "js\n");
    const root = makeRepo({ "note.txt": "new\n", "script.js": "js\n" });

    const result = await mirrorRepo(h.server, { localDir: root, extensions: [".txt"] });

    expect(result.pushed).toEqual(["/note.txt"]);
    expect(result.gameOnly).toEqual(["/ignored.js", "/old.txt"]);
    expect(h.game.file("home", "/note.txt")).toBe("new\n");
    expect(h.game.file("home", "/script.js")).toBeUndefined();
    expect(h.game.file("home", "/ignored.js")).toBe("js\n");
  });
});
