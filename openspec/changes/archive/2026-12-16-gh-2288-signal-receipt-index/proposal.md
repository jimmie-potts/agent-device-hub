## Why

[Issue #2288](https://github.com/jimmie-potts/agent-device-hub/issues/2288)
compares short reference intervals with private sensor history. A scan
of every retained occurrence eventually exceeds the read deadline.
Commit timestamps can omit late observations.

## What Changes

- Index each distinct scalar receipt time and its original history sequence.
- Prepare the index with the existing stopped maintenance operation.
- Read only matching batches. Keep the original time checks and reject
  oversized or interrupted comparisons before reporting a score.

## Capabilities

### New Capabilities

### Modified Capabilities

- `bunny-runtime` - Extend stopped preparation to the private receipt index.

## Impact

Core owns the derived keys. Companions receives only eligible readings.
The operator accepts a sixth prepared index. External HTTP and MCP
history filters stay unchanged. No additional readings are collected.
