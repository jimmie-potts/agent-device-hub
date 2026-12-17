## ADDED Requirements

### Requirement: Observe explicit Codex goal resumption

The enrolled Desktop observer SHALL match an explicit activation to a loaded root, a successful native request and a new in-progress root turn on the same connection. It SHALL preserve ordinary hooks, reads, questions and permission authority.

#### Scenario: Resume a held goal

- **WHEN** the owner activates a paused or blocked goal without a new prompt and the native root starts before the matching reply
- **THEN** the observer reports the bound start once after confirming the request
- **AND** a matching failed or interrupted terminal without a terminal hook can finish only that turn

#### Scenario: Activation without work

- **WHEN** activation alone succeeds, another prompt starts, the thread is a child or the connection loses evidence
- **THEN** the observer assigns no new work from that activation

#### Scenario: A prompt or prior turn could explain the notification

- **WHEN** a prompt still awaits its response, its response identified the turn, or the root load already contains that turn
- **THEN** the observer emits neither a resume nor its terminal fallback for that turn
