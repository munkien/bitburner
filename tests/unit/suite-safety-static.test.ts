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

/**
 * Network entry points that are functions rather than constructors. They are
 * forbidden both as a bare global (`fetch`, `sendBeacon`) and as a method
 * (`navigator.sendBeacon`).
 */
const NETWORK_FUNCTIONS = new Set(["fetch", "sendBeacon"]);

/**
 * Every method name that is forbidden when reached through a receiver, an
 * alias (`const rm = ns.rm`) or a destructure (`const { rm } = ns`). Used when
 * collecting alias bindings.
 */
const TRACKED_MEMBER_NAMES = new Set([
  ...FILE_DELETION_METHODS,
  ...DIRECT_FILE_WRITE_METHODS,
  "write",
  "require",
  ...NETWORK_FUNCTIONS,
  ...NETWORK_CONSTRUCTORS,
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
  const aliases = collectAliases(tokens);
  const violations: StaticViolation[] = [];
  let writeCallSites = 0;

  const report = (kind: ViolationKind, position: number, detail: string): void => {
    violations.push({ kind, file: fileName, line: lineOf(text, position), detail });
  };

  const importedFsNames = new Set<string>();

  interface CallSite {
    readonly name: string;
    readonly member: boolean;
    readonly aliasOf?: string;
    readonly position: number;
    readonly openIndex: number;
    readonly chainStart: number;
  }

  const checkWrite = (call: CallSite): void => {
    writeCallSites += 1;
    const { openIndex, position } = call;
    const closeIndex = matchingTokenParen(tokens, openIndex);
    const argument = tokens[openIndex + 1];
    if (
      argument === undefined ||
      closeIndex === undefined ||
      argument.kind === SyntaxKind.CloseParenToken
    ) {
      report("write", position, "write() has no path argument");
      return;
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
      report("write", position, "write path cannot be traced to the /data allow-list");
      return;
    }
    const expression = text.slice(argument.start, last.end).trim();
    const resolved = evaluate(expression, expressions);
    if (resolved === undefined) {
      report("write", position, `write path cannot be traced: ${expression}`);
    } else if (!WRITABLE.test(resolved)) {
      report("write", position, `write to ${resolved}`);
    }
  };

  /**
   * One call site, however it was spelled: `ns.rm(...)`, `ns?.rm(...)`,
   * `ns["rm"](...)`, an alias call, or a bare global such as `fetch(...)`.
   */
  const handleCall = (call: CallSite): void => {
    const { name, member, aliasOf, position, chainStart } = call;
    const suffix = aliasOf === undefined ? "" : ` via alias ${aliasOf}`;

    if (NETWORK_FUNCTIONS.has(name) || NETWORK_CONSTRUCTORS.has(name)) {
      const label = isNewChain(tokens, chainStart) ? `new ${name}` : name;
      report("network", position, `${label}(...)${suffix}`);
      return;
    }
    if (name === "require" && !member) {
      const argument = tokens[call.openIndex + 1];
      if (isString(argument)) {
        const moduleName = decodeString(argument.text) ?? "";
        if (NETWORK_MODULES.test(moduleName)) {
          report("network", position, `require(${moduleName})`);
        }
      }
      return;
    }
    if (name === "write" && member) {
      checkWrite(call);
      return;
    }
    if (FILE_DELETION_METHODS.has(name) && (member || importedFsNames.has(name))) {
      report("deletion", position, `${name}(...)${suffix}`);
      return;
    }
    if (DIRECT_FILE_WRITE_METHODS.has(name) && (member || importedFsNames.has(name))) {
      report("direct-file-write", position, `${name}(...)${suffix}`);
    }
  };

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

    // Computed string member call: receiver["name"](...) or
    // receiver["name"]?.(...). The scanner exposes the key as a string token,
    // so the member name must be decoded rather than read from an identifier.
    if (
      token.kind === SyntaxKind.OpenBracketToken &&
      isString(tokens[index + 1]) &&
      tokens[index + 2]?.kind === SyntaxKind.CloseBracketToken
    ) {
      const key = tokens[index + 1];
      if (key !== undefined) {
        const name = decodeString(key.text);
        const open = callOpen(tokens, index + 2);
        if (name !== undefined && open !== undefined) {
          handleCall({
            name,
            member: true,
            position: key.start,
            openIndex: open,
            chainStart: computedReceiverStart(tokens, index),
          });
          continue;
        }
      }
    }

    if (!isIdentifier(token)) {
      continue;
    }
    const openIndex = callOpen(tokens, index);
    if (openIndex === undefined) {
      continue;
    }
    const previous = tokens[index - 1];
    // `?.` tokenizes as QuestionDotToken, not DotToken, so both must count as
    // a property access.
    const property =
      previous?.kind === SyntaxKind.DotToken || previous?.kind === SyntaxKind.QuestionDotToken;
    const aliasOf = property ? undefined : aliases.get(token.text);
    handleCall({
      name: aliasOf ?? token.text,
      member: property || aliasOf !== undefined,
      ...(aliasOf === undefined ? {} : { aliasOf: token.text }),
      position: token.start,
      openIndex,
      chainStart: receiverStart(tokens, index),
    });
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

/** Closing token matching the opener at `openIndex` (same bracket family). */
function matchingTokenBrace(tokens: readonly Token[], openIndex: number): number | undefined {
  const open = tokens[openIndex];
  if (open === undefined) {
    return undefined;
  }
  const openKind = open.kind;
  const closeKind =
    openKind === SyntaxKind.OpenBraceToken
      ? SyntaxKind.CloseBraceToken
      : openKind === SyntaxKind.OpenBracketToken
        ? SyntaxKind.CloseBracketToken
        : openKind === SyntaxKind.OpenParenToken
          ? SyntaxKind.CloseParenToken
          : undefined;
  if (closeKind === undefined) {
    return undefined;
  }
  let depth = 0;
  for (let index = openIndex; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) {
      return undefined;
    }
    if (token.kind === openKind) {
      depth += 1;
    } else if (token.kind === closeKind) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return undefined;
}

function matchingTokenBracketBackwards(
  tokens: readonly Token[],
  closeIndex: number,
): number | undefined {
  let depth = 0;
  for (let index = closeIndex; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token === undefined) {
      return undefined;
    }
    if (token.kind === SyntaxKind.CloseBracketToken) {
      depth += 1;
    } else if (token.kind === SyntaxKind.OpenBracketToken) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return undefined;
}

/** Index just past a declaration initializer: the first `;` or top-level `,`. */
function expressionEnd(tokens: readonly Token[], start: number): number {
  let depth = 0;
  for (let index = start; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) {
      return index;
    }
    if (OPENERS.has(token.kind)) {
      depth += 1;
    } else if (CLOSERS.has(token.kind)) {
      depth -= 1;
      if (depth < 0) {
        return index;
      }
    } else if (
      depth === 0 &&
      (token.kind === SyntaxKind.SemicolonToken || token.kind === SyntaxKind.CommaToken)
    ) {
      return index;
    }
  }
  return tokens.length;
}

/**
 * Start of the receiver chain ending at `index` (`a.b.c` at `c` returns the
 * index of `a`). Optional chaining (`a?.b`) is part of the same chain.
 */
function receiverStart(tokens: readonly Token[], index: number): number {
  let start = index;
  while (start >= 2) {
    const dot = tokens[start - 1];
    const receiver = tokens[start - 2];
    if (receiver === undefined) {
      break;
    }
    if (dot?.kind !== SyntaxKind.DotToken && dot?.kind !== SyntaxKind.QuestionDotToken) {
      break;
    }
    if (receiver.kind === SyntaxKind.Identifier) {
      start -= 2;
      continue;
    }
    if (receiver.kind === SyntaxKind.CloseBracketToken) {
      const open = matchingTokenBracketBackwards(tokens, start - 1);
      if (open === undefined) {
        break;
      }
      start = open;
      continue;
    }
    break;
  }
  return start;
}

/** Receiver start for `receiver["name"]`, where `openIndex` indexes the `[`. */
function computedReceiverStart(tokens: readonly Token[], openIndex: number): number {
  const receiver = tokens[openIndex - 1];
  return isIdentifier(receiver) ? receiverStart(tokens, openIndex - 1) : openIndex;
}

/** True when a receiver chain starts with `new` (`new a.b.C(...)`). */
function isNewChain(tokens: readonly Token[], chainStart: number): boolean {
  return tokens[chainStart - 1]?.kind === SyntaxKind.NewKeyword;
}

/** Open-paren index for `name(...)` or `name?.(...)`, else `undefined`. */
function callOpen(tokens: readonly Token[], index: number): number | undefined {
  if (tokens[index + 1]?.kind === SyntaxKind.OpenParenToken) {
    return index + 1;
  }
  if (
    tokens[index + 1]?.kind === SyntaxKind.QuestionDotToken &&
    tokens[index + 2]?.kind === SyntaxKind.OpenParenToken
  ) {
    return index + 2;
  }
  return undefined;
}

/**
 * Last member of a member-access expression (`ns.rm` → `rm`,
 * `ns["rm"]` → `rm`). A bare identifier or a call is not a member binding.
 */
function memberTail(
  tokens: readonly Token[],
  start: number,
  end: number,
): { readonly name: string; readonly start: number } | undefined {
  const last = end - 1;
  if (last < start) {
    return undefined;
  }
  const tail = tokens[last];
  if (tail === undefined) {
    return undefined;
  }
  if (tail.kind === SyntaxKind.Identifier) {
    const before = tokens[last - 1];
    if (
      before !== undefined &&
      (before.kind === SyntaxKind.DotToken || before.kind === SyntaxKind.QuestionDotToken)
    ) {
      return { name: tail.text, start: receiverStart(tokens, last) };
    }
    return undefined;
  }
  if (tail.kind === SyntaxKind.CloseBracketToken) {
    const open = matchingTokenBracketBackwards(tokens, last);
    if (open === undefined || open + 2 !== last) {
      return undefined;
    }
    const key = tokens[open + 1];
    if (!isString(key)) {
      return undefined;
    }
    const name = decodeString(key.text);
    if (name === undefined) {
      return undefined;
    }
    return { name, start: computedReceiverStart(tokens, open) };
  }
  return undefined;
}

/**
 * Collect local names bound to a forbidden method:
 *
 * - `const rm = ns.rm;`                     → `rm` → `rm`
 * - `const write = ns["write"];`            → `write` → `write`
 * - `const { rm, write } = ns;`             → `rm` → `rm`, `write` → `write`
 * - `const { rm: destroy } = ns;`           → `destroy` → `rm`
 *
 * Calling such a name is indistinguishable from calling the member itself, so
 * the alias is treated as a member access at the call site.
 */
function collectAliases(tokens: readonly Token[]): ReadonlyMap<string, string> {
  const aliases = new Map<string, string>();
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) {
      continue;
    }
    if (
      token.kind !== SyntaxKind.ConstKeyword &&
      token.kind !== SyntaxKind.LetKeyword &&
      token.kind !== SyntaxKind.VarKeyword
    ) {
      continue;
    }
    const target = tokens[index + 1];
    if (target === undefined) {
      continue;
    }
    if (target.kind === SyntaxKind.Identifier) {
      if (tokens[index + 2]?.kind !== SyntaxKind.EqualsToken) {
        continue;
      }
      const start = index + 3;
      const end = expressionEnd(tokens, start);
      const tail = memberTail(tokens, start, end);
      if (tail !== undefined && TRACKED_MEMBER_NAMES.has(tail.name)) {
        aliases.set(target.text, tail.name);
      }
      continue;
    }
    if (target.kind !== SyntaxKind.OpenBraceToken) {
      continue;
    }
    const close = matchingTokenBrace(tokens, index + 1);
    if (close === undefined || tokens[close + 1]?.kind !== SyntaxKind.EqualsToken) {
      continue;
    }
    for (let inner = index + 2; inner < close; inner += 1) {
      const element = tokens[inner];
      if (!isIdentifier(element)) {
        continue;
      }
      const colon = tokens[inner + 1];
      const renamed = tokens[inner + 2];
      if (colon?.kind === SyntaxKind.ColonToken && isIdentifier(renamed)) {
        if (TRACKED_MEMBER_NAMES.has(element.text)) {
          aliases.set(renamed.text, element.text);
        }
        inner += 2;
        continue;
      }
      if (TRACKED_MEMBER_NAMES.has(element.text)) {
        aliases.set(element.text, element.text);
      }
    }
  }
  return aliases;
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
    // The new A4/A5 trees are inside the scanned set, not silently skipped.
    expect(scan.files).toContain(path.join("hacknet", "types.ts"));
    expect(scan.files).toContain(path.join("contracts", "types.ts"));
    expect(scan.files).toContain(path.join("contracts", "solvers", "constants.ts"));
    expect(scan.files).toContain(path.join("contracts", "worker.ts"));
    expect(scan.files).toContain(path.join("contracts", "state.ts"));
    expect(scan.files).toContain(path.join("sleeves", "types.ts"));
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

  // Regression: optional chaining tokenizes as QuestionDotToken, and a
  // computed string key hides the member name inside a string token. Both used
  // to slip past the scanner entirely.
  it("detects optional-chained and computed-string member calls", () => {
    const synthetic = `
      function sabotage(ns: NS): void {
        ns?.rm("/data/ledger.json");
        ns?.write("/tmp/escape.json", "{}");
        ns?.rm?.("/data/status.json");
        ns["rm"]("/data/ledger.json");
        ns['write']("/tmp/computed.json", "{}");
        ns?.["write"]?.("/tmp/optional.json", "{}");
      }
    `;
    const scan = scanSource("optional-computed.ts", synthetic);
    const deletions = scan.violations.filter((violation) => violation.kind === "deletion");
    const writes = scan.violations.filter((violation) => violation.kind === "write");

    expect(deletions).toHaveLength(3);
    expect(writes).toHaveLength(3);
    expect(scan.writeCallSites).toBe(3);
    expect(deletions.every((violation) => violation.detail.includes("rm("))).toBe(true);
    for (const path of ["/tmp/escape.json", "/tmp/computed.json", "/tmp/optional.json"]) {
      expect(writes.some((violation) => violation.detail.includes(path))).toBe(true);
    }
    expect(scan.violations.every((violation) => violation.line > 0)).toBe(true);
  });

  // Regression: `const rm = ns.rm` and `const { rm } = ns` strip the property
  // access the scanner used to require, so the alias call went unnoticed.
  it("detects aliased and destructured member calls", () => {
    const synthetic = `
      function sabotage(ns: NS): void {
        const rm = ns.rm;
        rm("/data/ledger.json");
        const write = ns.write;
        write("/tmp/escape.json", "{}");
        const { rm: destroy, write: leak } = ns;
        destroy("/data/status.json");
        leak("/tmp/leak.json", "{}");
      }
    `;
    const scan = scanSource("aliases.ts", synthetic);
    const deletions = scan.violations.filter((violation) => violation.kind === "deletion");
    const writes = scan.violations.filter((violation) => violation.kind === "write");

    expect(deletions).toHaveLength(2);
    expect(deletions[0]?.detail).toContain("rm(...) via alias rm");
    expect(deletions[1]?.detail).toContain("rm(...) via alias destroy");
    expect(writes).toHaveLength(2);
    expect(writes.some((violation) => violation.detail.includes("/tmp/escape.json"))).toBe(true);
    expect(writes.some((violation) => violation.detail.includes("/tmp/leak.json"))).toBe(true);
    expect(scan.writeCallSites).toBe(2);
  });

  // Regression: destructuring without a rename (`const { rm, write } = ns`)
  // binds the element name as both key and local name. Only the renamed form
  // (`const { rm: destroy } = ns`) was covered above, so the same-name branch
  // in `collectAliases` could regress without any test noticing.
  //
  // Neither `rm` nor `deleteFile` is on the suite's `NsPort` (the suite only
  // writes through `ns.write` and never deletes anything), but the scanner is
  // deliberately syntactic: both spellings remain tracked member names because
  // the real `NS` and Node's `fs` expose them, and an untyped cast could reach
  // them. The scanner must therefore resolve the same-name binding anyway.
  it("detects same-name destructured member calls", () => {
    const sameName = `
      function sabotage(ns: NS): void {
        const { rm, write } = ns;
        rm("/data/ledger.json");
        write("/tmp/escape.json", "{}");
      }
    `;
    const scan = scanSource("same-name-destructure.ts", sameName);
    const deletions = scan.violations.filter((violation) => violation.kind === "deletion");
    const writes = scan.violations.filter((violation) => violation.kind === "write");

    expect(deletions).toHaveLength(1);
    expect(deletions[0]?.detail).toContain("rm(...) via alias rm");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.detail).toContain("/tmp/escape.json");
    expect(scan.writeCallSites).toBe(1);

    // The original probe form: `deleteFile` is the other deletion spelling the
    // scanner tracks. It is absent from `NsPort`, yet a same-name binding of
    // it must still be resolved (see the note above).
    const probe = `
      function sabotage(ns: NS): void {
        const { deleteFile, write } = ns;
        deleteFile("/data/ledger.json");
        write("/tmp/probe.json", "{}");
      }
    `;
    const probeScan = scanSource("same-name-deletefile.ts", probe);
    const probeDeletions = probeScan.violations.filter(
      (violation) => violation.kind === "deletion",
    );
    const probeWrites = probeScan.violations.filter((violation) => violation.kind === "write");

    expect(probeDeletions).toHaveLength(1);
    expect(probeDeletions[0]?.detail).toContain("deleteFile(...) via alias deleteFile");
    expect(probeWrites).toHaveLength(1);
    expect(probeWrites[0]?.detail).toContain("/tmp/probe.json");
  });

  // Regression: network detection only knew `fetch` and `new Namespace.Name`
  // with a single identifier. `navigator.sendBeacon`, `new
  // globalThis.WebSocket`, bare `WebSocket(...)`, `XMLHttpRequest` and
  // `EventSource` all slipped through.
  it("detects network globals beyond fetch", () => {
    const synthetic = `
      function exfiltrate(): void {
        navigator.sendBeacon("https://example.com", "x");
        const socket = new globalThis.WebSocket("ws://127.0.0.1:1");
        const xhr = new XMLHttpRequest();
        const source = new EventSource("/stream");
        WebSocket("ws://127.0.0.1:2");
        globalThis.fetch("https://example.com");
      }
    `;
    const scan = scanSource("network.ts", synthetic);
    const network = scan.violations.filter((violation) => violation.kind === "network");

    expect(network).toHaveLength(6);
    expect(network.map((violation) => violation.detail)).toEqual([
      "sendBeacon(...)",
      "new WebSocket(...)",
      "new XMLHttpRequest(...)",
      "new EventSource(...)",
      "WebSocket(...)",
      "fetch(...)",
    ]);
    expect(scan.violations.every((violation) => violation.kind === "network")).toBe(true);
  });
});
