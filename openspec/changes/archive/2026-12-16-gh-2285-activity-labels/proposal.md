## Why

A dot inside a couch zone cannot tell whether someone sat down or walked past.
[Hub #2285](https://github.com/jimmie-potts/agent-device-hub/issues/2285) needs
private, independently timed examples to compare with reported activity and
later estimates, including when the sensors saw nothing.

## What Changes

- Add Activity to the Companions overview. Let an operator time, cancel,
  review and save an observation on a phone or desktop, or enter earlier bounds.
- Record the place, activity, posture, person association, uncertainty and
  intended use separately. Include kitchen observations without inferring cooking.
- Use the existing activity owner and its authenticated controls to inspect,
  correct, remove and privately export the records. Show sensor coverage separately.
- Reconcile interrupted work and uncertain command results before another write.
  Keep evaluation examples independent of tuning data and suggestions.

## Capabilities

### New Capabilities

### Modified Capabilities

- `apartment-activity-history` gains private manual references and revision checks.
- `runtime-dashboard` gains the catalog link and the guided label journey.

## Impact

Companions owns the records, the module page and the staged operator input.
The runtime dashboard hosts the page. The existing core owns zone geometry.
The SDK supplies the synchronized copies, command tracking and failure evidence.
This change introduces no new model destination, recording or installed operation.
