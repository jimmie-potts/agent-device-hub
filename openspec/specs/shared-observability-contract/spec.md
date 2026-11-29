# Shared observability contract Specification

## Purpose

Define one versioned diagnostic form that B.U.N.N.Y. components can validate, query and correlate across languages without exposing private content or changing product behavior.

## Requirements

### Requirement: Canonical language-neutral diagnostic records

The artifact SHALL define required and optional fields, bounds, registered resources/scopes/events/attributes, severity mappings and exact OpenTelemetry mappings for one canonical UTF-8 NDJSON form. Timestamps SHALL preserve millisecond UTC precision without unsafe numeric conversion, and durations SHALL use one local monotonic clock.

#### Scenario: Equivalent language records
- **WHEN** TypeScript and Python process the shared valid fixture corpus
- **THEN** they produce equivalent normalized records and OTLP fields for all six severities, timestamps, operation outcomes and optional correlation
- **AND** a synthetic query finds service, operation, outcome, ticket and trace identity using fields rather than message parsing

#### Scenario: Unknown source time and invalid values
- **WHEN** source time is unavailable or a record has an invalid timestamp, number, ID, version or oversized value
- **THEN** unknown source time remains absent with observed time separate, and invalid records fail validation without invented values or private error output

### Requirement: Allowlisted diagnostics before local output and export

Records SHALL contain only registered static body/event text and bounded approved metadata. Private content and unknown fields SHALL NOT enter local or exported output. Receiver observations SHALL distinguish their own identity from observed source identity. The one admitted exception text SHALL be the filtered, bounded fields that profile 1.7 registers for the runtime's fault records on the private diagnostic path; a raw message, stack or cause SHALL stay out of every record.

#### Scenario: Private input and thrown errors
- **WHEN** negative fixtures place secrets, private paths, URLs, payloads, titles or raw exception content in inputs and unknown nested fields
- **THEN** safe construction/conversion emits none of those values and reports only a bounded registered failure reason
- **AND** strict validation rejects canonical records containing forbidden fields, the raw `error.stack` field included

#### Scenario: Receiver evidence has limited provenance
- **WHEN** an owner observes a hook or external boundary
- **THEN** its diagnostic identifies the observation and does not claim an unseen source emission, connectivity, completion or physical success

### Requirement: Qualified correlation and isolated context

Trace context SHALL remain untrusted metadata accepted only at authenticated owned boundaries and SHALL NOT change authorization, admission, retries or product outcomes. Baggage/tracestate and vendor/device propagation SHALL be disabled. Concurrent and deferred work SHALL preserve distinct context with absence represented honestly.

#### Scenario: Concurrent and queued operations
- **WHEN** independent operations interleave and explicitly captured context crosses a queue handoff
- **THEN** records retain only their initiating operation context and previous context is restored after completion or failure

#### Scenario: Malformed or untrusted propagation
- **WHEN** context is absent, malformed, unauthenticated or destined for an external service/device
- **THEN** no qualified parent or outgoing tracing headers are produced and product admission remains the owner's decision

### Requirement: Bounded fail-open instrumentation

Libraries SHALL default to no-op, perform no import-time I/O and propagate no instrumentation failures into product work. Records SHALL be at most 8 KiB, queues at most 1,024 records and 4 MiB per signal, and flush waits at most one second. Saturation SHALL drop newest records with bounded safe loss evidence.

#### Scenario: Slow or failed sink
- **WHEN** an injected sink stalls, throws or rejects, or the queue saturates
- **THEN** retained work and shutdown remain bounded, dropped/failure counts remain safe, and product operations are not retried or failed by telemetry

#### Scenario: Import and default operation
- **WHEN** a consumer imports the artifact or uses its default instrumentation
- **THEN** no exporter, listener, file writer, timer or device operation starts

### Requirement: Explicit compatibility and immutable consumers

The profile SHALL pin schema and semantic-convention versions independently, reject unsupported versions, and provide explicit projections for supported strict consumers. Packaged TypeScript, Python and browser-safe consumers SHALL use immutable artifact bytes without sibling-source imports.

#### Scenario: Mixed supported versions
- **WHEN** a newer supported record is projected for an older strict profile
- **THEN** only that profile's registered fields remain, common query semantics survive, and unsupported or forbidden data is not forwarded

#### Scenario: External package use
- **WHEN** a disposable consumer installs the archive outside the source checkout
- **THEN** manifest hashes, language fixtures, browser-safe imports and query mappings pass against the packaged bytes
- **AND** existing controller/lifecycle consumers remain compatible

### Requirement: Honest adoption and evidence boundaries

The contract documentation SHALL inventory owned producer groups, repository owners and proposed seams with unadopted status, and explicitly classify pure/no-op, silent-hook receiver, retired/static and external-tool boundaries. Existing machine protocols, domain receipts and verification proof SHALL retain their separate meaning. Where a producer exports over OTLP, the documentation SHALL name the configuration that enables it, the owned Collector origins it accepts and the issue that records the installed evidence, and SHALL claim no ingestion that a source test did not show (Hub #813).

#### Scenario: Contract delivery is not runtime adoption
- **WHEN** the artifact and fixtures pass source validation
- **THEN** documentation still identifies consumer adoption as pending and claims neither live ingestion, installed coverage nor physical acceptance

#### Scenario: The runtime's export is described, not claimed installed
- **WHEN** the B.U.N.N.Y. runtime's source exports records and spans to an owned Collector under its configuration file's `diagnostics.export.collector`
- **THEN** the contract's ingestion and adoption text names that configuration, the stderr journal that stays unscraped, the loss summary and the issue holding the installed evidence, and states no installed ingestion of its own

### Requirement: Profile 1.2 registers the B.U.N.N.Y. runtime

The artifact SHALL hold profiles 1.0, 1.1 and 1.2 from version 1.2.0 on, and producers SHALL still default to profile 1.1. Profile 1.2 SHALL be profile 1.1 plus the runtime's vocabulary: the `runtime` service; the `bunny.runtime` scope for the runtime's own records and one `bunny.module` scope for every module's records; the runtime's events; the module events `message.received`, `outbox.republished` and `outbox.acknowledged`; and the attributes they use, among them `bunny.module`, `bunny.participant`, `bunny.pattern`, `bunny.code`, `bunny.phase`, `bunny.route`, `server.port`, `error.type` and `error.code`. A record SHALL carry a listener's port, never its URL, and an edge refusal SHALL carry its registry code's fixed reason in the existing `bunny.reason`, never free text. `error.type` and `error.code` SHALL be identifiers of at most 64 characters. Profiles 1.0 and 1.1 SHALL reject every profile 1.2 addition. The catalog SHALL list each profile's additions and, for each runtime scope, the services and events it allows. Both runtime scopes SHALL belong to the `runtime` service; a `bunny.module` record SHALL name its module in `bunny.module` and use only the events listed for that scope; the runtime's own events SHALL appear only under `bunny.runtime`. A new runtime or module event or attribute SHALL be a catalog change with fixtures, contract review and the packaged-consumer checks. A built record SHALL keep only the attributes its own profile registers, in TypeScript and Python. The Python helper SHALL validate and convert profile 1.2 records without a change to validation.

#### Scenario: Additions closed to earlier profiles
- **WHEN** a record uses a profile 1.2 service, scope, event or attribute and claims profile 1.0 or 1.1
- **THEN** it is invalid, and projecting such a 1.2 record to 1.1 fails, while a 1.2 record without them projects to 1.1 and a 1.1 record projects to 1.2

#### Scenario: Runtime scope rules
- **WHEN** a record puts a runtime event under `bunny.module` or another scope, a module event under `bunny.runtime`, a `bunny.module` record without its module's name, or either runtime scope under another service
- **THEN** it is invalid

#### Scenario: Cross-language profile 1.2 fixtures
- **WHEN** TypeScript and Python process the shared corpus with the runtime's records and their negative controls: an unregistered event, a raw message, a stack, a URL with a token, a module name with spaces, a URL, a route that is a path, a free-text reason, the edge's detail, a missing resource field, a module record under the wrong scope or without its name, and a 1.2 record labeled 1.0 or 1.1
- **THEN** both reach the same verdicts, normalized records and OTLP output, and the packaged consumer passes the same corpus and tests against the installed archive

#### Scenario: Schema and catalog agree
- **WHEN** the schema's enums and attribute definitions are compared with the catalog
- **THEN** they list the same versions, services, scopes, events, bodies and attributes, and each body is distinct

#### Scenario: Construction leaves out what the catalog does not register
- **WHEN** a profile 1.2 record is built from input with an unregistered attribute holding a raw message, or with a URL in a registered attribute
- **THEN** the built record keeps profile 1.2 and holds no part of the message, and the record with the URL is refused

#### Scenario: Construction keeps only the record's own profile
- **WHEN** records are built at profile 1.0, at the default profile 1.1 and at profile 1.2, in TypeScript and Python, from input with `bunny.queue.depth` and the profile 1.2 attribute `error.type`
- **THEN** the 1.0 record holds neither, the 1.1 record holds only `bunny.queue.depth`, the 1.2 record holds both, and each record is valid at its own profile

### Requirement: Profile 1.3 registers the runtime's decision records and spans

Profile 1.3 SHALL be profile 1.2 plus:
- under `bunny.runtime`, the bus's decisions `runtime.command.admitted`, `runtime.command.refused`, `runtime.command.cancelled`, `runtime.command.replied` and `runtime.command.uncertain`, the sync decisions `runtime.sync.served`, `runtime.sync.refused` and `runtime.sync.restarted`, the edge's `runtime.edge.failed`, and `runtime.tracing.failed` when the runtime's span recording cannot start;
- under `bunny.module`, `outcome.published`, `outbox.deferred`, `device.unavailable` and `device.available`;
- the attributes `bunny.routing.key`, an SDK routing key of at most 512 characters, `bunny.outbox.waiting_count` and `bunny.attempt_count`;
- the span names `bunny.outcome.publish` and `bunny.device.call`.

Profiles 1.0, 1.1 and 1.2 SHALL reject every profile 1.3 event and attribute, and the catalog SHALL list the span names each profile adds. A profile SHALL register every span name but those a later profile adds, so the TypeScript host adapter and the Python helper SHALL record no span whose name the profile of its metadata does not register. `bunny.request.id` SHALL keep its profile 1.0 pattern. The Python helper SHALL validate and convert profile 1.3 records.

#### Scenario: Additions closed to earlier profiles
- **WHEN** a record uses a profile 1.3 event or attribute and claims profile 1.0, 1.1 or 1.2
- **THEN** it is invalid, and projecting it to 1.2 fails, while a 1.2 record projects to 1.3

#### Scenario: Cross-language profile 1.3 fixtures
- **WHEN** TypeScript and Python process the shared corpus with the runtime's decision, outbox and device records and their negative controls: an event under the wrong scope, a module record without its name, a routing key that is a pattern or a URL, an error message in `error.type`, a negative count, and a 1.3 record labeled 1.2
- **THEN** both reach the same verdicts, normalized records and OTLP output, and the packaged consumer passes the same corpus against the installed archive

#### Scenario: Schema and catalog agree
- **WHEN** the schema's enums and attribute definitions are compared with the catalog, and the catalog with profile 1.0's vocabulary plus each profile's additions
- **THEN** they list the same versions, services, scopes, events, bodies, attributes and span names

### Requirement: Profile 1.4 registers the runtime gateway's records

Profile 1.4 SHALL be profile 1.3 plus the attributes `http.route`, the template of a gateway route of at most 256 characters of a path's own characters, never a query or a URL, and `http.request.method`, one of `GET`, `HEAD`, `POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS` or `_OTHER`; and, under `bunny.runtime`, the event `runtime.edge.reloaded`. Profiles 1.0 to 1.3 SHALL reject each, and profile 1.4 SHALL add no span name. The Python helper SHALL validate and convert profile 1.4 records.

#### Scenario: A gateway route in a refusal
- **WHEN** a `runtime.edge.refused` record names a gateway route and an old Hub route with a placeholder and a wildcard, a route with a query, a URL, a route over 256 characters and an unregistered method, and a reload record succeeds and fails
- **THEN** the routes with templates and both reload records are valid at 1.4 and invalid at 1.3, and the query, the URL, the long route and the method are invalid

#### Scenario: Cross-language profile 1.4 fixtures
- **WHEN** TypeScript and Python process the shared corpus with the gateway's refusals, the reloads and their negative controls
- **THEN** both reach the same verdicts, normalized records and OTLP output

### Requirement: Profile 1.5 registers a store's costly saves

Profile 1.5 SHALL be profile 1.4 plus, under `bunny.module`, the events `storage.cost.high` and `storage.cost.normal`, and the attributes `bunny.state.bytes`, the size in bytes of the state a save wrote, a nonnegative safe integer, and `bunny.save.duration_ms`, the time one save took in milliseconds, nonnegative and at most one day. Profiles 1.0 to 1.4 SHALL reject each, and profile 1.5 SHALL add no span name. The Python helper SHALL validate and convert profile 1.5 records.

#### Scenario: A costly save's record
- **WHEN** a `storage.cost.high` record carries a size in bytes, another a save's time, and a `storage.cost.normal` record a time, each under `bunny.module` with its module's name, and the same records claim profile 1.4 or the `bunny.runtime` scope, or carry a fractional size, the state's text as its size, or a time over a day
- **THEN** the three are valid at 1.5, invalid at 1.4 and fail to project to it, and the others are invalid

#### Scenario: Cross-language profile 1.5 fixtures
- **WHEN** TypeScript and Python process the shared corpus with the costly-save records and their negative controls
- **THEN** both reach the same verdicts, normalized records and OTLP output, and the packaged consumer passes the same corpus against the installed archive

### Requirement: Profile 1.6 registers assistant execution

Profile 1.6 SHALL be profile 1.5 plus, under `bunny.module`, the events `assistant.run.started`, `assistant.run.settled` and `assistant.call.settled`; the attributes `bunny.assistant.task_id`, `bunny.assistant.run_id` and `bunny.assistant.effect_id`, each 1 to 128 ASCII letters, digits or hyphens; and the span names `bunny.assistant.run`, `bunny.assistant.model` and `bunny.assistant.tool`. The records SHALL carry identifiers and the existing outcome and error fields only, never conversation text or a raw exception. Profiles 1.0 to 1.5 SHALL reject each addition, and a host at an earlier profile SHALL record no assistant span. The Python helper SHALL validate and convert profile 1.6 records.

#### Scenario: An assistant run's records
- **WHEN** an `assistant.run.started` record carries a task and run identifier under `bunny.module`, the same record claims profile 1.5 or the `bunny.runtime` scope, and another carries a prompt in an unregistered attribute
- **THEN** the first is valid at 1.6, invalid at 1.5 and fails to project to it, and the others are invalid

#### Scenario: Cross-language profile 1.6 fixtures
- **WHEN** TypeScript and Python process the shared corpus with the assistant records and their negative controls
- **THEN** both reach the same verdicts, normalized records and OTLP output, and the packaged consumer passes the same corpus against the installed archive

### Requirement: Profile 1.7 registers private exception context

The artifact SHALL be version 1.7.0 with profiles 1.0 to 1.7, and producers SHALL still default to profile 1.1. Profile 1.7 SHALL be profile 1.6 plus the attributes `exception.message`, 1 to 1,024 characters, `exception.stacktrace`, 1 to 4,096 characters, `bunny.exception.redacted_count`, a nonnegative safe integer, and `bunny.exception.truncated`, a boolean, admitted only under `bunny.runtime` and `bunny.module` and only together: a record with either text SHALL carry both counts, and a record with the counts SHALL carry at least one text. Profile 1.7 SHALL also admit the event `telemetry.dropped` under `bunny.runtime`, for the runtime's summary of lost records and spans; a hub host's `telemetry.dropped` under its own scopes SHALL be unchanged. Profiles 1.0 to 1.6 SHALL reject each addition, the raw `error.stack` field SHALL stay refused, and profile 1.7 SHALL add no span name. Projecting a 1.7 record to profile 1.2 to 1.6 SHALL remove the four exception fields and keep the rest, as projecting to 1.0 removes queue depth; a projection to 1.0 or 1.1 of a runtime record SHALL still fail. The Python helper SHALL validate and convert profile 1.7 records and remove the four fields on its projections.

#### Scenario: A fault record's filtered text
- **WHEN** a `runtime.module.failed` record under `bunny.runtime` and an `operation.failed` record under `bunny.module` carry a message, a stack, the count of replaced segments and the truncation flag at profile 1.7; the same records claim profile 1.6; a hub host's record carries the message; a message is empty or over 1,024 characters; a stack is over 4,096 characters; a record carries the counts without a text or a text without the counts; and a record carries the raw `error.stack` field
- **THEN** the first two are valid at 1.7, invalid at 1.6 and project to 1.6 without the four fields with their type, code, trace and span intact, and every other record is invalid

#### Scenario: The runtime's telemetry-loss summary
- **WHEN** a `telemetry.dropped` record with `bunny.telemetry.dropped_count` and `bunny.telemetry.failure_count` is written under `bunny.runtime` at profile 1.7, the same record claims profile 1.6 or the `bunny.module` scope, and a hub host writes one under `bunny.host` at profile 1.1
- **THEN** the first and the hub host's are valid, and the others are invalid

#### Scenario: Cross-language profile 1.7 fixtures
- **WHEN** TypeScript and Python process the shared corpus with the exception records, the loss summary and their negative controls
- **THEN** both reach the same verdicts, normalized records and OTLP output, both remove the four fields on projection, and the packaged consumer passes the same corpus against the installed archive

### Requirement: Profile 1.8 registers the art provider call
Profile 1.8 SHALL add one span name, `bunny.art.call`, which earlier profiles do not register. It SHALL add no event or attribute, and prompts, responses and keys SHALL stay out of the span.

#### Scenario: A host selects an earlier profile
- **WHEN** a host on profile 1.7 or earlier meets a `bunny.art.call` span
- **THEN** it does not record the span

#### Scenario: The runtime records a provider call
- **WHEN** the art module calls a provider on the runtime's profile 1.8
- **THEN** one `bunny.art.call` client span carries `bunny.operation` and `bunny.request.id`

### Requirement: Profile 1.9 registers the history change warning

Profile 1.9 SHALL add the WARN event `history.entity.noisy` under the runtime's core module scope. The record SHALL require the participant source, a bounded family, a contract-designated neutral entity ID, the count, threshold and UTC hour start in milliseconds. The producer SHALL use designated machine identities and SHALL exclude labels, addresses, generic subject fallbacks and history payloads. Earlier profiles SHALL reject the new event and attributes. The default producer profile SHALL stay at 1.1.

#### Scenario: A private consumer queries the warning
- **WHEN** TypeScript and Python process the warning fixture
- **THEN** both validate the canonical record and retain its registered fields in OTLP, and an existing private diagnostics query can select the alarm for a UTC hour by registered metadata
- **AND** an older profile, wrong scope, invalid identity or missing required attribute is refused

### Requirement: Profile 1.10 Nanoleaf HTTP timing

Profile 1.10 SHALL register bounded Nanoleaf HTTP read timing records under the runtime Nanoleaf module. The records SHALL carry neutral device identity, closed read source and completion branch, elapsed time, deadline and sample count. They SHALL support separate observed and pending callback delay and separate bounded counts for each terminal failure branch on summaries and recovery. These records SHALL retain the whole failure run's attempt count and optional observed and pending callback-delay maxima across its failed reads. The maxima SHALL be distinct from the record’s own read timing and SHALL omit missing evidence. They SHALL exclude addresses, tokens, endpoints, payloads, audio and free-form text. Previous profiles SHALL reject the added events and attributes. Profile 1.10 SHALL continue to admit the profile 1.9 history warning. The default producer profile SHALL remain 1.1.

#### Scenario: Closed profiles
- **WHEN** a synthetic timing record is validated at 1.10 and earlier profiles
- **THEN** 1.10 admits it and earlier profiles refuse it, an invalid timing field is refused, and a valid profile 1.9 history warning remains valid at 1.10

### Requirement: Profile 1.11 Nanoleaf rejection details

Profile 1.11 SHALL add a closed rejection stage and category pair only to generic Nanoleaf transport rejections in the runtime module scope. It SHALL allow positive safe integer counts of each registered pair on a failed-run summary or recovery. Those optional attributes SHALL exclude raw errors and content.

#### Scenario: Explicit downgrade
- **WHEN** a valid classified timing record is explicitly projected to profile 1.10
- **THEN** only the new vocabulary is removed and the existing timing remains valid, while a malformed source record or a projection of that timing event below profile 1.10 is refused

### Requirement: Profile 1.12 Music capture checkpoints

Profile 1.12 SHALL define closed events, scopes and fields for the producer, core and Nanoleaf checkpoints. Earlier profiles SHALL refuse the new records, and existing record admissions and the legacy producer default SHALL be preserved.

#### Scenario: A synthetic checkpoint carries an unregistered value

- **WHEN** a checkpoint contains an unregistered cause, invalid sequence or field outside its declared scope
- **THEN** the contract refuses the invalid declared value or scope and excludes unregistered attributes according to the current contract

### Requirement: Wemo power failure trace profile

Profile 1.13 SHALL register the Wemo failure child span and bounded phase and reason attributes. The status attribute SHALL carry only an observed non-success HTTP status and SHALL be present exactly for the HTTP-status reason. The failure attributes SHALL be restricted to the Wemo module. Earlier profiles SHALL reject the new vocabulary.

#### Scenario: Correlate a Wemo failure

- **WHEN** the Wemo SDK emitter records a classified failure
- **THEN** the exported child shares its parent power call's trace and contains only the registered failure attributes and existing diagnostic metadata
- **AND** no XML, addresses, exception strings, secrets or additional device identifiers are exported by the child
