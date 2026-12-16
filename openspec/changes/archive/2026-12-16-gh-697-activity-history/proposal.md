## Why

[Hub #697](https://github.com/jimmie-potts/agent-device-hub/issues/697) needs
answers about time spent in selected areas, with enough evidence to tell
which minutes were observed, estimated or missed. A position alone cannot
show that someone sat down or identify who occupied the area.

## What Changes

Use the existing private Companions owner for activity intervals. Read
current apartment zones and anonymous Presence Pro state over the SDK.
Expose one authenticated history document and staged operator edits.
Keep observed location, posture, attribution and corrections separate.

## Capabilities

### New Capabilities

- `apartment-activity-history`: private, correctable duration and coverage for selected zones.

### Modified Capabilities

None. The existing observation and apartment zone wire contracts stay unchanged.

## Impact

The runtime and its clients share the existing observation type through
event-contracts. The Companions database adds private activity tables.
Existing installs without a selection collect no activity. No model, robot
or camera receives new access. Physical verification remains separate.
