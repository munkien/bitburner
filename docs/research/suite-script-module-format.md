# Research: Bitburner v3.0.x suite script format and module system

Confidence: `[scanned-not-verified]` — read from the v3.0.1 docs and changelog, not exercised in-game.

## Why this was researched

`architecture.md` § Known Unknowns item 2: "Suite script format and module system in v3.0.x —
determines the build pipeline." `architecture.md` § Technology Baseline says the suite language is
"TypeScript compiled/transpiled to the game's script format" and marks that `[derived]`.

## Sources

- `src/Documentation/doc/en/programming/typescript_react.md` @ v3.0.1
- `src/Documentation/doc/en/basic/scripts.md` @ v3.0.1
- `src/Documentation/doc/en/changelog.md` @ v3.0.1 (v3.0.0 and v3.0.1 sections)
- `src/Documentation/doc/en/changelog-v2.md` @ v3.0.1 (import-related entries)

## Findings

### 1. The game runs JS/TS natively — no transpile step is strictly required

- `.js`, `.jsx`, `.ts`, `.tsx` are all first-class script extensions; `run timer.tsx` works.
- React and JSX are supported in-game (`ns.printRaw` / `ns.tprintRaw` render React elements).
- **v3.0.0 removed support for running NS1 `.script` files.** Only NS2-style JS/TS exists.

So the doctrine statement "TypeScript compiled/transpiled to the game's script format" is
over-specified. The game consumes `.ts`/`.tsx` directly. A build step is still probably wanted
(typechecking, bundling third-party libs, stripping to game-safe code), but it is a **choice**,
not a platform requirement. The doctrine should say which.

### 2. Modules and imports

- Relative imports are supported (added in v2.3-ish; documented in the v2 changelog as
  "Relative imports can now be used").
- RAM is computed per script **including its imports**: `calculateRam` calls
  `script.getRamUsage(server.scripts)`, resolving against the scripts present on that server.
  Consequence: every imported module must be **pushed to the game**; a bundle is not required,
  but the full import closure must exist on the home server.
- The same compiled text is the same module instance across scripts, even on different servers
  (v2 changelog: "The js module for a script will also be reused by any script that has the exact
  same compiled text"). Top-level variables therefore behave like a process-wide singleton.
  This is a real hazard for a suite with module-level caches (A14 start/stop, A15 manual takeover:
  a stale module-level cache survives a "restart" of the script).

### 3. File paths

- All file references are **absolute from the server root** and must start with `/` when not in
  the root directory (`ns.run("/scripts/hacking/helpers.js")`).
- Filenames must end in a script or text extension. The Remote API's `pushFile` enforces the same
  rule (`hasTextExtension` / `hasScriptExtension`).

### 4. Directory upload

- v3.0.1 added "a new command to upload a directory" (changelog #2659). This is a terminal/UI
  command, not a Remote API method; the Remote API method list is unchanged (see
  `remote-api-protocol.md` § 3). A1 ("pushing one folder to home installs the whole suite") is
  therefore still a bridge-side recursive `pushFile` loop, not a single protocol call.

### 5. What the pipeline must guarantee

Given (1)–(4), the build/push step must:

1. Emit files with a game-legal extension.
2. Preserve the import graph as real paths on the server (or bundle it into one file).
3. Ensure the full import closure is pushed before any script is run (A1's ordering).
4. Avoid relying on module-level mutable state for anything that A14/A15 can reset.

## Limitations

- No v3-specific doc page explains RAM charging for imports beyond the `calculateRam` code path.
  The exact RAM formula is not established here.
- Not verified in-game: that a `.ts` file with relative imports *and* `@types` resolution behaves
  identically to `.js`. The docs assert TS support; edge cases (type-only imports, `tsconfig`
  paths) are untested.
- The darknet/`NetscriptDefinitions.d.ts` surface is large; G3's coverage check depends on the
  generated definition file, not on this research.

## Recommended approach

- Declare the suite as **native TypeScript, pushed as `.ts`/`.tsx`**, with a typecheck-only build
  (no emit) unless a concrete bundling need appears. State this in `architecture.md` instead of
  "compiled/transpiled".
- Treat "full import closure pushed before first run" as part of A1's gate.
- Ban module-level mutable state in the harness (Iron Law), because the module cache defeats
  restart semantics (A14, A15).
