## ADDED Requirements

### Requirement: Scoped Claude question retirement

The core SHALL clear only the Claude question dialog on a known turn when a later matching tool completion resolves a single pending card. It SHALL retire these markers on that turn's end, interruption or retirement. It SHALL preserve unrelated attention, including generic questions. The public session and occurrence contracts SHALL stay unchanged.

#### Scenario: A question alongside a permission
- **WHEN** one Claude card and one approval wait on the same turn and the question completes
- **THEN** the question clears with cause `resolved`, the approval stays and no completion notice appears

#### Scenario: Uncertain completion
- **WHEN** two cards overlap, a generic question shares the marker, another tool finishes or a delayed completion arrives from another turn or session
- **THEN** the uncertain card stays visible. Ending the known turn removes its card but keeps a generic question.

#### Scenario: Identical cards and retries
- **WHEN** two distinct messages report an identical card on the same turn and at the same instant
- **THEN** one answer leaves attention visible even after a restart. Repeating the same message ID and source adds no card.

#### Scenario: Continued work after a blocked Stop
- **WHEN** Claude asks a question on the same prompt after a Stop, including after a restart
- **THEN** the question appears. A repeated Stop leaves it visible. A matching answer or a turn-ending denial clears it without another finish notice.

#### Scenario: Delayed card after interruption
- **WHEN** a delayed Claude question card arrives for a prompt whose interruption the owner retained
- **THEN** the card cannot reopen the closed prompt, even after restart. A generic question and requests on another prompt are unaffected.
