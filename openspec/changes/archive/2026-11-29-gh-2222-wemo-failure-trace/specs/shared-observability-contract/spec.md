## ADDED Requirements

### Requirement: Wemo power failure trace profile

Profile 1.13 SHALL register the Wemo failure child span and bounded phase and reason attributes. The status attribute SHALL carry only an observed non-success HTTP status and SHALL be present exactly for the HTTP-status reason. The failure attributes SHALL be restricted to the Wemo module. Earlier profiles SHALL reject the new vocabulary.

#### Scenario: Correlate a Wemo failure

- **WHEN** the Wemo SDK emitter records a classified failure
- **THEN** the exported child shares its parent power call's trace and contains only the registered failure attributes and existing diagnostic metadata
- **AND** no XML, addresses, exception strings, secrets or additional device identifiers are exported by the child
