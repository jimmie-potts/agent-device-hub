## ADDED Requirements

### Requirement: Verified history preparation before forward activation

During a forward replacement the Mac operator SHALL run the selected release's offline history preparation after the stopped backup. It SHALL require verified completion and release of the core lease before activation. The operation SHALL check capacity for the indexes, WAL, temporary files and sorting, and retain private timing and identity evidence.

#### Scenario: Stopped preparation succeeds

- **WHEN** the selected candidate verifies the stopped store and releases ownership
- **THEN** the operator records completion before replacing the container and continues the existing identity, health and client checks

#### Scenario: Preparation fails or the outcome is uncertain

- **WHEN** preparation fails, the reply is missing or mismatched, or activation is interrupted
- **THEN** the operator preserves the latest state, records the last known phase and blocks further operations until explicit reconciliation checks the actual target
- **AND** no failed or unverified preparation authorizes activation
