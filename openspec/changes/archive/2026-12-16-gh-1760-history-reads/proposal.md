## Why

A small history response can require an unbounded scan and stop the shared runtime. [#1760](https://github.com/jimmie-potts/agent-device-hub/issues/1760) covers both HTTP and MCP.

## What Changes

- **BREAKING** Return the latest 200 matches when the client omits the limit. Allow older pages through an exclusive sequence bound.
- Index time and each form of session identity. Bound work per event loop turn and keep the watchdog running through migration.
- Preserve the read grant, validation, secret checks, open spans and fact log.

## Capabilities

### New Capabilities

### Modified Capabilities

- `shared-inbox-history` specifies how readers page the retained history.

## Impact

The core owns storage and the two read paths. The runtime needs a first-open migration and private space assessment. Timeline already requests 200. No installation or device changes.
