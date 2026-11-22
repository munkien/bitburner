import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ENTRYPOINT = path.join(REPO_ROOT, "packages", "bridge", "src", "index.ts");
const dirs: string[] = [];

interface CliRun {
  readonly child: ChildProcess;
  readonly output: () => string;
  waitForOutput(text: string, timeoutMs: number): Promise<void>;
  stop(): Promise<number | null>;
}

function startCli(args: readonly string[]): CliRun {
  const child = spawn(process.execPath, ["--import", "tsx", ENTRYPOINT, ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    output += chunk;
  });

  return {
    child,
    output: () => output,
    waitForOutput(text: string, timeoutMs: number): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`timed out waiting for ${JSON.stringify(text)} in:\n${output}`));
        }, timeoutMs);
        const check = (): void => {
          if (output.includes(text)) {
            clearTimeout(timer);
            child.stdout.off("data", check);
            child.stderr.off("data", check);
            resolve();
          }
        };
        child.stdout.on("data", check);
        child.stderr.on("data", check);
        child.once("exit", () => {
          clearTimeout(timer);
          reject(new Error(`CLI exited before printing ${JSON.stringify(text)}:\n${output}`));
        });
        check();
      });
    },
    stop(): Promise<number | null> {
      if (child.exitCode !== null) {
        return Promise.resolve(child.exitCode);
      }
      return new Promise<number | null>((resolve) => {
        child.once("exit", (code) => resolve(code));
        child.kill("SIGTERM");
      });
    },
  };
}

async function stopQuietly(run: CliRun | undefined): Promise<void> {
  if (run === undefined) {
    return;
  }
  if (run.child.exitCode === null) {
    run.child.kill("SIGKILL");
  }
  await new Promise<void>((resolve) => {
    if (run.child.exitCode !== null) {
      resolve();
      return;
    }
    run.child.once("exit", () => resolve());
  });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("bridge CLI --mirror", () => {
  it("starts the watch loop and logs the watching line", async () => {
    const mirrorDir = mkdtempSync(path.join(tmpdir(), "bridge-cli-"));
    dirs.push(mirrorDir);
    const run = startCli(["--mirror", mirrorDir, "--port", "0"]);
    try {
      await run.waitForOutput("bridge: watching", 10_000);
      expect(run.output()).toContain(
        `bridge: watching ${path.join(REPO_ROOT, "packages", "suite", "src")}`,
      );
      // The signal handlers are installed after runBridge returns; give the
      // CLI a moment so SIGTERM exercises the graceful shutdown path.
      await run.waitForOutput("bridge: state", 10_000);
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    } finally {
      const code = await run.stop();
      expect(code).toBe(0);
      await stopQuietly(run);
    }
  }, 20_000);

  it("keeps server-only behaviour without --mirror", async () => {
    const run = startCli(["--port", "0"]);
    try {
      await run.waitForOutput("bridge: listening", 10_000);
      await new Promise<void>((resolve) => setTimeout(resolve, 400));
      expect(run.output()).not.toContain("bridge: watching");
    } finally {
      const code = await run.stop();
      expect(code).toBe(0);
      await stopQuietly(run);
    }
  }, 20_000);
});
