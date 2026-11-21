import { describe, expect, it } from "vitest";
import { createFakeGameClient, type FakeGameClient } from "./fakeGameClient";
import type { RfaResponse, RfaSuccess } from "../src/protocol";

function respond(game: FakeGameClient, body: unknown): RfaResponse {
  return game.respondTo(JSON.stringify(body));
}

function resultOf(game: FakeGameClient, method: string, params?: Record<string, unknown>): unknown {
  const response = respond(
    game,
    params === undefined
      ? { jsonrpc: "2.0", id: 1, method }
      : { jsonrpc: "2.0", id: 1, method, params },
  );
  if (!("result" in response)) {
    throw new Error(`unexpected error: ${response.error}`);
  }
  return (response as RfaSuccess).result;
}

describe("fake game client: defensive request parsing", () => {
  it.each(["null", "[]", '"a string"', "42", "true", "not json", ""])(
    "answers %j with a well-formed id:null error instead of throwing",
    (raw) => {
      const game = createFakeGameClient();
      const response = game.respondTo(raw);

      expect(response.jsonrpc).toBe("2.0");
      expect(response.id).toBeNull();
      expect("error" in response && typeof response.error === "string").toBe(true);
    },
  );

  it("preserves the id for an unknown method", () => {
    const game = createFakeGameClient();
    const response = respond(game, { jsonrpc: "2.0", id: 9, method: "nope" });

    expect(response.id).toBe(9);
    expect("error" in response && response.error).toMatch(/unknown method/i);
  });

  it("rejects invalid params without throwing", () => {
    const game = createFakeGameClient();
    const response = respond(game, {
      jsonrpc: "2.0",
      id: 4,
      method: "pushFile",
      params: [],
    });

    expect(response.id).toBe(4);
    expect("error" in response && response.error).toMatch(/invalid params/i);
  });
});

describe("fake game client: method table", () => {
  it("implements all eleven v3.0.1 methods", () => {
    const game = createFakeGameClient({
      binary: true,
      saveBytes: new Uint8Array([0, 1, 255]),
      ramPerLine: 2,
    });

    expect(
      resultOf(game, "pushFile", { filename: "/a.js", content: "one\ntwo\n", server: "home" }),
    ).toBe("OK");
    expect(resultOf(game, "getFile", { filename: "/a.js", server: "home" })).toBe("one\ntwo\n");
    expect(resultOf(game, "getFileMetadata", { filename: "/a.js", server: "home" })).toMatchObject({
      filename: "/a.js",
    });
    expect(resultOf(game, "getFileNames", { server: "home" })).toEqual(["/a.js"]);
    expect(resultOf(game, "getAllFiles", { server: "home" })).toEqual([
      { filename: "/a.js", content: "one\ntwo\n" },
    ]);
    expect(resultOf(game, "getAllFileMetadata", { server: "home" })).toHaveLength(1);
    expect(resultOf(game, "calculateRam", { filename: "/a.js", server: "home" })).toBe(4);
    expect(resultOf(game, "getDefinitionFile")).toContain("interface NS");
    expect(resultOf(game, "getSaveFile")).toMatchObject({
      identifier: "fake-save-identifier",
      binary: true,
    });
    expect(resultOf(game, "getAllServers")).toEqual([
      { hostname: "home", hasAdminRights: true, purchasedByPlayer: false },
    ]);

    // The fake models the game, which does support deleteFile. The bridge must
    // never call it; this keeps the fake honest about the protocol surface.
    expect(resultOf(game, "deleteFile", { filename: "/a.js", server: "home" })).toBe("OK");
    expect(resultOf(game, "getFileNames", { server: "home" })).toEqual([]);
    expect(game.calls).toHaveLength(12);
  });

  it("serializes a binary save one character per byte", () => {
    const bytes = new Uint8Array([0, 1, 127, 255]);
    const game = createFakeGameClient({ binary: true, saveBytes: bytes });

    const result = resultOf(game, "getSaveFile") as { binary: boolean; save: string };

    expect(result.binary).toBe(true);
    expect([...result.save].map((char) => char.charCodeAt(0))).toEqual([0, 1, 127, 255]);
  });

  it("returns text saves unchanged when binary is false", () => {
    const game = createFakeGameClient({ binary: false, saveString: '{"ctor":"x"}' });

    expect(resultOf(game, "getSaveFile")).toEqual({
      identifier: "fake-save-identifier",
      binary: false,
      save: '{"ctor":"x"}',
    });
  });

  it("rejects unsupported extensions and unknown files with error strings", () => {
    const game = createFakeGameClient();

    const badExtension = respond(game, {
      id: 1,
      method: "pushFile",
      params: { filename: "/a.md", content: "x", server: "home" },
    });
    expect("error" in badExtension && badExtension.error).toMatch(/invalid file extension/i);

    const missing = respond(game, {
      id: 2,
      method: "getFile",
      params: { filename: "/missing.js", server: "home" },
    });
    expect("error" in missing && missing.error).toMatch(/does not exist/i);

    const badServer = respond(game, {
      id: 3,
      method: "getFileNames",
      params: { server: "nope" },
    });
    expect("error" in badServer && badServer.error).toMatch(/invalid hostname/i);
  });

  it("supports seeding state for mirror tests and records requests", () => {
    const game = createFakeGameClient();
    game.seedFile("home", "/seed.js", "seed\n");

    expect(game.fileNames("home")).toEqual(["/seed.js"]);
    expect(game.files("home")).toEqual(new Map([["/seed.js", "seed\n"]]));
    expect(game.file("home", "/seed.js")).toBe("seed\n");

    resultOf(game, "getFileNames", { server: "home" });
    expect(game.requests).toHaveLength(1);
    expect(game.requests[0]?.method).toBe("getFileNames");
    expect(game.rawFrames).toHaveLength(1);
  });
});
