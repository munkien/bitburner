# Zero-cost purchases are always allowed

type: knowledge
source_job: 18a1806a-ffaf-4b43-a042-51da4b5eb3dd
job_name: Final integration: all gates + full acceptance
confidence: decision-only
created: 2026-11-28T13:06:10.503Z

## Findings

- **rule**: User decision 2026-11-28: a purchase that costs $0 is always allowed, regardless of any reserve (global spending.reserve, hacknet.reserve, sleeves.reserve, etc.).
- **why**: evaluateSpend refused cost-0 requests whenever balance < reserve, so The Red Pill (moneyCost 0 in v3.0.1) was never bought under the balanced preset's $1t reserve until money reached ~$1t.
- **how_to_apply**: Every spend guard (evaluateSpend and any module-specific guard, e.g. future sleeves spend checks) must allow cost === 0; negative/non-finite costs remain refused.
- **implemented_by**: ad-hoc job fix-zero-cost-spend-always-allowed on branch tenet/2026-11-28-sleeves
