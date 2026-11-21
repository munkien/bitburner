# npm install used --legacy-peer-deps

type: journal
source_job: 059f82bb-b8a4-4ab3-9238-932eaf606a3e
job_name: unknown
created: 2026-11-21T10:19:35.888Z

## Findings

- **deviation**: typescript-eslint@8.73.0 peer range 'typescript >=4.8.4 <6.1.0' conflicts with pinned typescript@7.0.2 (npm error: Conflicting peer dependency typescript@6.0.3); plain npm install fails without it
- **typescript**: 7.0.2
- **resolution**: npm install --legacy-peer-deps; npm run lint passes on typescript 7.0.2
