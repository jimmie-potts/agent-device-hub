# Apartment activity history

## Purpose

Answer private duration questions about explicitly selected couch, desk and
floor areas, without attributing anonymous detections to a person.

## Requirements

### Requirement: Bounded evidence of location

Companions SHALL derive intervals only for selected areas from current,
qualified sensor reports. It SHALL retain their source references, times,
map and calibration revisions and basis. Unknown coverage SHALL remain
visible, including across gaps in storage or live observation.

#### Scenario: A person stands near a desk
- **WHEN** a current projected point lies inside the selected desk area
- **THEN** the supported interval counts as desk-area presence and contributes no sitting or personally attributed time

#### Scenario: Two sensors cover the same visit
- **WHEN** compatible sources cover the same time or a source repeats or reorders an observation
- **THEN** the answer counts the overlap once and a stale message cannot rewrite the interval

#### Scenario: A boundary or gap
- **WHEN** a point lies on an ambiguous edge, a hold starts, evidence conflicts or expires, a mapping changes, a connection is lost or the process restarts
- **THEN** unsupported time remains unknown and no session crosses that gap or triggers a cue

#### Scenario: A person is outside the selected furniture
- **WHEN** a point falls outside the couch and desk
- **THEN** it contributes no floor time unless it lies inside an explicitly selected floor zone

### Requirement: Inspectable private duration answers

A reader with the existing grant SHALL be able to obtain sessions, local
days and requested ranges, including evidence, versions, corrections and
separate totals for confirmed, estimated and unknown time. Personal estimates
SHALL state their basis. The optional single-occupant assumption SHALL require
positive support for one human and never confer action authority.

#### Scenario: A clock transition
- **WHEN** an interval spans a local midnight or a daylight saving transition
- **THEN** each requested day receives only its intersecting elapsed time, without assuming every day lasts 24 hours

#### Scenario: Ambiguous occupant
- **WHEN** identity is unknown, several people may be present, a pet could explain the signal or a track is lost
- **THEN** the reader gets no unsupported owner duration, regardless of the configured assumption

#### Scenario: Correct, export and remove
- **WHEN** the operator corrects and then removes a record
- **THEN** the private answers and export reflect each committed revision, preserve correction provenance until removal and never restore deleted activity on restart

#### Scenario: Rejection and failure
- **WHEN** a caller lacks access, a request conflicts, or the store cannot provide a valid answer
- **THEN** the request fails explicitly without private content, partial edits or an invented zero total

### Requirement: Private manual activity references

Companions SHALL accept operator observations for explicit zones, retaining
their bounds, uncertainty, purpose, author, activity, posture and association
separately from sensor evidence. It SHALL distinguish independent evaluation
examples from tuning data, suggestions and conversation labels.

#### Scenario: A person stands at the desk during a coverage gap
- **WHEN** the operator saves a standing reference with only partial sensor coverage
- **THEN** inspection shows the standing window, zone, available revisions and missing reported time without assigning sitting or creating a sensor reading

#### Scenario: Cooking and waiting in the same area
- **WHEN** the operator records cooking, waiting, cleaning and an ordinary visit in a selected kitchen area
- **THEN** each reference preserves its activity independently of the kitchen location, posture and association

#### Scenario: A correction changes the reference window
- **WHEN** the operator changes an observation and then removes it
- **THEN** current answers, example selection and private export follow each committed revision, prior evaluation results lose validity and removal leaves no reusable example or correction history

#### Scenario: A failed or conflicting commit
- **WHEN** the caller lacks authority, a submission repeats, the selection or revision changes, or storage fails
- **THEN** the operator receives an explicit refusal or failure and no partial or duplicate reference appears

#### Scenario: An independent example
- **WHEN** a reference is reserved for evaluation
- **THEN** the tuning set excludes it and neither a confirmed suggestion nor an inferred interval can supply its independent label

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

### Requirement: Private reproducible comparison of activity estimates

An authorized read SHALL compare original reports, deterministic estimates
and a versioned local classifier on the same independent held-out windows.
The result SHALL preserve input and method identities, separate calibration
from evaluation and expose gaps. It SHALL NOT change live state, promote a
model, share evidence externally, trigger a companion or issue commands.

#### Scenario: Frozen inputs
- **WHEN** the same eligible observations and settings are compared twice
- **THEN** the split, input identity and scores agree across both reads
- **AND** a changed or withdrawn input invalidates its earlier result

#### Scenario: Independent reference
- **WHEN** calibration and evaluation share a day or a continuous visit
- **THEN** the comparison refuses the split
- **AND** corrected, approximate and conversational labels never train or grade the candidate

#### Scenario: Missing evidence or poor performance
- **WHEN** evaluation includes passes, stationary visits, unknown occupants or visibility gaps
- **THEN** each outcome reports coverage, unknown time, false and missed visits, timing and duration errors and the effect of removing each additional signal
- **AND** insufficient evidence and no improvement are explicit results

#### Scenario: Access and bounds
- **WHEN** access is denied or a request is malformed, too large or interrupted
- **THEN** the reader receives a typed refusal without a partial result or private diagnostic payload
