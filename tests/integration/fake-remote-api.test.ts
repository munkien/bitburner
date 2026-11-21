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
    expect(typeof (await client.call("getDefinitionFile"))).toBe("string");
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
    expect([...Buffer.from(save.save, "base64")]).toEqual([...SAVE]);
  });

  it("push overwrite keeps birth time and advances modified time", async () => {
    const push = (content: string) =>
      client.call("pushFile", { filename: "a.js", content, server: "home" });
    const metaOf = async () =>
      (await client.call("getFileMetadata", { filename: "a.js", server: "home" })) as Record<
        string,
        string
      >;
    await push("one");
    const first = await metaOf();
    await push("two");
    const second = await metaOf();
    expect(second["btime"]).toBe(first["btime"]);
    expect(second["mtime"]).not.toBe(first["mtime"]);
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
});
