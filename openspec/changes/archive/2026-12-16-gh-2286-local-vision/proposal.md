## Why

An anonymous presence report can describe a place. It cannot settle who
is there, whether someone is seated or whether a kitchen visit involves
cooking. [#2286](https://github.com/jimmie-potts/agent-device-hub/issues/2286)
needs short-lived evidence under the
[accepted camera limits](https://github.com/jimmie-potts/agent-device-hub/issues/634#issuecomment-7789807926).

## What Changes

- Give each explicitly selected host a separate, connection-bound input
  role. The Mac and Windows video helpers process a single fresh sample
  locally. Leave the Reachy daemon, motion and audio interfaces alone.
- Use the existing SDK to request observations for a specific track or
  ambiguous activity. Check access, visibility, time and track continuity
  on each use. Return unknown when any check fails.
- Exercise both consumers with synthetic inputs, without device access.

## Capabilities

### New Capabilities

- `transient-visual-evidence` covers the event trigger, local acquisition,
  uncertainty, retirement and handoff to identity and activity consumers.

### Modified Capabilities

- `shared-event-contract` adds closed, versioned visual work, cancellation,
  endpoint and derived result contracts.

## Impact

The event contract, runtime gateway, Companions and two host adapters share
the change. Only explicit local configuration can admit a source. Keep
frames in local memory. Enrollment, retained recognition profiles and
witnessed trials belong to their own consumers.
