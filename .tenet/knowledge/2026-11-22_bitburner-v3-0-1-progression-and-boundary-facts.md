# bitburner v3.0.1 progression and boundary facts

type: knowledge
source_job: 19cd5c40-cf23-4683-9be3-2d700040070c
job_name: BN1 completion chain
confidence: implemented-and-tested
created: 2026-11-22T09:02:58.012Z

## Findings

- **sf4_lock**: A fresh BN1 save has no Source-File 4, so ns.singularity is locked: scripts cannot join factions, buy/install augmentations, or destroy w0r1d_d43m0n. destroyW0r1dD43m0n calls checkSingularityAccess; only a terminal manual hack/installBackdoor sets backdoorInstalled in a fresh BN1. Headless completion therefore needs an SF4 save.
- **destruction_semantics**: Scripted ns.hack does not destroy w0r1d_d43m0n. Model the boundary explicitly: singularity.destroyW0r1dD43m0n sets backdoorInstalled + the bitnode-finished state (Needs Red Pill + hacking >= WD level + admin).
- **prestige_home_ram**: v3.0.1 ServerHelpers.prestigeHomeComputer clears programs/serversOnNetwork/ramUsed/messages but never maxRam. Upgraded home RAM survives augmentation installs and BitNode resets.
- **prestige_membership**: Faction.prestigeAugmentation clears isMember/alreadyInvited and rep; workForFaction and purchaseAugmentation require membership, so production must joinFaction again after each install.
- **faction_rep_rate**: v3.0.1 awards hacking/975 per 200ms work cycle = hacking/195 per second (MaxSkillLevel 975, MilliPerCycle 200).
- **grow_prep_order**: In HWGW/grow-prep, the grow must finish BEFORE the weaken that cleans its security: growDelay = max(0, weakenTime - growTime - safetyMargin). Using +safety inverts the order and leaves security raised.
