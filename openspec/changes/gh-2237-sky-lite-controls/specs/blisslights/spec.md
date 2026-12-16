## ADDED Requirements

### Requirement: Set the observed motor level

The operator SHALL be able to set an integer motor level from 1 to 255 on a fresh, moving, steady effect. The owner SHALL report the verified setting without asserting a physical speed.

#### Scenario: Change one motor field
- **WHEN** two stable reads match the observation and the operator requests a different level
- **THEN** the writer changes only the motor once and verifies all seven settings twice
- **AND** a subsequent Pause and Resume restores that level

#### Scenario: Refuse a stale or unsafe edit
- **WHEN** the effect is paused, unsupported, stale, manually changed or the level is invalid or unchanged
- **THEN** the writer does not change the effect

### Requirement: Simulate explicit power independently

Only the simulator SHALL expose power controls. Its power observation SHALL be independent of light output. The runtime and Mac writer SHALL refuse hardware power requests without contacting the projector.

#### Scenario: Standby and wake
- **WHEN** the operator turns the simulator off
- **THEN** it retains all settings, reports standby and disables effect changes
- **AND** only an explicit On returns it to the retained effect

#### Scenario: Uncertain change
- **WHEN** the reply to a motor or simulated power write is lost or its verification disagrees
- **THEN** block further changes across restart until Refresh and never replay the request
