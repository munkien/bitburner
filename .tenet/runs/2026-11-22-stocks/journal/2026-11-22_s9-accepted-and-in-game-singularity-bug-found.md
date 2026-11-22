# s9 accepted and in-game singularity bug found

type: journal
source_job: eccab4c0-93bc-4959-9b62-053ecfc50847
job_name: Simulation and A9 fixtures
created: 2026-11-22T13:52:46.137Z

## Findings

- **s9**: {"commit":"eab4012","eval":"4/4 PASS","mutations":"capFraction=1 fails seed 20261122; haltedAt=null fails seed 20261125"}
- **in_game_bug**: {"symptom":"SF4 save shows 'singularity locked' / 'singularity unavailable' warnings; suite parks in money phase.","root_cause":"v3.0.1 exposes getOwnedAugmentations ONLY under ns.singularity (src/NetscriptFunctions/Singularity.ts:79); the suite calls ns.getOwnedAugmentations top-level, which is undefined in the real game. observe.ts wraps the whole singularity block in a catch-all, turning the TypeError into singularityAvailable=false.","impact":"every SF4 save is misdetected as locked; no factions/augmentations/Red Pill, and the Red Pill/world-daemon path never runs.","secondary":"catch-all also hides unrelated errors (suite-invariants flagged this earlier).","fix_job":"S8c: call ns.singularity.getOwnedAugmentations, remove the top-level port method, narrow the catch to the SF4 access error, surface other errors."}
