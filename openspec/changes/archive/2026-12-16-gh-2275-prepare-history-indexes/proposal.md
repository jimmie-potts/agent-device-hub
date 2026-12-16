## Why

[Issue #2275](https://github.com/jimmie-potts/agent-device-hub/issues/2275) moves five history indexes into the stopped upgrade window. A full disk currently leaves a session request able to restart a long sort.

## What Changes

- Give the selected core an explicit, exclusive preparation operation. Verify the committed definitions before activation.
- Replace startup indexing and its deferred retry with a schema check. Keep empty initialization and ordinary capacity recovery.
- Record preparation after the stopped backup in the Mac operator. Document how other launchers prepare the same store.

## Capabilities

### New Capabilities

### Modified Capabilities

- `bunny-runtime` requires explicit preparation for existing history.
- `bunny-container-operator` checks the selected release and preparation evidence before a forward replacement.

## Impact

The core owns SQLite and the maintenance process borrows no live connection. The Mac batch owns backup, sequencing and its private record. Direct and retained launchers need a stopped maintenance step. Public contracts and the watchdog stay unchanged.
