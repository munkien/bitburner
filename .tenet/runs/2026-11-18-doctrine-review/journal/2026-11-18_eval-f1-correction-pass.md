# eval F1 correction pass

type: journal
source_job: 3e78a311-6740-44af-9d34-68e95cb2daf6
job_name: Findings report
created: 2026-11-18T19:28:39.709Z

## Findings

- **defect_found**: Matrix disposition key defined contradictory = implicated in F4/F8, but C2/C5 (F4) and K3 (F8) were marked resolvable. Fixed: 45 resolvable / 6 contradictory.
- **verifier_hardening**: C9 added, then reworked to derive the implicated set from the defining findings' own section/evidence/consequence lines rather than notes. 14 mutation probes, two new C9 probes.
- **result**: PASS across code, test, evidence-citation, requirement-traceability. Commits 546b455 then d8f5c4d.
