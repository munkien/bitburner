/**
 * Static proof of the suite's permanent non-goals (spec § 9.5, scenario 5 /
 * anti-scenarios 4 and 9):
 *
 * - no file deletion (`ns.rm`, `ns.deleteFile`, `fs.rm`, ...),
 * - no game write outside the approved `/data` home allow-list,
 * - no direct filesystem writes,
 * - no network access (`fetch`, sockets, http/net imports).
 *
 * The scan tokenizes with TypeScript's own scanner (comments and string bodies
 * are tokens, not code), then resolves write paths through local constants,
 * template literals and simple path-building functions. It is deliberately not
 * a regex over raw text: a comment or a string that mentions `ns.rm` cannot
 * satisfy the rule, and this test file (outside `packages/suite`) is not part
 * of the scanned set.
 *
 * `packages/suite/src/testing` is excluded: it is the harness that models the
 * forbidden operations and enforces its own runtime guard (covered by
 * `harness-fixtures-clock-fs.test.ts`), and it is never pushed to the game.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SyntaxKind } from "typescript/unstable/ast";
import { createScanner } from "typescript/unstable/ast/scanner";
import { describe, expect, it } from "vitest";

const suiteSrcDir = fileURLToPath(new URL("../../packages/suite/src", import.meta.url));

/**
 * The approved home writes: JSON files directly under `/data`, plus the run
 * recorder's per-run files under `/data/runs` (an approved feature, see
 * `.tenet/runs/2026-11-20-bn1-suite/run-recording.md`). Mirrors the runtime
 * guard in `packages/suite/src/testing/fileSystem.ts`.
 */
const WRITABLE = /^\/data\/(?:runs\/[^/]+\.(?:txt|json)|[^/]+\.json)$/;

const FILE_DELETION_METHODS = new Set([
  "rm",
  "rmSync",
  "rmdir",
  "rmdirSync",
  "unlink",
  "unlinkSync",
  "deleteFile",
]);

const DIRECT_FILE_WRITE_METHODS = new Set([
  "writeFile",
  "writeFileSync",
  "appendFile",
  "appendFileSync",
  "createWriteStream",
]);

const NETWORK_MODULES = /^(?:node:)?(?:http|https|net|tls|dgram|dns|ws)(?:\/.*)?$/;
const FILE_SYSTEM_MODULES = /^(?:node:)?fs(?:\/promises)?$/;

const NETWORK_CONSTRUCTORS = new Set([
  "WebSocket",
  "WebSocketServer",
  "Socket",
  "XMLHttpRequest",
  "EventSource",
]);

export type ViolationKind = "deletion" | "write" | "network" | "direct-file-write";

export interface StaticViolation {
  readonly kind: ViolationKind;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

export interface StaticScan {
  readonly files: readonly string[];
  /** Number of `*.write` call sites whose path was checked. */
  readonly writeCallSites: number;
  readonly violations: readonly StaticViolation[];
}

interface Token {
  readonly kind: SyntaxKind;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

function walkTsFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Tokenize TypeScript, including template substitutions. The scanner returns a
 * plain `}` for the end of a template head, so re-scan it as a template token;
 * that keeps `${...}` code visible while the literal text stays one token.
 */
function tokenize(text: string): Token[] {
  const scanner = createScanner(true, 0, text);
  const tokens: Token[] = [];
  const templates: number[] = [];
  let kind = scanner.scan();
  while (kind !== SyntaxKind.EndOfFile) {
    if (kind === SyntaxKind.TemplateHead) {
      templates.push(0);
    } else if (kind === SyntaxKind.OpenBraceToken && templates.length > 0) {
      templates[templates.length - 1] = (templates[templates.length - 1] ?? 0) + 1;
    } else if (kind === SyntaxKind.CloseBraceToken && templates.length > 0) {
      const depth = templates[templates.length - 1] ?? 0;
      if (depth > 0) {
        templates[templates.length - 1] = depth - 1;
      } else {
        const rescanned = scanner.reScanTemplateToken(false);
        tokens.push({
          kind: rescanned,
          start: scanner.getTokenStart(),
          end: scanner.getTokenEnd(),
          text: scanner.getTokenText(),
        });
        if (rescanned === SyntaxKind.TemplateTail) {
          templates.pop();
        }
        kind = scanner.scan();
        continue;
      }
    }
    tokens.push({
      kind,
      start: scanner.getTokenStart(),
      end: scanner.getTokenEnd(),
      text: scanner.getTokenText(),
    });
    kind = scanner.scan();
  }
  return tokens;
}

const OPENERS = new Set<SyntaxKind>([
  SyntaxKind.OpenParenToken,
  SyntaxKind.OpenBraceToken,
  SyntaxKind.OpenBracketToken,
]);
const CLOSERS = new Set<SyntaxKind>([
  SyntaxKind.CloseParenToken,
  SyntaxKind.CloseBraceToken,
  SyntaxKind.CloseBracketToken,
]);

function isIdentifier(token: Token | undefined): token is Token {
  return token !== undefined && token.kind === SyntaxKind.Identifier;
}

function isString(token: Token | undefined): token is Token {
  return token !== undefined && token.kind === SyntaxKind.StringLiteral;
}

function decodeString(text: string): string | undefined {
  const quote = text[0];
  if ((quote !== `"` && quote !== `'`) || text.length < 2 || text.at(-1) !== quote) {
    return undefined;
  }
  let out = "";
  for (let index = 1; index < text.length - 1; index += 1) {
    const char = text[index] as string;
    if (char !== "\\") {
      out += char;
      continue;
    }
    const next = text[index + 1];
    if (next === undefined) {
      return undefined;
    }
    const escapes: Record<string, string> = {
      n: "\n",
      r: "\r",
      t: "\t",
      "\\": "\\",
      "'": "'",
      '"': '"',
      "`": "`",
      $: "$",
    };
    out += escapes[next] ?? next;
    index += 1;
  }
  return out;
}

/**
 * Index of the closing bracket matching `text[start]`, aware of strings,
 * templates and comments so a `}` inside a path template is not miscounted.
 */
function matchingBracket(text: string, start: number): number | undefined {
  const open = text[start];
  const close = open === "{" ? "}" : open === "(" ? ")" : open === "[" ? "]" : undefined;
  if (close === undefined) {
    return undefined;
  }
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index] as string;
    if (char === `"` || char === `'`) {
      index = skipQuoted(text, index);
      continue;
    }
    if (char === "`") {
      index = skipTemplate(text, index);
      continue;
    }
    if (char === "/" && text[index + 1] === "/") {
      const newline = text.indexOf("\n", index);
      index = newline === -1 ? text.length : newline;
      continue;
    }
    if (char === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 1;
      continue;
    }
    if (char === open) {
      depth += 1;
    } else if (char === close) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return undefined;
}

function skipQuoted(text: string, start: number): number {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
    } else if (text[index] === quote) {
      return index;
    }
  }
  return text.length;
}

function skipTemplate(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
    } else if (text[index] === "`") {
      return index;
    } else if (text[index] === "$" && text[index + 1] === "{") {
      const end = matchingBracket(text, index + 1);
      if (end === undefined) {
        return text.length;
      }
      index = end;
    }
  }
  return text.length;
}

function stripOuterParens(text: string): string {
  let value = text.trim();
  while (value.startsWith("(") && matchingBracket(value, 0) === value.length - 1) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function splitTopLevel(text: string, operator: string): string[] | undefined {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;
    if (char === `"` || char === `'`) {
      index = skipQuoted(text, index);
      continue;
    }
    if (char === "`") {
      index = skipTemplate(text, index);
      continue;
    }
    if (char === "/" && text[index + 1] === "/") {
      const newline = text.indexOf("\n", index);
      index = newline === -1 ? text.length : newline;
      continue;
    }
    if (char === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 1;
      continue;
    }
    if (char === "(" || char === "{" || char === "[") {
      depth += 1;
    } else if (char === ")" || char === "}" || char === "]") {
      depth -= 1;
    } else if (depth === 0 && text.startsWith(operator, index)) {
      parts.push(text.slice(start, index));
      start = index + operator.length;
      index += operator.length - 1;
    }
  }
  if (parts.length === 0) {
    return undefined;
  }
  parts.push(text.slice(start));
  return parts;
}

interface Expressions {
  readonly constants: ReadonlyMap<string, string>;
  readonly functions: ReadonlyMap<string, string>;
}

function evaluate(
  expression: string,
  expressions: Expressions,
  seen: ReadonlySet<string> = new Set(),
): string | undefined {
  const text = stripOuterParens(expression);
  if (text.length === 0) {
    return undefined;
  }
  if (text.startsWith(`"`) || text.startsWith(`'`)) {
    return decodeString(text);
  }
  if (text.startsWith("`") && text.endsWith("`")) {
    return evaluateTemplate(text, expressions, seen);
  }

  const call = /^([A-Za-z_$][\w$]*)\s*\(/.exec(text);
  if (call !== null && call[1] !== undefined) {
    const name = call[1];
    if (seen.has(name)) {
      return undefined;
    }
    const body = expressions.functions.get(name);
    if (body === undefined) {
      return undefined;
    }
    return evaluate(body, expressions, new Set([...seen, name]));
  }

  if (/^[A-Za-z_$][\w$]*$/.test(text)) {
    if (seen.has(text)) {
      return undefined;
    }
    const value = expressions.constants.get(text);
    if (value === undefined) {
      return undefined;
    }
    return evaluate(value, expressions, new Set([...seen, text]));
  }

  const concatenated = splitTopLevel(text, "+");
  if (concatenated !== undefined) {
    let out = "";
    for (const part of concatenated) {
      const value = evaluate(part, expressions, seen);
      if (value === undefined) {
        return undefined;
      }
      out += value;
    }
    return out;
  }
  return undefined;
}

function evaluateTemplate(
  text: string,
  expressions: Expressions,
  seen: ReadonlySet<string>,
): string | undefined {
  let out = "";
  for (let index = 1; index < text.length - 1; index += 1) {
    const char = text[index] as string;
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "$" && text[index + 1] === "{") {
      const end = matchingBracket(text, index + 1);
      if (end === undefined) {
        return undefined;
      }
      const substitution = text.slice(index + 2, end).trim();
      out += evaluate(substitution, expressions, seen) ?? "<dynamic>";
      index = end;
      continue;
    }
    out += char;
  }
  return out;
}

/**
 * Collect local `const NAME = <expression>` values and function return
 * expressions, which is all the indirection the suite uses for paths.
 */
function collectExpressions(tokens: readonly Token[], text: string): Expressions {
  const constants = new Map<string, string>();
  const functions = new Map<string, string>();

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) {
      continue;
    }
    if (token.kind === SyntaxKind.ConstKeyword) {
      const name = tokens[index + 1];
      if (!isIdentifier(name)) {
        continue;
      }
      let cursor = index + 2;
      let depth = 0;
      while (cursor < tokens.length) {
        const current = tokens[cursor];
        if (current === undefined) {
          break;
        }
        if (depth === 0 && current.kind === SyntaxKind.EqualsToken) {
          break;
        }
        if (OPENERS.has(current.kind)) {
          depth += 1;
        } else if (CLOSERS.has(current.kind)) {
          depth -= 1;
        } else if (depth === 0 && current.kind === SyntaxKind.SemicolonToken) {
          break;
        }
        cursor += 1;
      }
      const equals = tokens[cursor];
      if (equals === undefined || equals.kind !== SyntaxKind.EqualsToken) {
        continue;
      }
      const first = tokens[cursor + 1];
      if (first === undefined) {
        continue;
      }
      let end = cursor + 1;
      let expressionDepth = 0;
      while (end < tokens.length) {
        const current = tokens[end];
        if (current === undefined) {
          break;
        }
        if (current !== first) {
          if (OPENERS.has(current.kind)) {
            expressionDepth += 1;
          } else if (CLOSERS.has(current.kind)) {
            expressionDepth -= 1;
          } else if (expressionDepth === 0 && current.kind === SyntaxKind.SemicolonToken) {
            break;
          }
        }
        end += 1;
      }
      const last = tokens[end - 1];
      if (last !== undefined) {
        constants.set(name.text, text.slice(first.start, last.end).trim());
      }
    }

    if (token.kind === SyntaxKind.FunctionKeyword) {
      const name = tokens[index + 1];
      if (!isIdentifier(name)) {
        continue;
      }
      let cursor = index + 2;
      while (cursor < tokens.length && tokens[cursor]?.kind !== SyntaxKind.OpenBraceToken) {
        cursor += 1;
      }
      const body = tokens[cursor];
      if (body === undefined) {
        continue;
      }
      let depth = 1;
      let returnStart: number | undefined;
      for (let inner = cursor + 1; inner < tokens.length; inner += 1) {
        const current = tokens[inner];
        if (current === undefined) {
          break;
        }
        if (current.kind === SyntaxKind.OpenBraceToken) {
          depth += 1;
        } else if (current.kind === SyntaxKind.CloseBraceToken) {
          depth -= 1;
          if (depth === 0) {
            break;
          }
        } else if (depth === 1 && current.kind === SyntaxKind.ReturnKeyword) {
          returnStart = inner + 1;
          break;
        }
      }
      if (returnStart === undefined) {
        continue;
      }
      let end = returnStart;
      let expressionDepth = 0;
      while (end < tokens.length) {
        const current = tokens[end];
        if (current === undefined) {
          break;
        }
        if (OPENERS.has(current.kind)) {
          expressionDepth += 1;
        } else if (CLOSERS.has(current.kind)) {
          expressionDepth -= 1;
        } else if (expressionDepth === 0 && current.kind === SyntaxKind.SemicolonToken) {
          break;
        }
        end += 1;
      }
      const first = tokens[returnStart];
      const last = tokens[end - 1];
      if (first !== undefined && last !== undefined) {
        functions.set(name.text, text.slice(first.start, last.end).trim());
      }
    }
  }
  return { constants, functions };
}

function lineOf(text: string, position: number): number {
  let line = 1;
  for (let index = 0; index < position && index < text.length; index += 1) {
    if (text[index] === "\n") {
      line += 1;
    }
  }
  return line;
}

/**
 * Scan one source; exported so the test can prove every rule fires. The suite
 * scan passes a merged table so an imported constant such as `STATUS_PATH` is
 * still traceable; a lone source falls back to its own declarations.
 */
export function scanSource(fileName: string, text: string, shared?: Expressions): StaticScan {
  const tokens = tokenize(text);
  const expressions = shared ?? collectExpressions(tokens, text);
  const violations: StaticViolation[] = [];
  let writeCallSites = 0;

  const report = (kind: ViolationKind, position: number, detail: string): void => {
    violations.push({ kind, file: fileName, line: lineOf(text, position), detail });
  };

  const importedFsNames = new Set<string>();

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) {
      continue;
    }

    if (token.kind === SyntaxKind.ImportKeyword) {
      let moduleToken: Token | undefined;
      let cursor = index + 1;
      for (; cursor < tokens.length; cursor += 1) {
        const current = tokens[cursor];
        if (current === undefined || current.kind === SyntaxKind.SemicolonToken) {
          break;
        }
        if (isString(current)) {
          moduleToken = current;
        }
      }
      if (moduleToken !== undefined) {
        const moduleName = decodeString(moduleToken.text) ?? "";
        if (NETWORK_MODULES.test(moduleName)) {
          report("network", token.start, `import ${moduleName}`);
        }
        if (FILE_SYSTEM_MODULES.test(moduleName)) {
          for (let inner = index + 1; inner < cursor; inner += 1) {
            const name = tokens[inner];
            if (!isIdentifier(name)) {
              continue;
            }
            if (FILE_DELETION_METHODS.has(name.text)) {
              importedFsNames.add(name.text);
              report("deletion", name.start, `import { ${name.text} } from ${moduleName}`);
            } else if (DIRECT_FILE_WRITE_METHODS.has(name.text)) {
              importedFsNames.add(name.text);
              report("direct-file-write", name.start, `import { ${name.text} } from ${moduleName}`);
            }
          }
        }
      }
      continue;
    }

    if (
      token.kind === SyntaxKind.NewKeyword &&
      isIdentifier(tokens[index + 1]) &&
      NETWORK_CONSTRUCTORS.has(tokens[index + 1].text) &&
      tokens[index + 2]?.kind === SyntaxKind.OpenParenToken
    ) {
      report("network", token.start, `new ${tokens[index + 1].text}`);
      continue;
    }

    if (!isIdentifier(token)) {
      continue;
    }
    if (tokens[index + 1]?.kind !== SyntaxKind.OpenParenToken) {
      continue;
    }
    const previous = tokens[index - 1];
    const property = previous?.kind === SyntaxKind.DotToken;

    if (token.text === "fetch") {
      report("network", token.start, "fetch(...)");
      continue;
    }
    if (FILE_DELETION_METHODS.has(token.text) && (property || importedFsNames.has(token.text))) {
      report("deletion", token.start, `${token.text}(...)`);
      continue;
    }
    if (
      DIRECT_FILE_WRITE_METHODS.has(token.text) &&
      (property || importedFsNames.has(token.text))
    ) {
      report("direct-file-write", token.start, `${token.text}(...)`);
      continue;
    }
    if (token.text === "require") {
      const argument = tokens[index + 2];
      if (isString(argument)) {
        const moduleName = decodeString(argument.text) ?? "";
        if (NETWORK_MODULES.test(moduleName)) {
          report("network", token.start, `require(${moduleName})`);
        }
      }
      continue;
    }
    if (token.text !== "write" || !property) {
      continue;
    }

    writeCallSites += 1;
    const openIndex = index + 1;
    const closeIndex = matchingTokenParen(tokens, openIndex);
    const argument = tokens[openIndex + 1];
    if (
      argument === undefined ||
      closeIndex === undefined ||
      argument.kind === SyntaxKind.CloseParenToken
    ) {
      report("write", token.start, "write() has no path argument");
      continue;
    }
    let endIndex = openIndex + 1;
    let depth = 0;
    while (endIndex < closeIndex) {
      const current = tokens[endIndex];
      if (current === undefined) {
        break;
      }
      if (OPENERS.has(current.kind)) {
        depth += 1;
      } else if (CLOSERS.has(current.kind)) {
        depth -= 1;
      } else if (depth === 0 && current.kind === SyntaxKind.CommaToken) {
        break;
      }
      endIndex += 1;
    }
    const last = tokens[endIndex - 1];
    if (last === undefined) {
      report("write", token.start, "write path cannot be traced to the /data allow-list");
      continue;
    }
    const expression = text.slice(argument.start, last.end).trim();
    const resolved = evaluate(expression, expressions);
    if (resolved === undefined) {
      report("write", token.start, `write path cannot be traced: ${expression}`);
    } else if (!WRITABLE.test(resolved)) {
      report("write", token.start, `write to ${resolved}`);
    }
  }

  return { files: [fileName], writeCallSites, violations };
}

function matchingTokenParen(tokens: readonly Token[], openIndex: number): number | undefined {
  let depth = 0;
  for (let index = openIndex; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) {
      return undefined;
    }
    if (token.kind === SyntaxKind.OpenParenToken) {
      depth += 1;
    } else if (token.kind === SyntaxKind.CloseParenToken) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return undefined;
}

/**
 * Merge every file's local constants and function returns so an imported
 * `STATUS_PATH` resolves across modules. A name defined with two different
 * values is ambiguous and deliberately left unresolved (the scan then fails
 * loudly instead of guessing).
 */
function mergeExpressions(sources: readonly { readonly text: string }[]): Expressions {
  const constants = new Map<string, string>();
  const ambiguousConstants = new Set<string>();
  const functions = new Map<string, string>();
  const ambiguousFunctions = new Set<string>();
  const remember = (
    target: Map<string, string>,
    ambiguous: Set<string>,
    name: string,
    value: string,
  ): void => {
    const existing = target.get(name);
    if (existing === undefined) {
      target.set(name, value);
    } else if (existing !== value) {
      ambiguous.add(name);
    }
  };
  for (const source of sources) {
    const collected = collectExpressions(tokenize(source.text), source.text);
    for (const [name, value] of collected.constants) {
      remember(constants, ambiguousConstants, name, value);
    }
    for (const [name, value] of collected.functions) {
      remember(functions, ambiguousFunctions, name, value);
    }
  }
  for (const name of ambiguousConstants) {
    constants.delete(name);
  }
  for (const name of ambiguousFunctions) {
    functions.delete(name);
  }
  return { constants, functions };
}

function scanSuite(): StaticScan {
  const files = walkTsFiles(suiteSrcDir).filter(
    (file) => !path.relative(suiteSrcDir, file).startsWith(`testing${path.sep}`),
  );
  const sources = files.map((file) => ({ text: readFileSync(file, "utf8") }));
  const shared = mergeExpressions(sources);
  const violations: StaticViolation[] = [];
  let writeCallSites = 0;
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const source = sources[index];
    if (file === undefined || source === undefined) {
      continue;
    }
    const scan = scanSource(path.relative(suiteSrcDir, file), source.text, shared);
    writeCallSites += scan.writeCallSites;
    violations.push(...scan.violations);
  }
  return {
    files: files.map((file) => path.relative(suiteSrcDir, file)).sort(),
    writeCallSites,
    violations,
  };
}

describe("Requirement 5: suite sources never delete, escape /data, or open a network", () => {
  it("scans the production suite and finds no forbidden operation", () => {
    const scan = scanSuite();
    // Non-vacuity: the walker finds the real sources and the real write sites.
    expect(scan.files.length).toBeGreaterThan(20);
    expect(scan.writeCallSites).toBeGreaterThan(0);
    expect(scan.violations).toEqual([]);
  });

  it("fires on deletion, an out-of-allow-list write, and network access", () => {
    const synthetic = `
      async function sabotage(ns: NS): Promise<void> {
        ns.rm("/data/ledger.json");
        ns.deleteFile("/data/status.json");
        ns.write("/tmp/escape.json", "{}");
        ns.write(\`/data/\${"ok"}.json\`, "{}");
        await fetch("http://example.com");
        const socket = new WebSocket("ws://127.0.0.1:1");
        const xhr = new XMLHttpRequest();
      }
      function escape(ns: NS): void {
        ns.write("/data/allowed.json", "{}");
      }
    `;
    const scan = scanSource("synthetic.ts", synthetic);
    const kinds = scan.violations.map((violation) => violation.kind);
    expect(kinds).toContain("deletion");
    expect(kinds).toContain("write");
    expect(kinds).toContain("network");
    // The two deletions and the `/tmp` write are distinct reports.
    expect(scan.violations.filter((violation) => violation.kind === "deletion")).toHaveLength(2);
    expect(scan.violations.filter((violation) => violation.kind === "write")).toHaveLength(1);
    expect(scan.violations.some((violation) => violation.detail.includes("/tmp/escape.json"))).toBe(
      true,
    );
    // All three writes are counted; only the `/tmp` one is reported.
    expect(scan.writeCallSites).toBe(3);
  });

  it("traces constants and templates instead of trusting the literal at the call", () => {
    const consistent = `
      const RUNS_DIR = "/data/runs";
      const LEDGER = "/data/ledger.json";
      function summaryPath(runId: string): string {
        return \`\${RUNS_DIR}/\${runId}.summary.json\`;
      }
      function save(ns: NS, id: string): void {
        ns.write(LEDGER, "{}");
        ns.write(summaryPath(id), "{}");
      }
    `;
    expect(scanSource("consistent.ts", consistent).violations).toEqual([]);

    const escape = `
      const RUNS_DIR = "/tmp/runs";
      function save(ns: NS): void {
        ns.write(RUNS_DIR + "/ledger.json", "{}");
      }
    `;
    const scan = scanSource("escape.ts", escape);
    expect(scan.violations.map((violation) => violation.kind)).toEqual(["write"]);
    expect(scan.violations[0]?.detail).toContain("/tmp/runs/ledger.json");
  });

  it("does not treat comments or strings as calls", () => {
    const inert = `
      // ns.rm("/data/ledger.json");
      /* ns.write("/tmp/escape.json", "{}"); fetch("http://example.com") */
      const note = "ns.rm called nowhere; fetch is not a call here";
      function fine(ns: NS): void {
        ns.write("/data/status.json", note);
      }
    `;
    const scan = scanSource("inert.ts", inert);
    expect(scan.violations).toEqual([]);
    expect(scan.writeCallSites).toBe(1);
  });
});
