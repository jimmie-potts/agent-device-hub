## ADDED Requirements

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
