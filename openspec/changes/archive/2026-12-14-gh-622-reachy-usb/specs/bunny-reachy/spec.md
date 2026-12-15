## ADDED Requirements

### Requirement: Explicit Mini Lite USB route
The module SHALL distinguish the physical Mini Lite from simulation. The Mac helper SHALL require a private enrollment, exclusive handoff, matching device, fresh vendor state and an explicitly selected media-disabled daemon. Its name SHALL NOT grant control.

#### Scenario: Passive admission
- **WHEN** an operator opens status, the app reconnects or the vendor is a simulator, stale, busy or mismatched
- **THEN** no motion begins and the reported evidence distinguishes the actual backend from simulation

#### Scenario: Finite execution
- **WHEN** a current guarded gesture is authorized on an admitted helper
- **THEN** only the selected catalog program can run and the module requires a correlated result before reporting success

#### Scenario: Stop or loss
- **WHEN** Stop interrupts a gesture, the helper disappears or evidence is lost after dispatch
- **THEN** future stages are fenced, only a known owned task can be cancelled, ambiguous effects stay held without retry and no receipt implies physical rest

## MODIFIED Requirements

### Requirement: Explicit simulated target and passive inspection
When simulation is selected, the integration SHALL bind one configured loopback simulated target, verify its backend identity and expose cached read-only status. It SHALL keep existing virtual companions independently usable.

#### Scenario: Backend mismatch
- **WHEN** a configured simulator answers as physical hardware or the backend is failed
- **THEN** the device is unavailable and no movement is sent

#### Scenario: Passive inspection
- **WHEN** a user opens controls or calls the status tool
- **THEN** no movement, capture, audio or enablement occurs
