# Hacknet + Coding Contract API — v3.0.1 (research)

Researched 2026-11-26 for the hacknet-contracts interview. Source: `/tmp/opencode/bitburner-src-3.0.1/src`
(pinned v3.0.1, same tree as the stocks run). Every claim read from source.
Confidence: `[scanned-not-verified]` — source-verified, not exercised against a live game.

## Coding contracts

### Types (`CodingContract/Enums.ts`, `CodingContractName`) — 30 types

Find Largest Prime Factor · Subarray with Maximum Sum · Total Ways to Sum · Total Ways to Sum II ·
Spiralize Matrix · Array Jumping Game · Array Jumping Game II · Merge Overlapping Intervals ·
Generate IP Addresses · Algorithmic Stock Trader I · II · III · IV · Minimum Path Sum in a Triangle ·
Unique Paths in a Grid I · II · Shortest Path in a Grid · Sanitize Parentheses in Expression ·
Find All Valid Math Expressions · HammingCodes: Integer to Encoded Binary ·
HammingCodes: Encoded Binary to Integer · Proper 2-Coloring of a Graph ·
Compression I: RLE Compression · Compression II: LZ Decompression · Compression III: LZ Compression ·
Encryption I: Caesar Cipher · Encryption II: Vigenère Cipher · Square Root ·
Total Number of Primes · Largest Rectangle in a Matrix.

Generators and reference solvers live in `CodingContract/contracts/*.ts` — they are the fixture oracle
(`getAnswer`/`solver` per type). `ns.codingcontract.getContractTypes()` (0 GB) returns the live list,
so an unknown type at runtime is detectable.

### API (`NetscriptFunctions/CodingContract.ts`)

- `attempt(answer, filename, host?)` — 10 GB. Returns the reward string on success, `""` on failure.
  **Invalid answer format throws** before a try is consumed. Failure increments tries; at
  `numTries` (per type, default 10) the contract self-destructs.
- `getContractType`, `getData`, `getDescription` — 5 GB each; `getNumTriesRemaining` — 2 GB;
  `getContract` — 15 GB (bundles type, data, tries).
- **No root needed**: `helpers.getServer` resolves any server; contracts spawn on any server with
  network links (`ContractGenerator.getRandomServer`), rooted or not. Scope = every scannable server
  (matches A5 "owned or targetable").
- Files are found with `ns.ls(host, ".cct")`.
- **Rewards are game-assigned** at generation (`getRandomReward`: faction rep, all-faction rep,
  company rep, or money — money omitted when the BN money multiplier is 0). There is **no reward
  choice** in v3.0.1; the module only logs the returned reward string.

## Hacknet (`NetscriptFunctions/Hacknet.ts`, `Hacknet/data/Constants.ts`)

API (all `RamCostConstants.Hacknet`): `numNodes`, `maxNumNodes`, `purchaseNode`, `getPurchaseNodeCost`,
`getNodeStats`, `upgradeLevel|Ram|Core|Cache`, `get{Level,Ram,Core,Cache}UpgradeCost`,
`numHashes`, `hashCapacity`, `hashCost(name, count)`, `spendHashes(name, target?, count?)`,
`getHashUpgrades`, `getHashUpgradeLevel`, `getStudyMult`, `getTrainingMult`.
Upgrade costs return `Infinity` at max; buys return `false`/`-1` on failure.

- Servers vs nodes: `hasHacknetServers() = canAccessBitNodeFeature(9) && !disableHacknetServer`.
  `maxNumNodes()` = 20 with servers, `Infinity` with nodes.
- Node limits: level 200, RAM 64, cores 16. Server limits: level 300, RAM 8192, cores 128, cache 15.
- Node money/s = `level·1.5 · 1.035^(ram−1) · (cores+5)/6 · mult · BN.HacknetNodeMoney`.
  Marginal gain of an upgrade = current production × ratio of the formula terms → computable
  from `getNodeStats().production` **without Formulas.exe**.
- Server hashes/s = `0.001·level · 1.07^log2(maxRam) · (1+(cores−1)/5) · (1 − ramUsed/maxRam) · mult · BN.HacknetNodeMoney`.
  Hacknet Servers are also script hosts; RAM used by scripts reduces hashes.
- Hash upgrades (`HashUpgradeEnum`): Sell for Money (4 hashes → $1m, flat), Sell for Corporation
  Funds, Reduce Minimum Security, Increase Maximum Money, Improve Studying, Improve Gym Training,
  Exchange for Corporation Research, Exchange for Bladeburner Rank, Exchange for Bladeburner SP,
  Generate Coding Contract, Company Favor. Targeted ones (Reduce Min Security, Increase Max Money,
  Company Favor) take `target`.

## Implications

- Payback for hash servers: value a hash at the Sell-for-Money rate ($1m / 4 hashes = $250k/hash)
  for the payback rule, regardless of what the spend list buys.
- Hash cap: hashes over `hashCapacity` are lost — sell for money before overflow.
- Contracts module needs ~10 GB+ for `attempt`; run it as a separate worker script so main's RAM
  footprint is unchanged.
