## ADDED Requirements

### Requirement: Core storage readiness and recovery

The core SHALL admit public access to retained state only after the store opens and required startup recovery succeeds. Initial open and retry SHALL share one serialized recovery path under the same owner. A failure to commit an ordinary write SHALL NOT by itself make previously committed readable state unavailable.

#### Scenario: Incomplete startup

- **WHEN** the store cannot open, or startup recovery fails after statements or records load
- **THEN** retained history, inbox and session tools refuse with `unavailable`, even if storage now has room
- **AND** reads, inbox-only sync, inbox handling and notice acknowledgment neither initiate recovery nor dispatch commands

#### Scenario: Retrying incomplete recovery

- **WHEN** concurrent eligible requests or a scheduled startup retry arrive after backoff
- **THEN** only one recovery runs at a time, completed steps are retained, and a second capacity failure keeps the core unavailable
- **AND** after success the core serves the retained records, retires stale capture state, restores configured display targets and resumes pending deadlines without resending a command

#### Scenario: Stopping while storage opens

- **WHEN** the core stops during open or recovery
- **THEN** a late completion cannot admit work, resume timers or start another recovery step, and the owner releases the lease after work in flight finishes
