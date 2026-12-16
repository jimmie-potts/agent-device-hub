## Why

[Issue #2274](https://github.com/jimmie-potts/agent-device-hub/issues/2274) covers the gap between opening the core database and finishing startup. A second storage failure can expose incomplete records or leave recovery unfinished.

## What Changes

- Use one storage lifecycle to admit reads, transactions and action tracking.
- Resume incomplete recovery under the existing lease and backoff. A stop prevents later admission.
- **BREAKING** The sessions tool returns `unavailable` while a restart marking is pending. It no longer attempts a commit during a read. Recovery still runs on the existing schedule.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `bunny-runtime` defines when the core can serve retained state and resume pending deadlines.

## Impact

Core parts, tracker, HTTP and MCP callers share the existing contracts and failure codes. No stored format, external package, device protocol or installation changes.
