import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { diffTrees, readTree, treeHash } from "../../packages/bridge/src/mirror";
import { supervisorTick, WORKER_SCRIPTS, type SupervisorNs } from "../../packages/suite/src/supervisor";

const dirs: string[] = [];

function uploadDir(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "bridge-out-"));
  dirs.push(root);
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(root, name);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("bridge tree", () => {
  it("maps the assembled upload directory to game paths", () => {
    const dir = uploadDir({
      "main.ts": "console.log('main');\n",
      "economy/workers/hack.js": "console.log('hack');\n",
      "data/config.json": "{}\n",
      "RUN.md": "# instructions\n",
    });

    const tree = readTree(dir);

    expect([...tree.keys()].sort()).toEqual([
      "/data/config.json",
      "/economy/workers/hack.js",
      "/main.ts",
    ]);
    expect(tree.get("/main.ts")?.bytes).toBeGreaterThan(0);
  });

  it("diffs changes and never proposes deletion", () => {
    const dir = uploadDir({ "main.ts": "one\n" });
    const first = readTree(dir);
    writeFileSync(path.join(dir, "main.ts"), "two\n");
    writeFileSync(path.join(dir, "supervisor.ts"), "new\n");
    const second = readTree(dir);
    const diff = diffTrees(first, second);

    expect(diff.changed.map((file) => file.gamePath)).toEqual(["/main.ts"]);
    expect(diff.added.map((file) => file.gamePath)).toEqual(["/supervisor.ts"]);
    expect(diff.removed).toEqual([]);
  });

  it("reports removals without applying them", () => {
    const dir = uploadDir({ "main.ts": "one\n", "extra.js": "x\n" });
    const first = readTree(dir);
    rmSync(path.join(dir, "extra.js"));
    const second = readTree(dir);

    expect(diffTrees(first, second).removed).toEqual(["/extra.js"]);
  });

  it("hashes the pushed set stably", () => {
    const dir = uploadDir({ "main.ts": "one\n" });
    const a = treeHash(readTree(dir));
    const b = treeHash(readTree(dir));

    expect(a).toBe(b);
    expect(a).toHaveLength(16);
  });

  it("produces a different hash when content changes", () => {
    const dir = uploadDir({ "main.ts": "one\n" });
    const before = treeHash(readTree(dir));
    writeFileSync(path.join(dir, "main.ts"), "two\n");

    expect(treeHash(readTree(dir))).not.toBe(before);
  });
});

function fakeSupervisor(): {
  ns: SupervisorNs;
  files: Map<string, string>;
  killed: string[];
  execs: string[];
} {
  const files = new Map<string, string>();
  const killed: string[] = [];
  const execs: string[] = [];
  const ns = {
    read: (path: string) => files.get(path) ?? "",
    write: (path: string, data: string) => {
      files.set(path, data);
    },
    fileExists: (path: string) => files.has(path),
    sleep: async () => undefined,
    tprint: () => undefined,
    kill: (script: string) => {
      killed.push(script);
      return true;
    },
    exec: (script: string) => {
      execs.push(script);
      return 42;
    },
    isRunning: () => false,
  } as unknown as SupervisorNs;
  return { ns, files, killed, execs };
}

describe("supervisor", () => {
  const request = JSON.stringify({ runId: "run-1", hash: "abc", files: ["/main.ts"] });

  it("does nothing without a restart request", () => {
    const { ns, execs } = fakeSupervisor();

    expect(supervisorTick(ns, 1)).toBe(false);
    expect(execs).toEqual([]);
  });

  it("restarts the entrypoint once per hash and writes an ack", () => {
    const { ns, files, killed, execs } = fakeSupervisor();
    files.set("/data/restart.request.json", request);

    expect(supervisorTick(ns, 10)).toBe(true);
    expect(killed).toEqual(["main.ts", ...WORKER_SCRIPTS]);
    expect(execs).toEqual(["main.ts"]);
    expect(files.get("/data/restart.ack.json")).toContain('"hash": "abc"');

    expect(supervisorTick(ns, 20)).toBe(false);
    expect(execs).toEqual(["main.ts"]);
  });

  it("restarts again when the hash changes", () => {
    const { ns, files, execs } = fakeSupervisor();
    files.set("/data/restart.request.json", request);
    supervisorTick(ns, 10);
    files.set(
      "/data/restart.request.json",
      JSON.stringify({ runId: "run-2", hash: "def", files: ["/main.ts"] }),
    );

    expect(supervisorTick(ns, 20)).toBe(true);
    expect(execs).toEqual(["main.ts", "main.ts"]);
  });

  it("does not acknowledge when the old orchestrator worker survives the kill", () => {
    const { ns, files, execs } = fakeSupervisor();
    files.set("/data/restart.request.json", request);
    (ns as unknown as { isRunning: () => boolean }).isRunning = () => true;

    expect(supervisorTick(ns, 10)).toBe(false);
    expect(execs).toEqual([]);
    expect(files.has("/data/restart.ack.json")).toBe(false);
  });

  it("does not acknowledge a failed exec", () => {
    const { ns, files } = fakeSupervisor();
    files.set("/data/restart.request.json", request);
    (ns as unknown as { exec: () => number }).exec = () => 0;

    expect(supervisorTick(ns, 10)).toBe(false);
    expect(files.has("/data/restart.ack.json")).toBe(false);
  });
});
