## 1. Core storage admission

- [x] 1.1 Reproduce incomplete startup through a disposable store and show a session read can currently commit the pending start.
- [x] 1.2 Centralize transitions and retry admission. Verify backoff, a second failure, contention, concurrent recovery and a stop during open.
- [x] 1.3 Exercise the handle, tracker, SDK sync, HTTP and MCP consumers. Verify retained state, deadlines and target recovery without replay.

## 2. Validation

- [x] 2.1 Document caller behavior and verify the affected runtime suites and full-disk fixtures.
- [x] 2.2 Validate the change and the synchronized runtime specification with the pinned workflow checks.
