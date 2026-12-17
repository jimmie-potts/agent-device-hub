## ADDED Requirements

### Requirement: A subagent stop settles child work without creating an unread reply

The runtime core SHALL recognize an unordered Claude or Codex child stop with a consistent known parent and no turn as evidence of idle child work. It SHALL leave the child and parent identities, pending attention, earlier outcomes and reader acknowledgments intact. It SHALL NOT infer completion of a user turn or create a notice for the stop.

#### Scenario: Parent still needs attention

- **WHEN** a running subagent stops while the parent has a pending request
- **THEN** the child contributes neither working nor unconfirmed work, the parent keeps the request and the child creates no new unread card or turn completion occurrence

#### Scenario: Duplicate stop and restart

- **WHEN** a child stop repeats, or an earlier start arrives after that stop and the owner restarts
- **THEN** the child remains idle with no new notice, and the shared parent counts stay clear

#### Scenario: Resumed child

- **WHEN** a later start reports resumed work and a stop observed before that start arrives late
- **THEN** the resumed child remains active until a current stop and the earlier stop cannot remove any pending attention

#### Scenario: Independent evidence

- **WHEN** child activity arrives for a missing parent session or a conflicting parent selector
- **THEN** the core creates no parent session from the child and counts a conflicted child under neither parent
