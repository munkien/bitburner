import { gunzipSync } from "node:zlib";
import { isPlainObject } from "./protocol";

/**
 * `getSaveFile` has two encodings (v3.0.1, `RemoteFileAPI/MessageHandlers.ts`):
 *
 * - `binary: false` — `save` is a string. In practice it is either the raw JSON
 *   save (older builds / the research note's description) or the base64
 *   fallback produced by `encodeJsonSaveString` when the browser lacks
 *   CompressionStreams. `decodeSaveJson` accepts both.
 * - `binary: true` — the save is gzip-compressed JSON, serialized one character
 *   per byte (`String.fromCharCode(byte)`). Rebuild the bytes with the char
 *   codes, then gunzip.
 *
 * This module never writes a save file (C5); it only decodes what the game sent.
 */

export interface SaveFileResult {
  readonly identifier: string;
  readonly binary: boolean;
  readonly save: string;
}

export interface DecodedTextSave {
  readonly identifier: string;
  readonly binary: false;
  readonly text: string;
}

export interface DecodedBinarySave {
  readonly identifier: string;
  readonly binary: true;
  readonly bytes: Uint8Array;
}

export type DecodedSaveFile = DecodedTextSave | DecodedBinarySave;

/**
 * Convert the game's one-character-per-byte string back to bytes.
 *
 * A code unit above 255 means the payload was not produced by
 * `String.fromCharCode`; truncating it would silently corrupt the save, so this
 * throws instead.
 */
export function binaryStringToBytes(save: string): Uint8Array {
  const bytes = new Uint8Array(save.length);
  for (let index = 0; index < save.length; index += 1) {
    const code = save.charCodeAt(index);
    if (code > 0xff) {
      throw new Error(
        `bridge: binary save contains a non-byte character at index ${String(index)} (code ${String(code)})`,
      );
    }
    bytes[index] = code;
  }
  return bytes;
}

/** Inverse of `binaryStringToBytes`, for fixtures and snapshot tooling. */
export function bytesToBinaryString(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkSize = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return chunks.join("");
}

/** Validate and decode a `getSaveFile` result. Throws a plain Error on misuse. */
export function decodeSaveFile(result: unknown): DecodedSaveFile {
  if (!isPlainObject(result)) {
    throw new Error("bridge: getSaveFile result must be an object");
  }
  const identifier = result["identifier"];
  if (typeof identifier !== "string") {
    throw new Error("bridge: getSaveFile result is missing a string identifier");
  }
  const binary = result["binary"];
  if (typeof binary !== "boolean") {
    throw new Error("bridge: getSaveFile result is missing a boolean binary flag");
  }
  const save = result["save"];
  if (typeof save !== "string") {
    throw new Error("bridge: getSaveFile result is missing a string save payload");
  }

  if (binary) {
    return { identifier, binary: true, bytes: binaryStringToBytes(save) };
  }
  return { identifier, binary: false, text: save };
}

/**
 * Return the save's JSON text.
 *
 * Binary saves are gzip; text saves are JSON or (in the browser fallback path)
 * base64-encoded JSON. The return value is not parsed here: callers that need
 * fields parse it themselves and decide how much of the save they trust.
 */
export function decodeSaveJson(decoded: DecodedSaveFile): string {
  if (decoded.binary) {
    return gunzipSync(decoded.bytes).toString("utf8");
  }

  const text = decoded.text;
  if (text.trimStart().startsWith("{")) {
    return text;
  }

  // `encodeJsonSaveString` falls back to btoa(unescape(encodeURIComponent(json)))
  // when CompressionStreams is unavailable. A save is never empty, so an empty
  // base64 result means this is not that encoding.
  const base64 = text.trim();
  if (base64.length > 0 && base64.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    try {
      const candidate = Buffer.from(base64, "base64").toString("utf8");
      if (candidate.trimStart().startsWith("{")) {
        return candidate;
      }
    } catch {
      // Fall through to the original text.
    }
  }
  return text;
}
