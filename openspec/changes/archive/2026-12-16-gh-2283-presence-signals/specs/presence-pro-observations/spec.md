## ADDED Requirements

### Requirement: Independent private signal history

The module SHALL capture each configured stock sensor reading before live state
coalescing and publish bounded, ordered occurrences through the existing SDK.
Readers SHALL be able to distinguish unavailable bindings, missing and invalid
reports, equal repeats, device sessions and known gaps without treating a
receipt as a new measurement.

#### Scenario: A burst during slow publication
- **WHEN** one sensor sends on, off, on, on and separate axis changes while publication waits
- **THEN** authenticated history preserves the ordered readings and their individual receipt times while sync still supplies current map state

#### Scenario: Two different devices
- **WHEN** only one device has an independent motion binding and it reports false, missing and then an invalid value
- **THEN** history distinguishes each case and the other sensor's absent capability, with no credentials or unrelated fields

#### Scenario: Loss and recovery
- **WHEN** a queue overflows, delivery fails, the connection changes or the runtime restarts
- **THEN** later evidence exposes loss or discontinuity, retired callbacks contribute nothing and the next subscription can report cached values

#### Scenario: Unauthenticated history
- **WHEN** an unauthenticated client requests signal history
- **THEN** the existing history route refuses the request without returning readings
