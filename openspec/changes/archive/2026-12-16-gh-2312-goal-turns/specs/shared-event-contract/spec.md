## ADDED Requirements

### Requirement: Bind an observed Codex goal continuation

The lifecycle family SHALL admit version 2.6 only for local Codex root work on a known turn with an unknown parent and unknown ordering. Each observation SHALL carry the predecessor turn and session generation with a start, end or interruption. The gateway and core SHALL bind it to the corresponding local hook producer.

#### Scenario: A valid continuation

- **WHEN** the matching lifecycle producer reports a new turn with a distinct predecessor and the root generation
- **THEN** the existing lifecycle route accepts the closed metadata envelope

#### Scenario: An invalid claim

- **WHEN** a sender supplies private content, another provider, a missing binding or the wrong credential
- **THEN** validation or admission refuses the message before any session change
