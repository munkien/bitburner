# priority steer automatic main.ts restart via supervisor bootstrap

type: journal
source_job: 81a4239e-2446-4bec-bcd4-3008d0f49a7f
job_name: Automatic supervisor bootstrap for bridge restarts
created: 2026-11-22T06:40:27.467Z

## Findings

- **steer_id**: 9f93b8a5-3ae9-4662-bf4f-77603c64d33d
- **user_request**: Automatic main.ts restart inside the game whenever the bridge requests it (prioritize).
- **clarification**: User chose: main.ts auto-spawns supervisor.ts (zero-touch), keep the supervisor as the restart mechanism.
- **existing_state**: supervisor.ts + restart.request/restart.ack handshake + tests already committed; bridge branch (unmerged) writes the request on push; main.ts did not know about the supervisor.
- **decision**: Registered R1 (dev) with the auto-spawn + end-to-end test + docs scope. Dispatch after F5's span completes, before F6.
- **why_not_parallel**: F5 (19cd5c40) is running in the same working tree; the 2026-11-21 concurrency incident showed two workers in one tree corrupt each other (fileSystem.ts/constants race). R1 waits for F5 to finish rather than racing it.
