## Context

The map owns selected rectangles. The Presence Pro module publishes
anonymous reports and core retains their private history. Companions owns
the authenticated document, upload and SQLite boundaries for personal records.
An interval can combine evidence from both sensors without inventing a person.

## Goals / Non-Goals

Support the first three location categories, range and session answers,
inspection, correction, removal and private export. Defer classifiers,
guided labeling, camera use, model access and device actions.

## Decisions

Share the public observation shape through event-contracts, retaining the
producer's contract entry point. Follow each authoritative SDK copy. On
loss of sync, stop the affected measurement and resynchronize with backoff.
Use explicitly selected zone IDs. Do not infer purpose from a room name.
Keep stock zone reports and projected points distinct. A held or expired
point, an ambiguous edge or a changed placement cannot extend a session.

Represent intervals as half-open ranges of UTC milliseconds. Elapsed time
uses intersections, splitting at evidence changes and local midnight in
the configured history time zone. The first version unions compatible
evidence, marks conflicting intervals unknown and keeps personal support
separate from location and posture. A lone anonymous point cannot rule out
other people or pets. Support for the single-occupant option must come
from affirmative evidence.

Use additive tables on the Companions connection. Store evidence references
and versioned intervals separately from operator changes. Query current
records directly so an edit cannot leave cached totals behind. Keep the
private document out of assistant prompts and knowledge imports. Route edits
through the existing staged operator command, with revision, request identity
and expiry checks. Only references and outcomes cross the command bus.

## Risks / Trade-offs

A gap can undercount a visit. Rejecting unsupported time avoids turning
downtime into activity. Never restore a live session from old rows.
Retain committed history privately. A failed transaction must roll back,
and unavailable or invalid data must surface as an error. Use registry codes
and bounded diagnostics, excluding readings and labels. No change to the
original core observations or to recovery of the existing knowledge library.
