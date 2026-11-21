import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildTree, diffTrees, treeHash, unpushablePaths } from "../../packages/bridge/src/mirror";
import { supervisorTick, type SupervisorNs } from "../../packages/suite/src/supervisor";

const dirs: string[] = [];

function fixtureTree(files: Record<string, string>): { suiteSrc: string; configFile: string } {
  const root = mkdtempSync(path.join(tmpdir(), "bridge-mirror-"));
  dirs.push(root);
  const suiteSrc = path.join(root, "suite");
  mkdirSync(path.join(suiteSrc, "orchestrator"), { recursive: true });
  mkdirSync(path.join(suiteSrc, "testing"), { recursive: true });
  mkdirSync(path.join(suiteSrc, "simulation"), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(suiteSrc, name), content);
  }
  const configFile = path.join(root, "config.json");
  writeFileSync(configFile, '{"preset":"balanced"}');
  return { suiteSrc, configFile };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("mirror tree", () => {
  it("collects suite sources plus config and excludes test-only code", () => {
    const { suiteSrc, configFile } = fixtureTree({
      "main.ts": "export const a = 1;\n",
      "orchestrator/loop.ts": "export const b = 2;\n",
      "testing/fakeNs.ts": "export const c = 3;\n",
      "simulation/run.ts": "export const d = 4;\n",
      "README.md": "not a script\n",
    });

    const tree = buildTree({ suiteSrc, configFile });

    expect([...tree.keys()].sort()).toEqual([
      "/data/config.json",
      "/main.ts",
      "/orchestrator/loop.ts",
    ]);
  });

  it("diffs changes and never proposes deletion", () => {
    const { suiteSrc, configFile } = fixtureTree({ "main.ts": "one\n" });
    const first = buildTree({ suiteSrc, configFile });

    writeFileSync(path.join(suiteSrc, "main.ts"), "two\n");
    writeFileSync(path.join(suiteSrc, "supervisor.ts"), "new\n");
    const second = buildTree({ suiteSrc, configFile });
    const diff = diffTrees(first, second);

    expect(diff.changed.map((file) => file.gamePath)).toEqual(["/main.ts"]);
    expect(diff.added.map((file) => file.gamePath)).toEqual(["/supervisor.ts"]);
    expect(diff.removed).toEqual([]);
  });

  it("reports removals without applying them", () => {
    const { suiteSrc, configFile } = fixtureTree({ "main.ts": "one\n", "extra.ts": "x\n" });
    const first = buildTree({ suiteSrc, configFile });
    rmSync(path.join(suiteSrc, "extra.ts"));
    const second = buildTree({ suiteSrc, configFile });

    expect(diffTrees(first, second).removed).toEqual(["/extra.ts"]);
  });

  it("hashes the pushed set stably", () => {
    const { suiteSrc, configFile } = fixtureTree({ "main.ts": "one\n" });
    const a = treeHash(buildTree({ suiteSrc, configFile }));
    const b = treeHash(buildTree({ suiteSrc, configFile }));

    expect(a).toBe(b);
    expect(a).toHaveLength(16);
  });

  it("every pushed path has a game-legal extension", () => {
    const { suiteSrc, configFile } = fixtureTree({ "main.ts": "one\n", "notes.json": "{}" });
    // .json is a legal text file in-game; the tree only adds .ts plus config.
    expect(unpushablePaths(buildTree({ suiteSrc, configFile }))).toEqual([]);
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
    isRunning: () => true,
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
    expect(killed).toEqual(["main.ts"]);
    expect(execs).toEqual(["main.ts"]);
    expect(files.get("/data/restart.ack.json")).toContain('"hash": "abc"');

    // Same request again: no second restart.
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

  it("does not acknowledge a failed exec", () => {
    const { ns, files } = fakeSupervisor();
    files.set("/data/restart.request.json", request);
    (ns as unknown as { exec: () => number }).exec = () => 0;

    expect(supervisorTick(ns, 10)).toBe(false);
    expect(files.has("/data/restart.ack.json")).toBe(false);
  });
});
