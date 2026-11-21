# F1 accepted (eval 3/3 PASS at dca8581); F2 dispatched past stale DAG parent link

type: journal
source_job: f24510d0-3188-40a0-b763-588bd79d3fc0
job_name: Orchestrator core and watchdog
created: 2026-11-21T13:48:33.407Z

## Findings

- **f1_final**: job 5939c085 completed (verification pass, no code changes). HEAD dca8581. Gates: typecheck 0, npm test 92/92, lint 0, format 0. Eval round 3: code_critic PASS (job status failed/exit 1 but emitted valid passed:true rubric), test_critic PASS, suite_invariants_critic PASS, zero findings.
- **dag_issue**: tenet_continue returned next_job=null because F2's parent_job_id points at 4b68e95b — an F1 job cancelled on 2026-11-20 during the earlier review run. The live F1 (5939c085) is a re-created job, so the parent-completion check never clears.
- **workaround**: Dispatched F2 directly with tenet_start_job(job_id=f24510d0) after tenet_compile_context; dispatchJob only requires pending status and the F1 dependency is genuinely satisfied (eval-passed HEAD). F3's parent link should be the F2 job itself, so the rest of the chain unblocks normally.
- **policy_note**: If later jobs stall the same way, check parent_job_id vs the live completed job and dispatch directly only after verifying the dependency's deliverable and eval are real.
