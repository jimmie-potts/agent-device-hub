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
