## Context

A message can reach history after a selected interval ends. Multiple
readings in it can also have different timestamps. Scanning the entire
source hit the read deadline as the installation accumulated history.

## Goals / Non-Goals

Keep short queries bounded by matching receipts. Preserve the original
fact log, public filters and permissions. Leave storage location and
retention unchanged.

## Decisions

Core owns a private SQLite table keyed by receipt millisecond and fact
sequence. Use a single transaction for each fact and its distinct keys.
The append-only history table has an insert trigger so a retained writer
also maintains the keys on return to an earlier release. A stopped
preparation builds the same keys from prior rows. It holds the existing
lease, verifies the backup and checks the definitions after reopen.

A query seeks each authorized window, caps distinct sequences before
loading message bodies and validates each selected message. Companions
sees only the matching readings. Key selection never enables an external
filter. Cross-window deduplication prevents a delayed batch from being
counted twice.

## Risks / Trade-offs

An additional write per distinct timestamp costs space. Each batch
contains at most 32 readings. Reserve additional disk for the receipt
keys and WAL. Run the backfill without an unbounded sort. Avoid a
second copy of any reading, identity or label. Keep the four-second
read budget, revision checks and abort handling.

## Migration Plan

Add the table, backfill and trigger as one stopped preparation step.
Empty stores initialize normally. A populated unprepared store refuses
startup. Conflicting objects or a partial pair require investigation.
A failed transaction rolls back all changes. After a lost receipt,
recheck ownership and backup before repeating stopped preparation.
A committed pair needs no rebuild. Old facts and earlier indexes remain
readable. Never activate a release based on a source test.
