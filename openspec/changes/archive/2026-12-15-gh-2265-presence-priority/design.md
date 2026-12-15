## Context

Rooms already receives calibrated slot coordinates with independent axis receipts. Occupancy reports are separate. Dashboard clients share a revisioned set of rectangles.

## Goals / Non-Goals

Give the default view a consistent position and tracking decision. Keep inspection available. Do not infer identity, alter calibration or add a collector.

## Decisions

Evaluate both receipts against the browser clock on delivery and at the next deadline. Five seconds tolerates short reporting gaps while bounding silence. Keep the existing tighter averaging window. Prefer a single zone winner only with one point per device. Never prefer a device by its array order. Show separate points on ambiguous matches. Avoid smoothing, which would invent motion.

Carry optional stable source IDs in closed 2.1 zone families. Omission retains an existing preference and null clears it. Use the existing core transaction and copy. A browser-only preference would disagree across clients.

## Risks / Trade-offs

Clock skew may hide a position. Independent sources may see different subjects. Expose both reports, timestamps and reasons. The priority choice is an estimate for display only.

## Migration Plan

Register both versions, publish 2.0 for unextended sets and deploy core and dashboard together. No data rewrite. Clear preferences before selecting any older reader without 2.1 support.

## Open Questions

None for this change.
