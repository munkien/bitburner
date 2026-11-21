import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  connectRemoteClient,
  createFakeRemoteApi,
  METHODS,
  type FakeRemoteApi,
  type RemoteClient,
} from "../../packages/suite/src/testing/fakeRemoteApi";

const SERVERS = [
  { hostname: "home", hasAdminRights: true, purchasedByPlayer: false },
  { hostname: "n00dles", hasAdminRights: false, purchasedByPlayer: false },
  { hostname: "pserv-0", hasAdminRights: true, purchasedByPlayer: true },
];
const SAVE = new Uint8Array([0, 255, 128, 1, 2, 3]);

let api: FakeRemoteApi;
let client: RemoteClient;

beforeEach(async () => {
  api = createFakeRemoteApi({ servers: SERVERS, saveBytes: SAVE });
  client = await connectRemoteClient(await api.start());
});
afterEach(async () => {
  await client.close();
  await api.stop();
});

describe("fake Remote API", () => {
  it("round-trips all eleven methods", async () => {
    expect(METHODS).toHaveLength(11);

    expect(
      await client.call("pushFile", { filename: "a.ts", content: "x\ny\n", server: "home" }),
    ).toBe("OK");
    expect(
      await client.call("pushFile", { filename: "b.txt", content: "note", server: "home" }),
    ).toBe("OK");

    expect(await client.call("getFile", { filename: "a.ts", server: "home" })).toBe("x\ny\n");
    expect(await client.call("getFileNames", { server: "home" })).toEqual(["a.ts", "b.txt"]);
    expect(await client.call("getAllFiles", { server: "home" })).toEqual([
      { filename: "a.ts", content: "x\ny\n" },
      { filename: "b.txt", content: "note" },
    ]);

    const meta = (await client.call("getFileMetadata", {
      filename: "a.ts",
      server: "home",
    })) as Record<string, string>;
    expect(Object.keys(meta).sort()).toEqual(["atime", "btime", "filename", "mtime"]);
    expect(meta["filename"]).toBe("a.ts");
    const all = (await client.call("getAllFileMetadata", { server: "home" })) as {
      filename: string;
    }[];
    expect(all.map((m) => m.filename)).toEqual(["a.ts", "b.txt"]);

    // Two non-blank lines at one GB per line.
    expect(await client.call("calculateRam", { filename: "a.ts", server: "home" })).toBe(2);
    const definition = (await client.call("getDefinitionFile")) as string;
    expect(definition.length).toBeGreaterThan(0);
    expect(definition).toContain("NS");
    expect(await client.call("getAllServers")).toEqual(SERVERS);

    expect(await client.call("deleteFile", { filename: "b.txt", server: "home" })).toBe("OK");
    expect(await client.call("getFileNames", { server: "home" })).toEqual(["a.ts"]);
    await expect(client.call("getFile", { filename: "b.txt", server: "home" })).rejects.toThrow(
      /not found/,
    );

    const save = (await client.call("getSaveFile")) as {
      identifier: string;
      binary: boolean;
      save: string;
    };
    expect(Object.keys(save).sort()).toEqual(["binary", "identifier", "save"]);
    expect(typeof save.identifier).toBe("string");
    expect(save.binary).toBe(true);
    // Binary saves are one char per byte (char codes 0-255), not base64.
    expect(save.save).toHaveLength(SAVE.length);
    expect([...save.save].map((char) => char.charCodeAt(0))).toEqual([...SAVE]);
  });

  it("getSaveFile returns a plain save string when binary is false", async () => {
    const plainSave = '{"version":1,"bitNode":1}';
    const plainApi = createFakeRemoteApi({
      servers: SERVERS,
      binary: false,
      saveString: plainSave,
    });
    const plainClient = await connectRemoteClient(await plainApi.start());
    try {
      const save = (await plainClient.call("getSaveFile")) as {
        identifier: string;
        binary: boolean;
        save: string;
      };
      expect(save.binary).toBe(false);
      expect(save.save).toBe(plainSave);
    } finally {
      await plainClient.close();
      await plainApi.stop();
    }
  });

  it("push overwrite keeps birth time and advances atime/mtime", async () => {
    const push = (content: string) =>
      client.call("pushFile", { filename: "a.js", content, server: "home" });
    const metaOf = async () =>
      (await client.call("getFileMetadata", { filename: "a.js", server: "home" })) as Record<
        string,
        string
      >;
    await push("one");
    const first = await metaOf();
    for (const key of ["atime", "btime", "mtime"]) {
      expect(Number.isNaN(Date.parse(first[key]!))).toBe(false);
    }
    expect(await client.call("getFile", { filename: "a.js", server: "home" })).toBe("one");
    expect(await metaOf()).toEqual(first);

    await push("two");
    const second = await metaOf();
    expect(second["btime"]).toBe(first["btime"]);
    expect(second["mtime"]).not.toBe(first["mtime"]);
    expect(second["atime"]).not.toBe(first["atime"]);
    expect(await client.call("getFile", { filename: "a.js", server: "home" })).toBe("two");
  });

  it.each(["a.exe", "noextension", "a.ts.bak", "a.png"])(
    "rejects filename %s like the game",
    async (filename) => {
      await expect(
        client.call("pushFile", { filename, content: "x", server: "home" }),
      ).rejects.toMatchObject({
        code: -32602,
        message: expect.stringContaining("extension"),
      });
      expect(api.fileNames("home")).toEqual([]);
    },
  );

  it.each(["a.js", "a.jsx", "a.ts", "a.tsx", "a.script", "a.txt", "a.json"])(
    "accepts %s",
    async (filename) => {
      expect(await client.call("pushFile", { filename, content: "x", server: "home" })).toBe("OK");
    },
  );

  it("errors on unknown servers, unknown methods and missing params", async () => {
    await expect(client.call("getFileNames", { server: "nowhere" })).rejects.toThrow(
      /Server not found/,
    );
    await expect(client.call("launchMissiles")).rejects.toMatchObject({ code: -32601 });
    await expect(
      client.call("pushFile", { filename: "a.ts", server: "home" }),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it.each([
    { name: "null body", payload: "null", id: null, code: -32600 },
    { name: "array body", payload: "[]", id: null, code: -32600 },
    { name: "string body", payload: '"getDefinitionFile"', id: null, code: -32600 },
    { name: "number body", payload: "42", id: null, code: -32600 },
    {
      name: "object without method",
      payload: '{"jsonrpc":"2.0","id":7}',
      id: 7,
      code: -32600,
    },
    {
      name: "object with null params",
      payload: '{"jsonrpc":"2.0","id":8,"method":"getDefinitionFile","params":null}',
      id: 8,
      code: -32602,
    },
    { name: "malformed JSON", payload: '{"jsonrpc":"2.0"', id: null, code: -32600 },
  ])("replies with a JSON-RPC error for $name and keeps the connection alive", async (row) => {
    const reply = await client.sendRaw(row.payload);
    expect(reply["jsonrpc"]).toBe("2.0");
    expect(reply["id"]).toBe(row.id);
    const error = reply["error"] as { code: number; message: string };
    expect(error.code).toBe(row.code);
    expect(error.message.length).toBeGreaterThan(0);

    // The server survives the bad frame and still answers a valid request.
    const definition = (await client.call("getDefinitionFile")) as string;
    expect(definition).toContain("NS");
    expect(await client.call("getFileNames", { server: "home" })).toEqual([]);
  });
});
