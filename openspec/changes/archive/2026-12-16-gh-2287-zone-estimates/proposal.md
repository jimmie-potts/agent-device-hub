## Why

A walk past a desk, a delayed departure and two sensors reporting the same
person can all distort a daily total. People need to see which seconds have
location support and which claims still need a label.

## What Changes

- Compare raw zone visits with deterministic filtering on the same synthetic timelines.
- Add a separate estimate to the private history query with its evidence,
  transitions, algorithm version, thresholds and daily totals.
- Apply reviewed corrections and qualified visual cues separately from
  single-occupant attribution. Preserve uncertainty when evidence ends.

## Capabilities

### New Capabilities

### Modified Capabilities

- `apartment-activity-history` - Provide reproducible filtered visits alongside the baseline.

## Impact

Companions consumes the existing Presence Pro observations and private history.
No new device commands, public data, model inference or dashboard dependency.
