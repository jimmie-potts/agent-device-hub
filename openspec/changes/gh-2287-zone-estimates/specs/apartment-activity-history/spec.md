## ADDED Requirements

### Requirement: Reproducible filtered zone visits

For each explicitly selected area, Companions SHALL offer a separate
deterministic estimate derived from independent receipts and qualified
location evidence on the running service. Preserve the existing report
view, references, mapping and calibration revisions, timing, algorithm,
parameters, transition reasons and corrections. A query or replay SHALL
NOT initiate live actions.

#### Scenario: Short pass or persistent presence
- **WHEN** a walk past the desk is followed by sustained compatible observations inside its selected boundary
- **THEN** only supported settled time contributes to the filtered duration and overlapping devices contribute once

#### Scenario: A gap or a changed transform
- **WHEN** a hold, missing or mixed-age axes, a conflicting report, connection break, clock discontinuity or new calibration interrupts support
- **THEN** the service excludes unsupported time and new evidence cannot move a prior visit into a different zone

#### Scenario: Sitting and attribution
- **WHEN** a silent or stationary track has no qualified posture evidence
- **THEN** the estimate establishes neither sitting nor a person's identity
- **AND** an optional current visual hint contributes only for its supported lifetime and the separate attribution policy still applies

#### Scenario: Reviewed evidence
- **WHEN** an authorized operator corrects or removes a record and reads the local day or session again
- **THEN** the answer uses the current revision and distinguishes measurements, estimated duration and explicit labels

#### Scenario: Filter comparison
- **WHEN** the same labeled synthetic trace is replayed with different filter choices
- **THEN** each result is reproducible, exposes its parameters and leaves the live system untouched
