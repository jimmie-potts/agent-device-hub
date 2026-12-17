## MODIFIED Requirements

### Requirement: Agent hooks and Codex Desktop in the catalog and disposable runs

The harness contract SHALL include a `hook` call that runs the 2.0 hook script (`runtime-agent-hooks`) once, as a client's hook command does, with an unchanged lifecycle 1.x producer file naming the runtime's port and a payload on stdin, and that, asked with `runtime: 'stopped'`, runs it while the runtime is stopped and starts the runtime again on the same state directory and port afterwards. Each execution adapter SHALL grant the agent hooks' converted producer credential (`PRODUCER`, with `ingest` alone, under a run-generated token in the Hub's form with the synthetic prefix `tok_SYNTHETIC835`) beside the parts' credentials, and its `gateway` call SHALL also act as that producer. The hook's environment SHALL carry no Claude Code variable and no `CODEX_HOME` of the process that runs it. The catalog SHALL also cover the agent hooks through the 2.0 hook script and the Codex Desktop module with a simulated marker (`runtime-codex-desktop`). In a disposable run the supervisor SHALL write the producer file once it knows the runtime's port, at `<data>/config/producer/producer.json`, owner-only; its harness API SHALL drive the simulated marker, and its restart SHALL take an optional `holdMs`, a whole number of milliseconds up to 10,000, for which it keeps the runtime stopped before it starts it again; the runtime's child SHALL reach the simulated marker over its IPC channel without a path; and the served candidate SHALL include the hook script and the module's build, whose sources `build-current` watches.

#### Scenario: Agent hooks on both transports and in a run
- **WHEN** `agent-hooks` runs in process, through the edge and in a disposable run: the hook script reports a Claude Code session's start, a prompt with a private canary, a permission dialog, a concurrent tool completion and the turn's end; the producer's credential sends a command and reads; a hook runs while the runtime is stopped; and the next hook runs after the restart
- **THEN** each hook exits 0 within 3 s and writes nothing; the session appears quiet with its project, holds the turn, keeps the approval pending through the completion and clears it with cause `turn-ended` at Stop with a finished notice; the producer's command and read are `forbidden` and its authority is `ingest`; the hook while the runtime is stopped is lost, so after the restart the session keeps its turn and its finished status, with no work to mark unconfirmed, until the next hook starts a new turn and confirms work on it; and no record, message or answer holds the canary or a token

#### Scenario: Codex Desktop's marker on both transports and in a run
- **WHEN** `codex-desktop-read` runs in process, through the edge and in a disposable run
- **THEN** it passes as `runtime-codex-desktop` "Simulated marker and acceptance tiers" requires, and every message the parts see follows profile 2.0

## ADDED Requirements

### Requirement: Attribution of Claude permission resolutions

An ordinary Claude tool completion SHALL clear only a uniquely identified request on its own session and known turn. It SHALL preserve unidentified permissions and SHALL NOT select or retire a turn. Claude question dialogs retain their own resolution rules.

#### Scenario: Parallel tools and a restart
- **WHEN** an unidentified permission is pending and a tool succeeds or fails on that prompt, including delayed or repeated delivery across a restart
- **THEN** the shared session still needs approval. No approval clearing or finish occurs until attributable evidence arrives.

#### Scenario: A request ID is available
- **WHEN** a completion identifies exactly one pending request while another approval lacks an ID
- **THEN** only the identified request clears as `resolved`. If multiple request kinds match the ID, the core marks attention ambiguous and clears none.

#### Scenario: A different turn
- **WHEN** an ordered tool completion arrives for a different turn while an unidentified approval waits
- **THEN** the core keeps the selected turn, its ordering and the approval. A genuine newer start can still retire that turn.

#### Scenario: A tool ID spelled like an approval event
- **WHEN** the core receives an ordered completion for ID `attention-approval` at sequence 4 and an unidentified approval at sequence 2 in either order
- **THEN** the approval remains visible. Even after restart, an interrupt for the approval's turn at sequence 3 clears it once with cause `turn-ended`. An interrupt that predates the approval leaves it visible.
