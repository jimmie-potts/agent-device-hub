## ADDED Requirements

### Requirement: Observe a selected Codex terminal UI on its originating connection

An explicit Mac launch SHALL keep the official terminal UI and its native app server in charge of the session and every permission decision. It SHALL confine the connection to that launch, preserve native traffic and terminal input and output, and use only the selected local lifecycle producer for routed evidence. It SHALL keep personal settings, credentials, native traffic and device controls out of diagnostics.

#### Scenario: Overlapping requests and cancellation

- **WHEN** the qualified terminal asks for two approvals in the same turn and the server reports one resolved after cancellation
- **THEN** only that wait ends. The other approval, questions, child sessions, work, notices and any unidentified wait retain their own evidence
- **AND** the terminal receives the same native bytes regardless of observation or publication failure

#### Scenario: Lost or incompatible evidence

- **WHEN** initialization fails, the client declines resolution notifications, a frame becomes unreadable, a reply is missed or the connection breaks
- **THEN** the observer derives no resolution from the gap, a client answer, automatic review or tool completion. Unqualified launches retain ordinary hooks and no later connection can clear an earlier pending request

#### Scenario: Native fallback and exit

- **WHEN** a caller uses ordinary or ephemeral execution, a script that wraps the native executable, a nested or unselected CLI, or an unsupported launch option
- **THEN** native arguments, streams, exit behavior and anonymous hook coverage remain available without a second decision producer
- **WHEN** startup fails before the terminal launches or the selected terminal exits
- **THEN** the launcher removes its temporary listeners and stops its own server. A cancelled startup cannot launch another CLI, including during cleanup. The launcher never replays a session

#### Scenario: Redirected streams and failed launches

- **WHEN** the caller supplies delayed input or pauses while reading redirected output
- **THEN** the selected CLI retains its blocking streams, literal arguments and native exit behavior
- **WHEN** the selected command cannot start
- **THEN** the launcher exits 127 with a fixed error, without disclosing paths or arguments or running plain text as a shell script

#### Scenario: A blocked read outlives the terminal

- **WHEN** the terminal exits while the observer is still waiting on the producer or its receipt
- **THEN** native output reaches the caller, the private server stops and the observer exits within a bounded time even if the read never completes
