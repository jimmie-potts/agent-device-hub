## Context

One authenticated status reply contains seven bytes. The writer currently applies a control eligibility check to all replies. That hides complete observations when an effect is dark or breathing. The result crosses the Mac SDK boundary and the module persists its state, so this change needs a compatibility design.

## Goals / Non-Goals

Display raw values together with age and rotation eligibility. No new commands, scheduled reads, scale calibration, inferred power or active scene.

## Decisions

- Accept a complete byte record on explicit Refresh. Keep the existing active, steady effect requirement for motor writes and discard saved speed on an incompatible reading. Report rotation as unknown where the evidence cannot establish motion.
- Use named settings in the module's 2.1 result and state payloads. Keep 2.0 schemas for older helpers and outbox records. Old readings remain rotation-only until replaced. Install the runtime before the matching Mac helper. The owner retains the existing transaction, deadlines, duplicate handling, outbox, trace and no-replay behavior.
- Display one snapshot through the existing SDK copy. Stale or unavailable data is historical. Keep readings private and out of diagnostics. No identifiers or mesh credentials travel with settings.

## Risks / Trade-offs

The numeric ranges on the device may differ from the app controls. Label raw bytes and preserve zero values. Reject malformed records and contradictory rotation claims. A lost refresh never makes an older value fresh. The existing fallback for an uncertain control still requires another observation.
