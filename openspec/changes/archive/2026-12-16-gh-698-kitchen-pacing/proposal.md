## Why

[Issue #698](https://github.com/jimmie-potts/agent-device-hub/issues/698)
asks how long someone spent in the kitchen, how long they cooked and
whether a repeated path supports a pacing estimate. None of those questions
can be answered by counting room detections.

## What Changes

- Distinguish kitchen visits, hands-on work and explicitly confirmed waits.
- Measure repeated turns only on one uninterrupted path in mapped areas.
- Include the existing couch, desk and floor sitting totals in the daily view.
- Expose bounded private answers, supporting intervals and uncertainty.
  An opportunity for a conversation has no authority to start one.

## Capabilities

### New Capabilities

### Modified Capabilities

- `apartment-activity-history` - Derive separate kitchen and pacing answers from the existing activity owner.

## Impact

Companions uses its existing history and local day boundaries. Keep the
current activity document compatible. Private answers use the same
authenticated content route. No new device, external destination, model
or installation is needed.
