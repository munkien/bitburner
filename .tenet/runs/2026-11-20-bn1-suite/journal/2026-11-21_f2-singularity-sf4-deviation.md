# F2 orchestrator: deliberate SF4 deviation

- **Deviation**: the orchestrator calls the v3.0.1 Singularity API (`ns.singularity.*`), which in the
  real game requires Source-File 4 (Singularity) and a BitNode reset that installs it.
- **Observed reality**: the BN1 fixture is a fresh save (hacking 1, $1000, 4 GB home, no
  augmentations). A fresh BN1 save cannot call `getFactionRep`, `workForFaction`,
  `purchaseAugmentation`, `installAugmentations`, and friends in-game; those calls throw until SF4
  is owned.
- **Run decision**: the mock `NS` is deliberately permissive. The simulation assumes SF4 is
  available so the completion chain (faction rep -> augmentations -> Red Pill -> world daemon) can
  be exercised headlessly. This is a modelling assumption, not a claim that a fresh save can invoke
  Singularity.
- **Guardrail**: the fake still throws `UnmockedNsCall` for unknown members of the `singularity`
  namespace, so a typo or an unmodelled Singularity call fails loudly rather than returning a
  default.
- **Follow-up for later milestones**: when the bridge talks to the real game, the suite must detect
  the absence of SF4 and park with an explicit warning instead of calling `ns.singularity.*`.
