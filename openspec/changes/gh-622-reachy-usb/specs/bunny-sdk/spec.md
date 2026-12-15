## ADDED Requirements

### Requirement: Independent endpoint interrupt
An endpoint MAY request one additional granted command family on its current connection. Both families SHALL have independent queues and share retirement and authority. The SDK SHALL refuse an unconfirmed pair.

#### Scenario: Interrupt during execution
- **WHEN** one command is running and an authorized interrupt arrives
- **THEN** the interrupt can run before the first reply

#### Scenario: Partial registration
- **WHEN** registration fails for either family or the stream closes
- **THEN** both handlers retire without automatic registration on reconnect
