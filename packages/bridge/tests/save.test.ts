import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  binaryStringToBytes,
  bytesToBinaryString,
  decodeSaveFile,
  decodeSaveJson,
} from "../src/save";

const SAVE_JSON = '{"ctor":"BitburnerSaveObject","data":{"PlayerSave":"{}"}}';

describe("save decoding", () => {
  it("round-trips every byte value through the one-char-per-byte encoding", () => {
    const bytes = new Uint8Array(256);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = index;
    }

    const encoded = bytesToBinaryString(bytes);
    expect(encoded).toHaveLength(256);
    expect(Array.from(binaryStringToBytes(encoded))).toEqual(Array.from(bytes));
  });

  it("decodes a binary save to bytes and gunzips it to JSON", () => {
    const gzipped = new Uint8Array(gzipSync(Buffer.from(SAVE_JSON, "utf8")));
    const decoded = decodeSaveFile({
      identifier: "player-1",
      binary: true,
      save: bytesToBinaryString(gzipped),
    });

    expect(decoded.identifier).toBe("player-1");
    expect(decoded.binary).toBe(true);
    if (!decoded.binary) {
      throw new Error("expected a binary save");
    }
    expect(Array.from(decoded.bytes)).toEqual(Array.from(gzipped));
    expect(decodeSaveJson(decoded)).toBe(SAVE_JSON);
  });

  it("decodes the non-binary JSON encoding", () => {
    const decoded = decodeSaveFile({
      identifier: "player-2",
      binary: false,
      save: SAVE_JSON,
    });

    expect(decoded.binary).toBe(false);
    if (decoded.binary) {
      throw new Error("expected a text save");
    }
    expect(decoded.text).toBe(SAVE_JSON);
    expect(decodeSaveJson(decoded)).toBe(SAVE_JSON);
  });

  it("accepts the base64 fallback used when CompressionStreams is unavailable", () => {
    const base64 = Buffer.from(SAVE_JSON, "utf8").toString("base64");
    const decoded = decodeSaveFile({ identifier: "player-3", binary: false, save: base64 });

    expect(decodeSaveJson(decoded)).toBe(SAVE_JSON);
  });

  it("rejects a character outside the byte range instead of corrupting the save", () => {
    expect(() => binaryStringToBytes("ok\u0100bad")).toThrow(/non-byte character/i);
    expect(() => decodeSaveFile({ identifier: "x", binary: true, save: "\u{1f600}" })).toThrow(
      /non-byte character/i,
    );
  });

  it("rejects malformed getSaveFile results", () => {
    for (const value of [
      null,
      [],
      "save",
      42,
      {},
      { identifier: 1, binary: true, save: "" },
      { identifier: "x", binary: "yes", save: "" },
      { identifier: "x", binary: true, save: 3 },
    ]) {
      expect(() => decodeSaveFile(value)).toThrow(/getSaveFile result/i);
    }
  });

  it("handles an empty binary payload", () => {
    const decoded = decodeSaveFile({ identifier: "x", binary: true, save: "" });
    if (!decoded.binary) {
      throw new Error("expected a binary save");
    }
    expect(decoded.bytes).toHaveLength(0);
    expect(() => decodeSaveJson(decoded)).toThrow();
  });
});
