## ADDED Requirements

### Requirement: A single Mac launch reports current Codex observation

The Mac launcher SHALL offer a single action to open the selected Codex app with its reviewed observer or activate the running app. It SHALL preserve ordinary starts, preflight and read enrollment. It SHALL NOT quit a running app, start a service, decide permissions or inject protocol requests. A bounded local check SHALL report current observation separately from SDK acceptance. An ambiguous or missing observation SHALL report degraded coverage. This indication SHALL have no authority over the core, hooks or client behavior.

#### Scenario: Cold and warm launch

- **WHEN** the owner starts the selected app and activates it again while it runs
- **THEN** the requests select one application without a competing server
- **AND** a check distinguishes a qualified initialized observer from one that also reports SDK acceptance

#### Scenario: Existing unobserved app or failed collection

- **WHEN** the active application bypasses the observer, enrollment is missing, initialization fails, or publication fails
- **THEN** a completed launch check reports degraded coverage without altering the active application
- **AND** a launch failure is distinguishable from accepted activation with degraded coverage

#### Scenario: Concurrent launch and replacement

- **WHEN** startup races a second click or an observed application exits and another replaces it
- **THEN** coverage belongs only to the current selected instance and its observer
- **AND** an ambiguous snapshot, truncated title or stale process cannot establish observation

#### Scenario: Inspection without launching

- **WHEN** the owner checks observation without asking to launch
- **THEN** the result reflects the current process evidence and does not open or activate an application
- **AND** no local path, process identifier, credential or native content appears in the result
