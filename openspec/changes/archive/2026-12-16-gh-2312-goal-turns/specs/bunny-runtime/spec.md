## ADDED Requirements

### Requirement: Admit a continuation only on its completed predecessor

The core SHALL verify an observed Codex continuation against its current root and generation before commitment. A start SHALL require the selected completed predecessor and idle work without pending attention. A terminal fallback SHALL match the active continuation. The core SHALL preserve unrelated attention and the normal notice and restart rules.

#### Scenario: Active automatic work

- **WHEN** a valid continuation follows the selected completed turn
- **THEN** the new work is active and the shared readers use the new turn

#### Scenario: Newer evidence wins

- **WHEN** another prompt, a pending wait or a replacement generation makes the start stale, or a terminal observation names different work
- **THEN** the core leaves current work, attention and notices unchanged
