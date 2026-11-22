import { afterEach, describe, expect, it } from "vitest";
import {
  COMMAND_DIRECTORY,
  COMMAND_KIND,
  commandFilePath,
  createCommandId,
  isCommandEnvelope,
  isCommandId,
  pushCommand,
} from "../src/commands";
import { startHarness, type Harness, type HarnessOptions } from "./harness";

const active: Harness[] = [];

async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const running = await startHarness(options);
  active.push(running);
  return running;
}

afterEach(async () => {
  for (const running of active.splice(0)) {
    await running.close();
  }
});

describe("command channel", () => {
  it("validates filename-safe ids", () => {
    expect(isCommandId("cmd-1")).toBe(true);
    expect(isCommandId("a.b_c-9")).toBe(true);
    expect(isCommandId("")).toBe(false);
    expect(isCommandId("../escape")).toBe(false);
    expect(isCommandId("a/b")).toBe(false);
    expect(isCommandId(".hidden")).toBe(false);
    expect(isCommandId("a b")).toBe(false);
    expect(isCommandId("x".repeat(65))).toBe(false);
    expect(commandFilePath("cmd-1")).toBe(`${COMMAND_DIRECTORY}/cmd-1.json`);
    expect(() => commandFilePath("../escape")).toThrow(/invalid command id/i);
  });

  it("pushes one JSON file with the documented envelope", async () => {
    const h = await harness();
    const issuedAt = 1_700_000_000_000;

    const pushed = await pushCommand(h.server, "pause", {
      id: "cmd-1",
      args: { module: "gang" },
      now: () => issuedAt,
    });

    expect(pushed.path).toBe("/data/commands/cmd-1.json");
    expect(pushed.id).toBe("cmd-1");

    const raw = h.game.file("home", pushed.path);
    expect(typeof raw).toBe("string");
    const payload: unknown = JSON.parse(raw as string);
    expect(payload).toEqual({
      kind: COMMAND_KIND,
      id: "cmd-1",
      command: "pause",
      args: { module: "gang" },
      issuedAt,
      source: "bridge",
    });
    expect(isCommandEnvelope(payload)).toBe(true);
    expect(h.game.fileNames("home")).toEqual(["/data/commands/cmd-1.json"]);
    expect(h.game.calls).toEqual(["pushFile"]);
  });

  it("generates a safe id when none is supplied", async () => {
    const h = await harness();

    const first = await pushCommand(h.server, "status", { now: () => 1_700_000_000_000 });
    const second = await pushCommand(h.server, "status", { now: () => 1_700_000_000_000 });

    expect(isCommandId(first.id)).toBe(true);
    expect(isCommandId(second.id)).toBe(true);
    expect(first.id).not.toBe(second.id);
    expect(h.game.fileNames("home")).toEqual(
      [`${COMMAND_DIRECTORY}/${first.id}.json`, `${COMMAND_DIRECTORY}/${second.id}.json`].sort(),
    );
  });

  it("rejects unsafe ids and empty commands before any write", async () => {
    const h = await harness();

    for (const id of ["../x", "a/b", ".hidden", "a b", ""]) {
      await expect(pushCommand(h.server, "pause", { id })).rejects.toThrow(/invalid command id/i);
    }
    await expect(pushCommand(h.server, "   ")).rejects.toThrow(/non-empty/i);

    expect(h.game.fileNames("home")).toEqual([]);
    expect(h.game.calls).toEqual([]);
  });

  it("lets the caller choose the game server", async () => {
    const h = await harness({
      game: {
        servers: [
          { hostname: "home", hasAdminRights: true, purchasedByPlayer: false },
          { hostname: "pserv-0", hasAdminRights: true, purchasedByPlayer: true },
        ],
      },
    });

    await pushCommand(h.server, "pause", { id: "cmd-2", server: "pserv-0" });

    expect(h.game.file("pserv-0", "/data/commands/cmd-2.json")).toBeDefined();
    expect(h.game.file("home", "/data/commands/cmd-2.json")).toBeUndefined();
  });

  it("does not expose a deletion path", async () => {
    const h = await harness();
    await pushCommand(h.server, "pause", { id: "cmd-3" });

    expect(h.game.calls).not.toContain("deleteFile");
  });

  it("creates ids that include the clock component", () => {
    expect(createCommandId(1_700_000_000_000)).toMatch(/^[a-z0-9]+-[a-z0-9]+$/);
  });

  it("rejects envelopes with the wrong shape", () => {
    expect(isCommandEnvelope(null)).toBe(false);
    expect(isCommandEnvelope({ kind: COMMAND_KIND })).toBe(false);
    expect(
      isCommandEnvelope({
        kind: "something-else",
        id: "cmd-1",
        command: "pause",
        args: {},
        issuedAt: 1,
        source: "bridge",
      }),
    ).toBe(false);
  });
});
