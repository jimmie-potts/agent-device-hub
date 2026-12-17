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

### Requirement: Separate kitchen and cooking durations

Companions SHALL answer private interval and local day queries with
kitchen presence, active food preparation or cooking, elapsed cooking,
coverage and unknown time. It SHALL use explicit, precise task evidence
for active work and require a confirmed cooking wait to include waiting
in elapsed time. Missing evidence SHALL remain visible. Each total SHALL
count any instant at most once.

#### Scenario: Preparing a meal with a wait

- **WHEN** a cook records 25 minutes of hands-on preparation and cooking and 35 minutes of confirmed simmering
- **THEN** the answer shows 25 minutes active and 60 elapsed, even if a second dish overlaps hands-on work
- **AND** a wait away from the kitchen never proves presence there

#### Scenario: Other visits and uncertain attribution

- **WHEN** a person passes through, lingers, cleans, gets a drink or waits without indicating a cooking task
- **THEN** the answer distinguishes supported visits from unknown or explicitly excluded cooking
- **AND** another person's work, anonymous evidence and evaluation examples never become the owner's cooking time

#### Scenario: A change to a midnight observation

- **WHEN** an operator corrects, reclassifies or deletes a reference spanning local midnight
- **THEN** answers for both days reflect only the current intersecting work, show the supporting revisions and never fill an unconfirmed interruption
- **AND** the same revision and removal rules apply to derived answers and private inspection

#### Scenario: Sitting by place

- **WHEN** the operator requests daily activity with observations at the couch, desk and floor
- **THEN** the same answer separates reported presence, supported sitting, personal confirmation, assumptions, estimated sitting and gaps at each place
- **AND** a standing correction changes the next answer without turning a position alone into evidence of sitting

### Requirement: Conservative movement estimates

Companions SHALL count a pacing estimate only after three complete round
trips on a continuous anonymous track between two distinct non-overlapping
mapped areas in 45 through 180 seconds. Each turn SHALL have at least two
seconds of supported dwell. The estimate SHALL preserve the supporting
intervals without inferring identity, posture, intent or mood.

#### Scenario: Seven alternating supported visits

- **WHEN** seven qualified visits alternate between the same two areas over a minute on one continuous path
- **THEN** the reader receives an estimate with its source revisions and duration, with overlapping qualifying windows counted once

#### Scenario: A broken path

- **WHEN** evidence shows an ordinary trip, jitter, overlapping areas, a competing target, a coverage gap, a reused slot, a changed calibration or a lost track
- **THEN** incompatible visits cannot form one continuous pacing estimate
- **AND** a correction or deletion invalidates any path that relies on it

#### Scenario: Kitchen movement

- **WHEN** a fresh continuous visit reaches thirty seconds and includes a supported change of kitchen work area
- **THEN** the activity owner can supply an expiring suggestion with reasons and no personal attribution
- **AND** this does not start a conversation, alter initiative, identify cooking, confirm sitting or authorize an action
