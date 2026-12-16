## Context

The core currently mixes the initial attempt, prepared SQLite statements, a pending session restart and access to stored records. Recovery also needs to commit while ordinary writers are excluded.

## Goals / Non-Goals

Unify admission and retry ownership. Preserve on-demand opening, scheduled recovery of a failed startup write, lookup permissions and the existing transaction and outbox semantics. Commit health reporting and moving migrations into deployment remain separate.

## Decisions

- Keep lifecycle state in memory beside the core's serialized queue. Record the unfinished step and refusal reason. The open store retains its lease until shutdown. A completed attempt can leave the core temporarily unavailable.
- Give parts a read-only view of availability and a guarded transaction. Restrict maintenance transactions to startup recovery. Resolve the initial attempt independently of later retries. History, inbox and session tools never acquire storage or wait behind migration.
- Complete restart marking, retained outbox handling, stale capture and lighting recovery and pending target registration before exposing state. Arm pending timers once. Keep best-effort publication separate from durable commits.
- On a stop, reject new work immediately and drain the current owner. No data migration, additional personal data, polling, external format or diagnostic vocabulary is needed.

## Risks / Trade-offs

The sessions tool can return unavailable longer because a read no longer commits pending startup work. Use the existing doubling backoff and test recovery with a manual clock. Check incomplete startup and legitimate empty state independently. An exclusive owner, authorization and the watchdog remain mandatory.
