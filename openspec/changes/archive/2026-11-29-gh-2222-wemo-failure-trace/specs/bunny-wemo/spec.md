## ADDED Requirements

### Requirement: Private diagnostic classification for Wemo power failures

For a failed attempt within the traced Wemo power call, the owner SHALL record one correlated private failure classification. It SHALL distinguish the observed setup, metadata, final guard, power request, power response or owner phase. It SHALL use a registered reason and include an HTTP status only when observed on the non-success response. The classification SHALL preserve the existing public receipt, effect, hold, retry and readback behavior.

#### Scenario: Reply lost with and without application

- **WHEN** a simulated plug closes the power connection without a reply before or after applying the request
- **THEN** the private power trace contains one bounded failure classification
- **AND** each public receipt remains uncertain and held without reissuing the writer on repeat or restart

#### Scenario: Failed acknowledgement and success

- **WHEN** the traced call fails at a known stage or receives an invalid power acknowledgement
- **THEN** the private trace records the observed stage and reason without raw transport data
- **AND** a success emits no failure classification and retains its normal readback behavior
