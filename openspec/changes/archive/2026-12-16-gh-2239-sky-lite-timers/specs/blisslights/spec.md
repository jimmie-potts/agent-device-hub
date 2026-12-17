## MODIFIED Requirements

### Requirement: Simulate explicit power independently

Only the simulator SHALL expose power controls. Its power observation SHALL be independent of light output. The runtime and Mac writer SHALL refuse hardware power requests without contacting the projector.

#### Scenario: Standby and wake
- **WHEN** the operator turns the simulator off
- **THEN** it retains all settings, reports standby and disables effect changes
- **AND** only an explicit On or a scheduled delayed On returns it to the retained effect

#### Scenario: Uncertain change
- **WHEN** the reply to a motor or simulated power write is lost or its verification disagrees
- **THEN** block further changes across restart until Refresh and never replay the request

## ADDED Requirements

### Requirement: Simulated maximum on time

The simulator SHALL support a recurring Auto-off limit, initially disabled, with a separate whole-minute duration of 1 through 10,080. Every run SHALL count from power-on. Timer operations SHALL preserve all seven effect fields.

#### Scenario: Edit a running limit
- **WHEN** a user saves a shorter enabled limit whose duration has elapsed or enables a limit with unknown elapsed time
- **THEN** the simulator turns off immediately and keeps the limit for the next run
- **AND** disabling a limit or saving a disabled duration does not change power

#### Scenario: Preserve elapsed time
- **WHEN** the user changes the effect, refreshes or restarts the simulator
- **THEN** the original run start and deadline survive and no extra duration is granted

### Requirement: Simulated delayed On

The simulator SHALL accept one delayed On from standby for 1 through 10,080 whole minutes. The user SHALL be able to replace or cancel it. Manual On SHALL clear it.

#### Scenario: Miss both deadlines
- **WHEN** a simulator restarts after both the wake time and the enabled limit have elapsed
- **THEN** Refresh shows standby, the original effect, the saved limit and no remaining wake
- **AND** no request is replayed

### Requirement: Guard timer changes and evidence

The dashboard SHALL distinguish observed power from timer settings and show when a fresh reading is needed. Only a fresh simulated observation SHALL allow an edit. Hardware SHALL expose no timer operation.

#### Scenario: Refusal or lost verification
- **WHEN** an edit is malformed, stale, bound to a different observation or addressed to hardware
- **THEN** the earlier schedule remains intact and no hardware request is sent
- **WHEN** the writer may have acted but cannot verify the result
- **THEN** further edits are blocked until Refresh without repeating the change
