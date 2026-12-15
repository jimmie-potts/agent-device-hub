## Context

The prepared model and current anonymous projections already share a floor coordinate system. Only the browser owns the existing rectangles.

## Goals / Non-Goals

Share operator-authored rectangles across authenticated clients and retain the local definitions for import. Exclude occupancy inference, device configuration and collection of new activity history.

## Decisions

Use a core part, the existing private SQLite transaction, request tracker, outbox and SDK sync. A bounded set has stable zone IDs and one expected revision. Read the active plan through the existing apartment reader and validate full rectangles against its room polygons. Select saved definitions by plan ID and a digest of the room footprints and floor heights. A missing record disables editing until a new sync can read the plan. Plan publication requires a stopped runtime. Keep the zones separate from the prepared file so editing does not rewrite furnishings or artwork.

Only the dashboard operator action replaces the set. Resolve names after trimming and reject duplicates. Clients pin the revision at edit start, retain failed drafts and wait for authoritative state before reporting a change. Reading or opening the layer sends no writes. Continue ordinary session and trace handling under ADR 0012 without logging the payload.

## Risks / Trade-offs

A simultaneous edit can conflict even across unrelated zones. Keep the draft and offer explicit recovery against the latest set. On uncertain transport outcomes, inspect the shared copy without automatic resubmission. A missing model disables updates. Local shapes remain untouched through import, including on refusal. A prior release ignores the additive table.
