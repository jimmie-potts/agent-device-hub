## Context

A capacity failure can leave a worker waiting for a session sync. On large stores that puts maintenance time and resource use inside ordinary service. The Mac already stops one writer, verifies a backup and holds a deployment lease.

## Goals / Non-Goals

Keep the existing SQLite format, private records, public refusals, watchdog and supported launchers. Limit the move to the five history read indexes. The older fact-log compatibility step, backups and explicit compatible returns keep their existing owners.

## Decisions

Run the candidate's core in a short-lived maintenance process. Use the existing owner file, validate private paths, and keep the lease through a fresh connection's verification. Use one list of definitions for creation and schema checks. Under the lease, inspect the actual schema, check remaining disk after backup and WAL, budget memory for in-memory sorting and check scratch space. Create missing definitions in one transaction. Verify before commit and after reopening. Empty initialization stays cheap. Ordinary open checks metadata before recovery. An unprepared store refuses startup with no eligible request retry.

The Mac operator runs the selected image without networking after the verified backup and before removing the previous container. Bind the result to the selected image, revision and stopped state. Keep the phase and result in the private batch record. A manual operator uses the same core on a stopped store. The worker returns a bounded result or the existing canonical refusal. A lost reply leaves preparation uncertain. Keep the hold, inspect the actual writer and state, reconcile and explicitly submit a new attempt. Never restore, downgrade or repeat a command automatically.

## Risks / Trade-offs

A space estimate depends on row shape. Preserve SQLite rollback on failure and the latest database and WAL after interruption. A killed process releases its OS lease. A new invocation inspects actual definitions even if the prior commit succeeded without a receipt. Keep diagnostic evidence private and publish only synthetic measurements. Exercise capacity, contention, failure before and after commit, wrong definitions, unprepared requests and repeat use with disposable stores.
