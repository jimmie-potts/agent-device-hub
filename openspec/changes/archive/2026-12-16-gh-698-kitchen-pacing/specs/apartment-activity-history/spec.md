## ADDED Requirements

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
