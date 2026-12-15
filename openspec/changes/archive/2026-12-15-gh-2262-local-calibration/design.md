## Context

A rigid adjustment moves accurate distant points. Expanding a zone leaves the marker in the wrong place. The producer already owns calibration and publishes one position to all readers.

## Goals / Non-Goals

Correct one area on one sensor. Keep anonymous evidence and existing eligibility for a combined point. Identification and posture classification are outside this change.

## Decisions

After mask and configuration checks, project once. Multiply two linear axis weights computed from the uncorrected XZ position. Each rises from zero to one, holds across an inner interval and falls to zero. Add the weighted offsets in meters. Limit the combined slopes on the compressing sides to prevent folding the map. Reject malformed configuration through the existing error path. No clocks, state migration, commands or new bus messages are required.

Rooms starts with both sources selected. The existing toggle still switches to the time-limited combined estimate. Filters and zone membership consume the corrected producer coordinates.

## Risks / Trade-offs

Nearby paths can still overlap. Test positive and negative controls privately. Preserve raw coordinates and receipt times. Review the bounds after moving a sensor or replacing a plan. Remove the optional correction and advance the private calibration revision to revert.
