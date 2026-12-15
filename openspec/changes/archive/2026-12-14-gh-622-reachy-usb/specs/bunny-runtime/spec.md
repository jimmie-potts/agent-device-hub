## ADDED Requirements

### Requirement: Local USB helper grant
The runtime SHALL restrict the Reachy Mac role to the designated source with no ordinary scopes. Its endpoint SHALL support only registration, observations, program execution, interruption and results. The container SHALL require the physical module configuration and enabled production control.

#### Scenario: Wrong role
- **WHEN** an ordinary client attempts to bind the helper
- **THEN** the gateway refuses it

#### Scenario: Passive profile
- **WHEN** a simulator configuration carries a physical helper credential
- **THEN** container admission refuses it
