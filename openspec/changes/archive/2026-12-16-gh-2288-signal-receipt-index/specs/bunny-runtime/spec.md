## MODIFIED Requirements

### Requirement: Explicit preparation of history read indexes

The core SHALL prepare the five general history read indexes and the private Presence Pro receipt index on existing populated history only during explicit stopped maintenance. It SHALL hold exclusive ownership through verification, preserve committed facts, sequences and open spans, and apply missing definitions atomically.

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

#### Scenario: A batch spans two evidence windows

- **WHEN** the operator compares two selected intervals after a delayed batch has committed
- **THEN** the read uses the indexed receipt times, validates the original fact once and includes only readings within the selected windows
- **AND** preparing or adding receipt keys never changes the original facts or adds a public history filter
