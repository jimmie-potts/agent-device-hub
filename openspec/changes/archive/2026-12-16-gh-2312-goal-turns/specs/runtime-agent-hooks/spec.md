## ADDED Requirements

### Requirement: Observe automatic Codex goal turns

The qualified Desktop observer SHALL report a distinct automatic root turn on the same connection after a completed active-goal turn when the synced session and selected lifecycle feed agree. It SHALL keep prompted turns and normal terminal hooks with their existing producer. It SHALL discard ambiguous candidates and SHALL NOT use tool traffic, elapsed time or a permission request as a start.

#### Scenario: A goal continues without a prompt

- **WHEN** the server starts a new in-progress root turn after a completed active-goal turn without a client start and the owner copy binds the predecessor
- **THEN** the observer queues one continuation start through the lifecycle SDK and preserves native traffic

#### Scenario: A competing start or gap

- **WHEN** the client requests a turn, the session copy loses sync or the native sequence is incomplete
- **THEN** the observer discards the candidate without creating a wait, clearing one or reporting a duplicate start

#### Scenario: A terminal hook is absent

- **WHEN** the observed continuation fails or is interrupted without a matching terminal hook
- **THEN** its matching server completion can report the end or interruption without a permission decision or success claim
