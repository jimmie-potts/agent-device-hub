## ADDED Requirements

### Requirement: Guided activity labeling

The dashboard SHALL offer the declared Activity page through Companions on
desktop and phone. An operator SHALL be able to time or enter a reference,
review it without prediction bias, adjust, save, correct, export or delete
it using the existing authenticated module controls.

#### Scenario: An observed visit
- **WHEN** the operator selects a place and activity, starts a timer and stops it
- **THEN** the page shows the duration, editable details, uncertainty and reported coverage for review, and only an explicit save commits the reference

#### Scenario: A retrospective entry or cancellation
- **WHEN** the operator enters explicit earlier bounds or cancels a draft
- **THEN** a valid earlier window can be reviewed and saved, and cancellation creates no record

#### Scenario: Losing the connection
- **WHEN** a timer is interrupted by a disconnect, restart or loss of control
- **THEN** the page cannot silently extend or save it, and a later visit to the page resends nothing

#### Scenario: Uncertain command result
- **WHEN** an operator loses a reply or receives stale operation evidence
- **THEN** the page protects the draft, requires reconciliation with current state and prevents duplicate submission

#### Scenario: Read-only access
- **WHEN** a reader opens Activity without control authority
- **THEN** private reads use the existing read grant and no mutation can be issued
