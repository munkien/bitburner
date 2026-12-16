# Scenarios: Hacknet + Coding Contracts

## Scenarios (Success)

1. **Early game growth.** Fresh BN1, money $12m, balanced preset (reserve $10m, 4 h, 25%). Tick: spare = $2m, cap = $500k. Hacknet buys a first node ($1,000), then the cheapest eligible level upgrades until the next buy would exceed $500k spent. Money stays ≥ $10m. `tail main.ts` shows one `hacknet: buy …` line per purchase with payback, cap and reserve, and a `hacknet: decision` summary.
   > **Amendment 2026-11-28 (orchestrator, accepted after H3 retry-1 eval):** with the balanced preset's `maxBuysPerCycle: 50` the cycle exhausts its buys after ~$47k and can never reach the $500k cap, so this scenario runs with the override `hacknet: { maxBuysPerCycle: 1000 }` (all other values as above) and must stop on `cap:` with total spent ≤ $500k. The balanced-preset cap stop is proven separately by the integration test through `runOrchestrator`.
2. **Payback stops buying.** A node at level 200, RAM 64, cores 16 (all max) and a new node costing far more than 4 h of its production: no candidate is eligible; Hacknet logs `hold: no candidate with payback ≤ 4h` and makes zero buy calls.
3. **Saving for an augmentation.** The planner reports `afford Neurotrophic at 5e9`. `decision.savingFor` is set; Hacknet makes zero buys and logs `paused: saving for Neurotrophic at 5e9`. Next tick after the augmentation is bought, Hacknet resumes.
4. **Hacknet Servers (BN9).** `maxNumNodes()` = 20. Hashes reach 90% of capacity: Hacknet sells just enough hashes for money to drop below 90%. Config `hashSpend = [{upgrade:"Improve Studying", maxLevel: 3}, {upgrade:"Sell for Money"}]`: studying is bought up to level 3, then the explicitly configured cash goal takes remaining list hashes; without an explicit `Sell for Money` entry cash sales come only from the overflow guard.
5. **Contracts solved.** Three `.cct` files on `n00dles`, `foodnstuff` (not rooted) and a cloud server, of three known types. The worker solves all three in host/filename order, each `attempt` returns a reward string, `/data/contracts.json` records `solved: 3`, and the log shows each reward.
6. **Worker launch.** `main.ts` sees no `contracts/worker.ts` process and enough free home RAM; it `exec`s the worker once. With too little RAM it logs `contracts: not launched — need X GB, free Y GB` and tries next tick.

## Anti-Scenarios (Failure)

1. **Reserve breach.** Any sequence of buys in one tick that leaves money below `hacknet.reserve`, including when a projected cost is lower than the live cost. Must be impossible.
2. **Global $1t reserve blocks Hacknet.** Hacknet reading `spending.reserve` instead of `hacknet.reserve` would never buy before late game.
3. **Guessing a contract.** An unknown contract type or a solver exception leading to an `attempt` call — burns tries and can destroy the contract.
4. **Retry loop on a wrong answer.** After `attempt` returns `""`, re-submitting the same answer next cycle until the contract self-destructs.
5. **Main RAM bloat.** `main.ts` importing a module that references `ns.codingcontract.*`, adding ~22 GB of static RAM to the main script.
6. **Hash overflow.** Hashes sitting at capacity because the spend list's head is unaffordable and nothing sells — production silently wasted.
7. **Tautological fixtures.** Contract fixture answers produced by our own solvers, so a wrong solver passes its own test.
8. **Permissive fake.** A fake `hacknet` that never returns `Infinity` at max or a fake `attempt` that never throws on bad format, hiding real failure paths.
