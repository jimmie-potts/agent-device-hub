## ADDED Requirements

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
