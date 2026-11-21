import { describe, expect, it } from "vitest";
import {
  METHODS,
  hasGameExtension,
  isBridgeMethod,
  parseRequestBody,
  parseRequestText,
  parseResponseText,
  type RfaFailure,
} from "../src/protocol";

function failureOf(parsed: ReturnType<typeof parseRequestText>): RfaFailure {
  if (parsed.ok) {
    throw new Error("expected the parser to reject the body");
  }
  return parsed.response;
}

describe("protocol: request parsing", () => {
  it("lists the complete eleven-method v3.0.1 table", () => {
    expect(METHODS).toHaveLength(11);
    expect(METHODS).toContain("pushFile");
    expect(METHODS).toContain("getSaveFile");
    expect(METHODS).toContain("deleteFile");
  });

  it("excludes deleteFile from methods the bridge may issue", () => {
    expect(isBridgeMethod("pushFile")).toBe(true);
    expect(isBridgeMethod("getAllServers")).toBe(true);
    expect(isBridgeMethod("deleteFile")).toBe(false);
    expect(isBridgeMethod("notAMethod")).toBe(false);
  });

  it("matches the game's text/script extension set, case-sensitively", () => {
    expect(hasGameExtension("/main.js")).toBe(true);
    expect(hasGameExtension("/theme.css")).toBe(true);
    expect(hasGameExtension("/data/config.json")).toBe(true);
    expect(hasGameExtension("/README.md")).toBe(false);
    expect(hasGameExtension("/MAIN.JS")).toBe(false);
  });

  it.each(["null", "[]", '"a string"', "42", "true", "not json", ""])(
    "turns the malformed body %j into a well-formed id:null error",
    (raw) => {
      const response = failureOf(parseRequestText(raw));
      expect(response.jsonrpc).toBe("2.0");
      expect(response.id).toBeNull();
      expect(typeof response.error).toBe("string");
      expect(response.error.length).toBeGreaterThan(0);
    },
  );

  it("uses the supplied id when only the method is missing", () => {
    const response = failureOf(parseRequestText(JSON.stringify({ id: 7 })));
    expect(response.id).toBe(7);
    expect(response.error).toMatch(/missing method/i);
  });

  it("rejects a missing or unusable id with id:null", () => {
    for (const body of [{}, { id: {} }, { id: true }, { id: [], method: "getAllServers" }]) {
      const response = failureOf(parseRequestBody(body));
      expect(response.id).toBeNull();
      expect(response.error).toMatch(/id/i);
    }
  });

  it("reports an unknown method while preserving the id", () => {
    const response = failureOf(
      parseRequestText(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "nope" })),
    );
    expect(response.id).toBe(3);
    expect(response.error).toMatch(/unknown method: nope/i);
  });

  it("rejects non-object params instead of throwing", () => {
    for (const params of [[], "x", 3, true]) {
      const response = failureOf(
        parseRequestText(JSON.stringify({ id: 3, method: "pushFile", params })),
      );
      expect(response.id).toBe(3);
      expect(response.error).toMatch(/invalid params/i);
    }
  });

  it("parses a valid request and normalizes the envelope", () => {
    const parsed = parseRequestText(
      JSON.stringify({ jsonrpc: "2.0", id: 12, method: "getFile", params: { filename: "/a.js" } }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.request).toEqual({
      jsonrpc: "2.0",
      id: 12,
      method: "getFile",
      params: { filename: "/a.js" },
    });
  });

  it("accepts a missing jsonrpc field and an omitted params field", () => {
    const parsed = parseRequestText(JSON.stringify({ id: 1, method: "getAllServers" }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.request.jsonrpc).toBe("2.0");
    expect("params" in parsed.request).toBe(false);
  });
});

describe("protocol: response parsing", () => {
  it("parses success and error envelopes", () => {
    expect(parseResponseText('{"jsonrpc":"2.0","id":1,"result":[{"hostname":"home"}]}')).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: [{ hostname: "home" }],
    });
    expect(parseResponseText('{"jsonrpc":"2.0","id":2,"error":"File does not exist"}')).toEqual({
      jsonrpc: "2.0",
      id: 2,
      error: "File does not exist",
    });
  });

  it("ignores frames that cannot be correlated", () => {
    for (const raw of ["null", "[]", '"x"', "42", "not json", '{"result":"no id"}', '{"id":1}']) {
      expect(parseResponseText(raw)).toBeNull();
    }
  });

  it("prefers error when both keys are present", () => {
    const response = parseResponseText(JSON.stringify({ id: 5, result: "ignored", error: "boom" }));
    expect(response).toEqual({ jsonrpc: "2.0", id: 5, error: "boom" });
  });

  it("preserves a null result instead of treating it as missing", () => {
    expect(parseResponseText('{"id":5,"result":null}')).toEqual({
      jsonrpc: "2.0",
      id: 5,
      result: null,
    });
  });
});
