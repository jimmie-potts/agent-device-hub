## ADDED Requirements

### Requirement: Explicit preparation of history read indexes

The core SHALL prepare the five history read indexes on existing populated history only during explicit stopped maintenance. It SHALL hold exclusive ownership through verification, preserve committed facts, sequences and open spans, and apply missing definitions atomically.

#### Scenario: A prior store needs preparation

- **WHEN** ordinary startup encounters missing or incompatible definitions on retained history
- **THEN** the core refuses access and no request or recovery retry builds indexes or dispatches retained commands

#### Scenario: A prepared store reopens

- **WHEN** a fresh store initializes or an already prepared store restarts
- **THEN** the core creates indexes on empty history or checks existing definitions without rebuilding them
- **AND** ordinary capacity failures still follow storage recovery

#### Scenario: Maintenance loses its result

- **WHEN** preparation is interrupted before or after commit
- **THEN** a new explicit attempt checks the latest store and WAL under exclusive ownership and completes only missing work
- **AND** a conflicting writer, insufficient resources or a failed verification prevents a successful result
