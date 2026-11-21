# Correction: typescript-eslint loads under TS 7.0.2

type: journal
source_job: 2094501c-c897-46dc-ac49-f7ccfb41da55
job_name: unknown
created: 2026-11-21T10:25:44.476Z

## Findings

- **correction_of**: 2026-11-21_deviation-ts7-vs-typescript-eslint-lint.md
- **claim_in_note**: typescript-eslint@8.73.0 throws 'typescript-eslint does not support TS 7.0' at require time (TS 7 has no createSourceFile JS API)
- **reproduced**: false
- **evidence**: npm run lint exits 0 on typescript@7.0.2 (verified 3/3 from clean state); typescript-eslint@8.73.0 and @typescript-eslint/* load in node; vite@8.3.8 present in node_modules as vitest@5.1.1 peer (npm view vitest@5.1.1 peerDependencies: vite ^6.4.0||^7.0.0||^8.0.0; installed: vite 8.3.8). devDependencies unchanged: no vite entry in root package.json (peer resolution only, per spec table).
- **note**: npm install used --legacy-peer-deps (real conflict: typescript-eslint peer typescript >=4.8.4 <6.1.0 vs pinned typescript 7.0.2); lint passes on TS 7.0.2.
