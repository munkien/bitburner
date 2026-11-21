# F3 eval round 2 — code+test FAIL on rooting accounting and config-proof tests; suite PASS

type: journal
source_job: 1cd81c90-8db4-4ced-8f08-a8997d30235e
job_name: Hacking economy
created: 2026-11-21T15:03:24.704Z

## Findings

- **gates**: typecheck 0, npm test 222/222, props 6/6, sim 5/5, lint 0, format 0 at 3777036
- **code**: planRooting still counts unowned acquisitions as openers; decide money phase never emits rootServer for purchasable ports; rootWithPlan double counts an owned opener whose port is already open
- **test**: ratioTolerance/stealLimit not proven config-driven (oracle leakage to defaults); no largest-compliant-batch test; completed-HWGW test passes with no-op hack; launcher over-tolerance park and TOR-fee budget shortfall untested
- **action**: retry 2 with 3 correctness fixes + 6 tests
