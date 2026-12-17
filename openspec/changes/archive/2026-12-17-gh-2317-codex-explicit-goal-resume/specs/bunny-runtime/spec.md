## ADDED Requirements

### Requirement: Admit fresh goal work without replacing another selection

The core SHALL admit confirmed fresh resume evidence for an absent or unselected idle root without weakening the generation checks for an existing completion. It SHALL preserve pending attention.

#### Scenario: Session start races a resumed turn

- **WHEN** a fresh goal turn starts after retirement and the session hook runs before, after or never
- **THEN** the shared readers agree on active work until the matching terminal event

#### Scenario: Stale or conflicting resume

- **WHEN** a delayed start crosses retirement, restart, terminal evidence, another selection or a conflicting pending wait
- **THEN** it cannot restore work, dismiss the wait or displace the selection

#### Scenario: A routed request arrives before activation succeeds

- **WHEN** the owner receives an identified request for an unretired Codex root turn before its matching start
- **THEN** the request stays visible while the work is unconfirmed and when the matching turn starts

#### Scenario: A missing root ends before a queued start arrives

- **WHEN** an end or matching fallback overtakes an undelivered resume
- **THEN** it prevents that delayed start without displacing ordinary retirement evidence
- **AND** if short-lived markers reach capacity the owner refuses fresh starts and still accepts legitimate requests
