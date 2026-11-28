# Fake NS caveats for H3 H5

type: knowledge
source_job: 71bdbdf5-6ade-4a87-ab39-1e878f1bd08d
job_name: Foundations: config, loader, fake NS hacknet+contracts, NsPort, C1 pins
confidence: scanned-not-verified
created: 2026-11-27T19:43:48.840Z

## Findings

- **source**: H1 eval critics (hacknet_spend_guard_critic, contract_oracle_critic), noted as non-blocking
- **hacknet_money_mult**: Fake NS hacknet production does not apply currentNodeMults.HacknetNodeMoney. Fine for BN1; H2 zero-node estimate (spec §7.1) will not include it.
- **hash_capacity_setter**: setHashCapacity pins capacity regardless of cache level; H3 tests of cache behaviour should not rely on it.
- **contract_answer_order**: Fake codingcontract compares answers with order-sensitive JSON.stringify by default. Game accepts any order for Sanitize Parentheses, Find All Valid Math Expressions, Generate IP Addresses, and any valid coloring for Proper 2-Coloring — H5 scenarios must pass a checkAnswer for those types or correct solvers get ''.
- **contract_type_validation**: Fake checks only top-level answer type, not per-type validateAnswer; a wrong-element-type array consumes a try in the fake but throws in the game.
- **prettierignore**: .prettierignore now ignores .agents/, .claude/, .codex/ (out-of-scope but judged harmless by code_critic).
