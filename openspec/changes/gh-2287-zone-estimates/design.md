## Context

The live map coalesces scalar changes. The independent signal stream
preserves receipt order and connection boundaries. Neither source alone
supplies fresh, located activity. The default history already records
reported zone occupancy, manual labels and corrections.

## Goals / Non-Goals

Compare filtering choices with explicit synthetic labels. Supply a second,
inspectable answer for a day, session or range. Keep existing answers
available. No claim of home accuracy, automatic enrollment, camera request,
speech, inferred identity or permission to act follows from an estimate.

## Decisions

- Join bounded, ordered, current-connection scalar receipts to the
  Presence Pro owner's qualified projection by channel, value, receipt and
  revisions. Keep raw history with its owner. Use explicit stock mappings
  and selected floor rectangles. Never recover a masked point from raw axes.
- Derive one contribution per selected zone. Keep compatible sources as
  evidence for the same time. Use a configured preferred view when it
  supports the location. Preserve contradictory readings as uncertainty.
  Never treat aggregate occupancy and its constituents as independent votes.
- Test an unfiltered comparison, elapsed settling, robust motion and
  boundary checks and median smoothing against the same traces. Save
  supported spans only between fresh observations, with no projected tail.
  A release, owner gap, loss, reset or calibration change ends continuity.
  Keep thresholds and transition reasons with the contributing references.
- Extend the same private store and staged edit path. Select the new answer
  explicitly with `mode=filtered`. Keep corrections reviewable. Scope the
  optional posture input to the current track, source, zone and short
  lifetime. Recheck the existing single-occupant policy independently.
- Keep comparison code free of I/O. Synthetic replay can never submit
  commands, request an observation or write a live interval.

## Risks / Trade-offs

- Sparse or cached reports can leave long gaps. Prefer undercounting to
  filling them with silent time. Report the excluded time separately.
- A moving target near a boundary can mimic a visit. Keep short passes
  out of the settled answer and publish reproducible synthetic differences.
- The history and labeling changes are still under review. Recheck the
  accepted interfaces and combined consumers before publishing this change.

## Migration Plan

Use additive evidence fields on new rows only. Retain the old read shape
without a mode selector and never recompute a past point under a new map.
