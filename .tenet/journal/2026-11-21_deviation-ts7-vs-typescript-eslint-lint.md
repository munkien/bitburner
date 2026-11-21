# deviation: TS7 vs typescript-eslint lint

type: journal
source_job: 31ab6ff7-0f21-45ce-aa41-02f4f685e57a
job_name: unknown
created: 2026-11-21T10:16:44.159Z

## Findings

- **deviation**: Harness asked for ESLint with @typescript-eslint and no-floating-promises: error. The pinned toolchain cannot load under TypeScript 7.0.2: typescript-eslint@8.73.0 throws 'typescript-eslint does not support TS 7.0' at require time (TS 7 has no createSourceFile JS API). eslint.config.mjs degrades gracefully (recommended set when the JS API is available, base rules + C1 suite rule otherwise); no-floating-promises (type-checked) is not configured at F0.
- **npm_install_flag**: npm install --legacy-peer-deps used (peer conflict: typescript-eslint peer typescript <6.1.0 vs pinned typescript 7.0.2). vite@8.3.8 added to devDependencies as vitest@5.1.1 peer (peer range ^6.4.0 || ^7.0.0 || ^8.0.0).
- **ts_7_02**: tsc -b --noEmit works on TS 7.0.2 (exit 0, no emit artifacts). Root tsconfig.json is a non-composite project including tests + packages/{config-schema,suite}; composite references would trip TS6310 'may not disable emit' under --noEmit. module: Preserve + moduleResolution: Bundler so extensionless native-TS relative imports are allowed.
- **gates**: npm run typecheck: exit 0. npm test: 5 files, 19 tests, exit 0 (unit: config-schema validate-config 9 + types-sync 2 + C1 2; sim: 3; prop: 3). npm run test:props: 3 passed. npm run test:sim: 3 passed. npm run lint: exit 0. npm run format:check: exit 0. npm run test:acceptance: red by design (imports packages/suite/src/simulation/runBn1Simulation + packages/suite/src/testing/fixtures, wired by F2-F6).
