## Context

The browser, runtime owner and Mac helper share closed message schemas. The existing reading already includes the breathing field. An active fade can briefly hide both layers.

## Goals / Non-Goals

Change one supported setting at a time. Preserve manual overrides and the existing claims about rotation. Power, wake, timers and arbitrary effect bytes are outside this change.

## Decisions

Use explicit targets in new 2.2 control and work schemas. A toggle could invert an effect that changed out of band. Preserve 2.0 rotation, 2.1 lighting and the existing result and state schemas. Use the same trace and request ID through the tracked owner and sole writer.

Require the helper's own matching observation, two equal current reads, active RGB and stars, a nonzero motor, brightness from 1 to 3 and breathing off or on. Compare all seven settings twice after the write. Keep unrelated lighting and rotation commands unavailable during breathing. The owner independently compares the result against the requested effect.

## Risks / Trade-offs

Extra verification may exhaust the existing deadline. Preserve uncertainty and require Refresh after any inconclusive write. The existing private interruption fence covers restart without replay. No data migration or additional diagnostic logging is needed. A helper without the new schema cannot accept this work. A matched installation and a separate watched test remain necessary.
