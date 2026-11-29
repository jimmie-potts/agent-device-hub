# Shared diagnostic contract

[ADR 0011](decisions/0011-private-personal-data-retention.md) changes the accepted
direction for private diagnostics: retain personal context locally and keep it
out of GitHub. The profiles below describe the released contract, including its
current exclusions. Richer capture and durable retention require a versioned
implementation with consumer and exporter checks; this policy decision does not
widen an existing schema or export destination.

The artifact `@jimmie-potts/bunny-observability` version 1.13.0 owns this contract,
its JSON Schema, catalog, fixtures and language helpers. The B.U.N.N.Y. profiles
1.0 through 1.13 are independent of the pinned OpenTelemetry semantic
conventions 1.44.0. Profiles 1.0 and 1.1 were introduced together: 1.0 is the minimal
compatibility profile; 1.1 adds optional `bunny.queue.depth`. This is not a
claim that an older artifact was deployed. Profile 1.2 registers the B.U.N.N.Y.
runtime ([#903](https://github.com/jimmie-potts/agent-device-hub/issues/903));
see [The runtime's records](#the-runtimes-records-profile-12). Profile 1.3
registers its decision records and span names
([#949](https://github.com/jimmie-potts/agent-device-hub/issues/949)); see
[Decision records and spans](#decision-records-and-spans-profile-13). Profile 1.4
registers the runtime gateway's route and method on the edge's refusals and its
credentials reload ([#835](https://github.com/jimmie-potts/agent-device-hub/issues/835));
see [The gateway's records](#the-gateways-records-profile-14). Profile 1.5
registers a store's costly saves
([#976](https://github.com/jimmie-potts/agent-device-hub/issues/976)); see
[Costly saves](#costly-saves-profile-15). Profile 1.6 adds
[assistant execution](#assistant-execution-profile-16). Profile 1.7 adds the
runtime's [private exception context](#private-exception-context-profile-17)
([#777](https://github.com/jimmie-potts/agent-device-hub/issues/777)). Profile 1.8
adds the [art provider call](#art-provider-call-profile-18) span
([#680](https://github.com/jimmie-potts/agent-device-hub/issues/680)). Profile 1.9 adds the
[hourly history warning](#hourly-history-warning-profile-19). Profile 1.10 adds
[Nanoleaf HTTP read timing](#nanoleaf-http-read-timing-profile-110). Profile 1.11 adds
[Nanoleaf read rejection classification](#nanoleaf-read-rejection-classification-profile-111).
Profile 1.12 adds [Music capture freshness checkpoints](#music-capture-freshness-checkpoints-profile-112).
Profile 1.13 adds [Wemo power failure details](#wemo-power-failure-details-profile-113).
The default producer profile remains 1.1. Producers select profiles 1.2 through
1.13 explicitly.

The machine-readable dictionary is `src/record.schema.json` and the registered
vocabulary is `src/catalog.json` in the artifact. These files and this document
are normative. Changes require contract review, cross-language fixtures and
packaged-consumer checks before dependent instrumentation consumes them.

## Record and transport fields

Canonical local output is UTF-8 NDJSON, one JSON object and one newline per
record. Raw Pino or Python logging output is not another supported dialect.
Objects are closed; arrays and arbitrary nested values are excluded. Optional
fields are omitted, never null. A record including its newline is at most 8 KiB.
Invalid or oversized records are dropped whole, never truncated into misleading
identities or private fragments. A normalizer discards unknown keys before any
serialization; the strict validator rejects them.

| Local field | Requirement and type | OTLP JSON mapping |
| --- | --- | --- |
| `schema_version` | Required, `1.0`, `1.1`, `1.2`, `1.3`, `1.4`, `1.5`, `1.6`, `1.7`, `1.8`, `1.9`, `1.10` or `1.11` | Log attribute `bunny.schema.version`, string |
| `timestamp` | Source time if known | `timeUnixNano`, decimal integer string |
| `observed_timestamp` | Receiver time if applicable; at least one time required | `observedTimeUnixNano`, decimal integer string |
| `severity_number`, `severity_text` | Required, matching registered pair | `severityNumber`, `severityText` |
| `event_name`, `body` | Required registered event and its exact static text | `eventName`, `body.stringValue` |
| `resource` | Required closed resource dictionary | `resourceLogs[].resource.attributes` |
| `scope` | Required registered name and version | `scopeLogs[].scope` |
| `attributes` | Required, at most 32 registered scalar values | Sorted OTLP attributes with typed AnyValue |
| `trace_id` | Optional nonzero lowercase 32 hex digits | `traceId` |
| `span_id` | Optional nonzero lowercase 16 hex digits; requires trace ID | `spanId` |
| `trace_flags` | Optional two lowercase hex digits; requires trace ID | Numeric `flags` |

Times use UTC `YYYY-MM-DDTHH:mm:ss.sssZ`, calendar-valid, no earlier than the Unix
epoch and no later than `2554-07-21T23:34:33.709Z`, the last whole
millisecond representable by OTLP uint64 nanoseconds. Milliseconds are preserved exactly as decimal nanosecond strings in OTLP;
JavaScript never holds epoch nanoseconds in a Number. Missing source time stays
missing even when observed time exists. Durations use the local monotonic clock;
never subtract unrelated process clocks. OTLP scope groups carry
`schemaUrl: https://opentelemetry.io/schemas/1.44.0`.

| Severity | OTel | Pino | Python |
| --- | --- | --- | --- |
| TRACE | 1 | 10 | 5 (explicit custom level) |
| DEBUG | 5 | 20 | 10 |
| INFO | 9 | 30 | 20 |
| WARN | 13 | 40 | 30 |
| ERROR | 17 | 50 | 40 |
| FATAL | 21 | 60 | 50 |

Unmapped native levels are rejected. Severity describes diagnostic importance;
span status describes execution failure; neither rewrites domain outcomes.
Denial, cancellation, partial delivery, transport acknowledgment and uncertainty
remain distinct. A transport acknowledgment never establishes physical success.

## Identity, vocabulary and privacy

Resources require `service.namespace=bunny`, a registered `service.name`, a
`service.version` (bounded semver or `unknown`), a neutral UUID
`service.instance.id`, and `deployment.environment.name` (`development`, `test`
or `production`). Keep authoritative build versions when available; a placeholder
package version is not invented build evidence. Optional `bunny.build.revision`
is a 40-character lowercase commit hash. Existing build-metadata work stays
independent. A library inherits its host resource and selects its registered
scope. Process instances get separate neutral UUIDs; browser instances use
neutral ephemeral IDs, never account/session names.

`catalog.json` enumerates services, scopes, events, static bodies, span names and
every attribute's exact type/bound. Common operations include startup/shutdown,
brightness, power, mode, status, feed, lifecycle, automation, playback, media,
storage, setup, verification and maintenance. Event examples cover process start,
command admission/rejection/queue/execution/completion/cancellation, lifecycle
observation, feed changes, operation completion/failure and telemetry loss.

Approved attributes keep these identities separate:

- `bunny.request.id` identifies an application request; controller tickets use
  `bunny.ticket.epoch` and numeric `bunny.ticket.sequence`.
- `bunny.controller.id`, `bunny.device.id`, `bunny.source.id` are neutral configured
  identifiers, not private display names or endpoint addresses.
- `bunny.operation.id`, task/effect/clock epochs, generation, state/source revision
  retain their owning semantics. Integers are nonnegative safe integers.
- Duration and queue wait fields are nonnegative milliseconds, bounded to one
  day. Queue depth is 0-1,024, from profile 1.1.
- `bunny.operation`, `bunny.outcome`, `bunny.reason` use registered enums.
  `bunny.write.possible` preserves uncertain side effects.
- `bunny.provenance=source` describes an emitter's own event. A receiver's
  observation requires `bunny.provenance=observation` and
  `bunny.observed.service`; it never claims to be the observed emitter.

Identifiers have at most 128 ASCII characters from the schema's neutral-ID
alphabet. Syntax does not prove privacy: producers must select approved machine
identities, never sanitize private text into an apparently valid ID. Exclude
credentials, tokens, headers, bodies, payloads, prompts, transcripts, agent output,
media, session/project names, raw paths/URLs and raw exception messages/stacks.
The one exception is the filtered, bounded exception text that profile 1.7 admits
on the runtime's fault records, on the private diagnostic path only (see
[Private exception context](#private-exception-context-profile-17)).
Do not capture arbitrary objects, console output, DOM/text or browser replay.
Map errors to registered reason codes. Unknown values are not stringified.
No private data in baggage; baggage and tracestate propagation are disabled.

## The runtime's records (profile 1.2)

Profile 1.2 is profile 1.1 plus the runtime's vocabulary. The catalog's
`additions` lists what each profile adds, and every earlier profile rejects it,
so a 1.2 record that uses it never projects to 1.1 or 1.0. The additions:

- **Service:** `runtime`, the one runtime process of
  [ADR 0012](decisions/0012-bunny-event-platform.md).
- **Scopes:** `bunny.runtime` for the runtime's own records, and `bunny.module`
  for every module's. There is one module scope, not one per module: the
  `bunny.module` attribute names the module. Both scopes belong to the `runtime`
  service, and each allows only the events its entry in the catalog's
  `scope_rules` lists. A `bunny.module` record must name its module. The
  runtime's own events, `runtime.*`, appear only under `bunny.runtime`.
- **Runtime events:** start, ready, stop and failure (`runtime.started`,
  `runtime.ready`, `runtime.stopped`, `runtime.failed`), the event-loop lag check
  (`runtime.stuck`, `runtime.watchdog.failed`, `runtime.watchdog.stopped`),
  module lifecycle (`runtime.module.refused`, `.starting`, `.started`,
  `.failed`, `.error-after-stop`, `.stop-timed-out`, `.stop-failed`,
  `.stopped`), a failed handler outside every module
  (`runtime.handler.failed`), dropped deliveries
  (`runtime.delivery.dropped`) and the SDK edge (`runtime.edge.serving`,
  `.connected`, `.disconnected`, `.refused`).
- **Module events:** a module may log the existing command, lifecycle, feed and
  operation events, and three new ones: `message.received` (a consumer took a
  message once by `(source, id)`, as a duplicate, or refused a conflict),
  `outbox.republished` and `outbox.acknowledged`.
- **Attributes:** `bunny.module` (a module name), `bunny.participant` (an SDK
  participant source such as `bunny/modules/lamp`), `bunny.pattern` (a routing
  pattern or `sync <families>`), `bunny.code` (a code from the 2.0 error
  registry), `bunny.phase` (where a module's refusal, failure or stop problem
  arose), counts (`bunny.module_count`, `bunny.delivery.dropped_count`,
  `bunny.outbox.republished_count`, `bunny.grant_count`), durations
  (`bunny.timeout_ms`, `bunny.lag.duration_ms`, `bunny.lag.limit_ms`),
  `bunny.exit_code`, `bunny.message.id` (the 2.0 message id), `bunny.message.kind`,
  `bunny.simulate` and `bunny.edge` (whether modules are simulated and the edge
  configured), `bunny.route` (one of the edge's routes, or `other`), the
  OpenTelemetry `server.port`, and
  the OpenTelemetry `error.type` with its plain `error.code`. `error.type` and
  `error.code` are identifiers of at most 64 characters, never a message. A
  record carries a listener's port, never its URL. An edge refusal carries its
  registry code and, as the existing `bunny.reason`, that code's fixed
  registered reason, never the refusal's detail.

A new runtime or module event or attribute is a catalog change: a new profile or
an unreleased one, with fixtures, contract review and the packaged-consumer
checks. Building a record keeps only the attributes its own profile registers,
so a default profile 1.1 record leaves out a 1.2 attribute. The Python helpers
validate and convert profile 1.2 to 1.6 records from the schema and catalog; they
produce profile 1.1 by default and project only to 1.0 and 1.1, since Python
producers stay on 1.1.

## Decision records and spans (profile 1.3)

Profile 1.3 is profile 1.2 plus the records and span names that ADR 0012's
"Observability" section needs to record each decision once, where it is made
([#949](https://github.com/jimmie-potts/agent-device-hub/issues/949)). Every
earlier profile rejects each addition. The additions:

- **The bus's decisions,** under `bunny.runtime`: a command admitted to its
  owner's queue (`runtime.command.admitted`), refused by the bus for no
  responder, a full queue, its expiry or a closed responder
  (`runtime.command.refused`), cancelled before a handler started it
  (`runtime.command.cancelled`), replied to by its owner, accepted or with its
  typed refusal (`runtime.command.replied`), or left `uncertain-result`
  (`runtime.command.uncertain`); and a sync served, refused or restarted after
  an overflow (`runtime.sync.served`, `.refused`, `.restarted`).
- **The edge's unexpected exception,** `runtime.edge.failed`, at ERROR with
  only its route, its granted source if any, the code it answered (`internal`,
  or `uncertain-result` once it had handed a command to the bus) and
  `error.type`; after dispatch, also the command's `bunny.routing.key`,
  `bunny.request.id`, `bunny.message.id` and trace.
- **Tracing that cannot start,** `runtime.tracing.failed`, at ERROR with only
  `error.type`, once, when the runtime runs without recorded spans.
- **Module events:** an outcome's first publication from a module's outbox
  (`outcome.published`), a run of publishes refused after their commits
  (`outbox.deferred`), and a device that stops or starts answering
  (`device.unavailable`, `device.available`).
- **Attributes:** `bunny.routing.key` (an SDK routing key, never a pattern, of
  at most 512 characters), `bunny.outbox.waiting_count` (the messages a refused
  send left behind) and `bunny.attempt_count` (failed attempts or repeated refusals, summarized).
- **Span names:** `bunny.outcome.publish` and `bunny.device.call`. The catalog's
  `additions` list them too, since a span name is vocabulary.

`bunny.request.id` keeps profile 1.0's pattern, which is stricter than the 2.0
`requestId`: a producer leaves out a request ID that the pattern refuses, rather
than lose the record, and keeps the record's trace and message ID. Every ID the
SDK generates matches.

## The gateway's records (profile 1.4)

Profile 1.4 is profile 1.3 plus what the runtime's gateway records
([#835](https://github.com/jimmie-potts/agent-device-hub/issues/835)). Every
earlier profile rejects each addition. The additions:

- **Attributes:** `http.route`, the template of the gateway route a refused
  request asked for, such as `/api/v2/families/{family}` or an old Hub route
  such as `/api/controllers/v1/{device}/snapshot`, at most 256 characters of a
  path's own characters and never a query, a URL or a path's values; and
  `http.request.method`, its HTTP method, one of `GET`, `HEAD`, `POST`, `PUT`,
  `DELETE`, `PATCH`, `OPTIONS` or `_OTHER`. Both keep their OpenTelemetry
  names. `runtime.edge.refused` carries them, with `bunny.route` `other`, for a
  gateway route; a request to an old Hub route is how the retirement story
  finds a caller left on a 1.x route ([#839](https://github.com/jimmie-potts/agent-device-hub/issues/839)).
- **The credentials reload,** `runtime.edge.reloaded`, under `bunny.runtime`:
  INFO with `bunny.outcome` `succeeded` and `bunny.grant_count`, or ERROR with
  `failed`, `error.type` and the refusal's `error.code`, once per reload.

## Costly saves (profile 1.5)

Profile 1.5 is profile 1.4 plus a store's warning that its saves are getting
costly ([#976](https://github.com/jimmie-potts/agent-device-hub/issues/976)).
Every earlier profile rejects each addition. The additions:

- **Module events:** `storage.cost.high`, at WARN, as a store's state block
  passes its size limit or one save passes its time limit, once per run of the
  condition, and `storage.cost.normal`, at INFO, once a save is back within it.
- **Attributes:** `bunny.state.bytes`, the size in bytes of the state a save
  wrote, a nonnegative safe integer, and `bunny.save.duration_ms`, the time
  one save took, in milliseconds, bounded to one day like the other durations.
  A record carries one of them, and never the state's content.

Profile 1.5 adds no span name. The runtime's core is the one producer: its
store records these with `bunny.operation` `storage` (see the runtime's
[Agent-session core](../apps/runtime/README.md#agent-session-core)).

## Assistant execution (profile 1.6)

Profile 1.6 adds module events `assistant.run.started`, `assistant.run.settled`
and `assistant.call.settled`, and spans `bunny.assistant.run`,
`bunny.assistant.model` and `bunny.assistant.tool`. They carry registered
`bunny.assistant.task_id`, `bunny.assistant.run_id` and, for a call,
`bunny.assistant.effect_id`: 1–128 ASCII letters, digits or hyphens. Event bodies
are fixed catalog strings. Existing outcome/error fields describe partial,
succeeded, cancelled, failed or uncertain work; no conversation text or raw
exception is admitted. Earlier profiles refuse this added vocabulary.

## Art provider call (profile 1.8)

Profile 1.8 is profile 1.7 plus one span name, `bunny.art.call`, which the art
module records around each call to an image or text provider
([#680](https://github.com/jimmie-potts/agent-device-hub/issues/680)). The span
carries `bunny.operation` `media` and `bunny.request.id`. It adds no event or
attribute. Prompts, responses and keys stay out of the span and of the call's
`operation.completed` or `operation.failed` record, whose registry code and
`bunny.outcome` keep failed and uncertain calls distinct. A host on an earlier
profile records no such span.

## Private exception context (profile 1.7)

Profile 1.7 is profile 1.6 plus the filtered exception text of the runtime's
fault records and the runtime's telemetry-loss summary
([#777](https://github.com/jimmie-potts/agent-device-hub/issues/777),
[#813](https://github.com/jimmie-potts/agent-device-hub/issues/813)). The owner
selected this change to the private-diagnostics boundary on 2026-10-30
([ADR 0012](decisions/0012-bunny-event-platform.md#amendments)). Error bodies,
health, history, proof and span names keep their registry codes and fixed text;
only a diagnostic record changes, and only on the private path.

- **Attributes:** `exception.message` (1 to 1,024 characters),
  `exception.stacktrace` (1 to 4,096 characters), `bunny.exception.redacted_count`
  (a nonnegative safe integer) and `bunny.exception.truncated` (a boolean). They
  are admitted only under `bunny.runtime` and `bunny.module`, on any event of
  those scopes (the producer decides which records carry them), and only
  together: a text needs both counts, and the counts need at least one text. The
  producer also bounds each text to the same number of serialized (JSON-escaped)
  UTF-8 bytes, so a fault record stays within 8 KiB, and writes the record
  without the four fields if the contract still refuses it. Every earlier profile
  refuses each of them, and the raw `error.stack` field stays refused.
- **Source:** one serializer, the SDK's `exceptionFields`
  (`packages/sdk/src/exception.ts`), reads an `Error`'s own `message` and the
  stack V8 itself formats, through their property descriptors. An accessor is
  read only when it is V8's own shared stack accessor, compared by identity: a
  getter a value or its class supplies, bound or not, never runs; a cause, an
  `errors` list or another member is never read; a value that is not an `Error`
  yields nothing. A process-wide `Error.prepareStackTrace` still shapes what V8
  returns. It removes control characters; replaces each secret the runtime's
  modules have read, authorization and API-key values, a URL's user information,
  credential-named parameters, fields and members (`name=value`, `name: value`,
  quoted values, JSON members), well-known key shapes (API keys, personal access
  tokens, cloud keys, JWTs, this repository's `tok_` tokens) and long opaque
  tokens with `[redacted]`; replaces a JSON-shaped block or quoted string longer
  than 128 characters, on one line or across lines, which may be a request body,
  a prompt or a transcript, with `[omitted]`; counts the replacements in
  `bunny.exception.redacted_count`; and cuts each text to its limit, a stack
  between its frames, setting `bunny.exception.truncated`. It reads at most four
  times each limit of the raw text and every step is linear in that prefix, so a
  message of any size costs a bounded amount of time. Detection has limits: a
  credential in a shape no rule knows, such as a short opaque token or a
  digits-only secret, survives unless a module registered it, and the names a
  library's prose also uses (`key`, `auth`, `signature`, `sig`, `response`) are
  replaced only as `name=value` or with a quoted value, so `unexpected server
  response: 502` keeps its status. A registered secret is replaced in the whole
  raw text before the prefix is read. A payload whose closing bracket or quote
  lies beyond the scanner's four-kilobyte window, or that never closes, is
  omitted from its opening to the end of the message, so a member before the
  opening stays; no payload runs into a stack frame: a payload in a stack's
  header ends with the header, so a lone quote or bracket in a message
  (`Unexpected token " in JSON`) keeps every frame while a frame-like line
  inside a quoted body stays part of the body, and a payload in a frame ends
  with that frame; a message has no such bound, and neither has a stack whose
  header cannot be matched to its message (a module-written stack without its
  message or with another, a message that is only a prefix of the header, or an
  error name over 128 characters), so a payload such a header leaves open takes
  its frames with it, while a module-written message that is a prefix of its
  header ending exactly where a frame-like line begins bounds the header there;
  an
  unquoted member name with its colon, as Node inspects an object, opens a
  block like JSON; and a quote that follows a letter or digit, as in a
  contraction, opens nothing. Control and format characters are removed before
  a module's registered secrets are replaced. Useful context can go too: a quoted path of 128 characters or
  more and a 40-hexadecimal commit hash outside a path become `[omitted]` and
  `[redacted]`. A text that still holds a registered secret is left out of the
  record whole, with its counts; the record keeps its type and code. A module
  that writes `exception.message` or `exception.stacktrace` into its own record
  goes through the same filters, bounds and secret replacement in the runtime's
  log writer, so neither path admits raw text.
- **Where the runtime writes them:** its fault records, `runtime.module.failed`,
  `runtime.module.refused` with an error, `runtime.handler.failed`,
  `runtime.module.stop-failed`, `runtime.module.error-after-stop` and
  `runtime.failed`, through `faultFields` in `apps/runtime/src/log.ts`, with
  `error.type` and `error.code` as before. A module may add `exceptionFields` to
  its own `operation.failed`. Decision and refusal records carry the type and
  code only, as before.
- **Destination:** the private diagnostic path only: the runtime's stderr journal
  and the OTLP export to the Mac-local collector (#813). Projecting a 1.7 record
  to an earlier profile removes the four fields and keeps the rest, so an older
  consumer sees the fault with its type, code and correlation and none of the
  text. Publication uses synthetic fixtures.
- **Telemetry loss:** profile 1.7 admits `telemetry.dropped` under
  `bunny.runtime`, with `bunny.telemetry.dropped_count` and
  `bunny.telemetry.failure_count`, for the runtime's bounded summary of the
  records and spans its export lost (#813). A hub host's `telemetry.dropped`
  under its own scopes is unchanged.

Profile 1.7 adds no span name.

The companions producer ends run spans at human waits and shutdown and links
later activations to the prior run. Calls are children of the active run. It
uses the SDK and host adapter; a diagnostic failure cannot decide task success.
There is no LangSmith or second content exporter.

This source revision writes runtime records and spans at profile 1.13. Source
fixtures and disposable runs do not establish installed adoption.

## Nanoleaf HTTP read timing (profile 1.10)

The Nanoleaf module reports elapsed monotonic time on three existing local HTTP
read paths. `bunny.nanoleaf.read.source` identifies the status `sampler`, the
`music-admission` base read or a `music-session` read, including its entry
guard, playing check and restoration guard. `bunny.nanoleaf.read.end` names
the branch that settled the link. `reply` means the transport fulfilled.
`http-error` means a non-2xx response, which still reached the device.
`transport-deadline` names the Node client's own timer,
`transport-rejection` any other rejection, and `link-deadline` the link's
timer. `bunny.timeout_ms` is the link's configured deadline. These labels
describe local observations. A link deadline does not identify why the
response was late or missing.

One module timer runs every 100 ms while monitored reads are active. It tracks
up to 16 concurrent reads and stops when none remain. The timer does bounded
work per callback. An excess read follows the same request path without timing.
`bunny.nanoleaf.probe.sample_count` counts callbacks during the read.
`bunny.lag.duration_ms` is the largest observed callback lateness during
the read and is omitted when the count is zero. If an overdue probe is still
pending at settlement, `bunny.nanoleaf.probe.pending_ms` records a separate
lower bound. Both begin counting at the later of the probe's due time and the
read's start. A timer measures local scheduling delay on the runtime thread.
It cannot observe a stall that falls between samples or separate controller,
network and local processing time.

For each device and source, `nanoleaf.http.read.failed` marks the first
failure at WARN, `nanoleaf.http.read.summary` marks continued failure at DEBUG
at most once a minute, and `nanoleaf.http.read.recovered` marks the next
successful read at INFO. A summary carries the latest failed read's timing
and recovery carries the reply's timing. Both also carry the whole failure
run's attempt count and positive counts for each terminal branch observed.
The registered `bunny.nanoleaf.failure.*_count` fields count `http_error`,
`transport_deadline`, `transport_rejection` and `link_deadline` separately.
Each count saturates independently. The optional
`bunny.nanoleaf.failure.probe_max_observed_ms` and
`bunny.nanoleaf.failure.probe_max_pending_ms` are separate maxima across
failed reads in that run, each omitted when it has no evidence. They cannot
attribute a delay to a particular request or branch. Recovery retains those
counts and maxima even when the default log filter omits a DEBUG summary.
`nanoleaf.http.read.sampled` records a successful baseline at
DEBUG at most once a minute when there is no failure run. A stopped read
emits no record. Filters and bounded queues can omit evidence.

Records use the existing private local sink and configured owned exporter.
They carry a neutral device ID, fixed labels, counts and durations. They
exclude addresses, tokens, paths, payloads, audio and exception text. Earlier
profiles reject the timing events. Strict readers need support for the producer's profile or an
explicit projection of compatible records to their supported profile. A
Nanoleaf timing event itself cannot project below profile 1.10.

## Nanoleaf read rejection classification (profile 1.11)

A generic transport rejection carries `bunny.nanoleaf.rejection.stage` and
`bunny.nanoleaf.rejection.category` when the producer classifies it. Valid pairs
are listed below.

| Stage | Categories |
| --- | --- |
| `setup` | `invalid-input`, `other` |
| `request` | `http-protocol`, `timeout`, `connection-refused`, `connection-reset`, `host-unreachable`, `network-unreachable`, `other` |
| `response-body` | `interrupted`, `other` |
| `decode` | `invalid-json`, `other` |
| `unknown` | `other` |

A request category describes the code received through the local Node callback.
Exact handler codes are `HPE_INVALID_CONSTANT` and `HPE_INVALID_HEADER_TOKEN`
for HTTP protocol, `ETIMEDOUT` for timeout, `ECONNREFUSED` and `ECONNRESET`
for connection refusal and reset, and `EHOSTUNREACH` and `ENETUNREACH` for
host and network unreachable. In the response body handler, `ECONNRESET`
means interrupted. Other codes use `other`.
It does not identify the peer, device, network cause or whether the device
received the request. The request callback's timeout category is separate from
the adapter's own exchange timer. An adapter that supplies no per-call
classification reports `unknown` and `other`. Records exclude raw errors, codes,
addresses, URLs, credentials and content.

Summaries and recoveries can carry up to 14 positive counters, each named
`bunny.nanoleaf.rejection.count.<stage>.<category>`. They count the preceding
whole run for the same device and source, saturate independently and omit
unseen classes. Recovery's successful read does not itself have a rejection
stage. Existing timing, availability and deadlines stay independent.

On explicit projection to 1.10, the helpers first validate the source record,
then remove the optional 1.11 classification and counters. Target validation
keeps the original timing and rejects this event below profile 1.10.

## Music capture freshness checkpoints (profile 1.12)

The foreground Music producer writes bounded `music.capture.producer.checkpoint`
records to its existing stderr. Its service is `music-producer`, its scope is
`bunny.music-producer`, and its service version is `unknown` because this CLI
does not load build version metadata. This local operator CLI identifies its
records with deployment environment `production`. The runtime writes
`music.capture.freshness` as module `core` and `nanoleaf.music.input.lost`
as module `nanoleaf` through its existing diagnostic sinks. These are separate observations joined by the
existing validated v4 capture generation and source feature sequence.

- Producer stage sequences distinguish a dequeued, attempted or acknowledged
  feature. Idle time is time since the last observed stage on the producer's
  own monotonic clock. Source age is the age of the source window at dequeue
  or attempt using the qualified same-host clock. Acknowledgment is settlement
  of the publish call. It does not establish receipt by the runtime or a device.
- Loss observations describe a locally quiet dequeue, an already expired
  dequeued window, an overdue outstanding publish, or timestamp rejection at
  dequeue or publication. The publication state and simultaneous-condition
  flags provide independent evidence when multiple conditions hold. The
  observation time is when the producer noticed the condition.
- Core freshness records identify expiry of the last accepted feature and a
  later accepted feature. A fresh replacement arriving late can reveal the
  expired interval before the scheduler's expiry callback executes.
- The worker reports its first local retirement cause when a playing session
  ends for source loss, with its last accepted sequence and local idle time if
  observed. Existing subscription-drop diagnostics supply separate overflow
  evidence. Core recovery does not reopen a retired worker input.

Producer and core emit one immediate loss and optional recovery per 60-second
window. Further losses coalesce in a saturating count and preserve the most
recent loss snapshot. A trailing summary or termination flush retains the
incident-time stage ages and sequence. Any terminal checkpoint reports current
stage values separately. A backed-up producer stderr drops checkpoints rather
than waiting, and the next record reports the skipped count if the sink
recovers. A permanently closed sink cannot report what it lost.

These records carry no media or measured feature values, addresses, endpoint or
request identifiers, credentials, or exception text. The diagnostic observer
does not change admission, deadlines, restoration, retries or restart behavior.
Do not subtract monotonic readings across processes. Missing records do not
establish continuous input. Older profiles refuse these events. Previously
supported records retain their existing projection rules, and the legacy
producer default remains 1.1.

## Hourly history warning (profile 1.9)

Profile 1.9 adds `history.entity.noisy` under `bunny.module` for the core.
The SDK assigns WARN. The required attributes are `bunny.module=core`,
`bunny.provenance=source`, the writer's `bunny.participant`, and:

- `bunny.history.family`, a registered family token of at most 128 characters.
- `bunny.history.entity_id`, the designated neutral machine ID of at most
  128 ASCII characters. The producer checks its provenance before recording it.
- `bunny.history.row_count` and `bunny.history.row_threshold`, positive safe
  integers, and `bunny.history.hour_start_at_ms`, the UTC start of the
  counted hour in milliseconds.

The alarm uses a configured routing ID for a device or its qualified view,
a fixed ID for a singleton, a protocol-derived entity ID, or a
contract-designated catalog UUID. A catalog UUID can be caller-assigned,
as with a Pixoo playlist. The warning carries no labels, endpoint addresses,
raw subject fallback or record payload. The event's metadata is searchable
on the existing private diagnostic path. Earlier profiles reject the event
and new attributes.
Profile 1.13 adds [Wemo power failure details](#wemo-power-failure-details-profile-113).
The default producer profile remains 1.1.

## Traces and context

Use registered short spans: `bunny.command.request`, `bunny.command.queue`,
`bunny.command.execute`, `bunny.lifecycle.observe`, `bunny.feed.read`,
`bunny.process.start`, `bunny.helper.run`, and from profile 1.3
`bunny.outcome.publish` and `bunny.device.call`. Names never contain IDs or
content. Use the same approved resource/scope/attribute dictionary for spans. The
host owns the OTel SDK, ID generation, sampling and exporter, or its bounded
local span sink; the shared library starts none. Host adapters must filter
SDK-generated attributes/events too: default HTTP instrumentation and exception
recording can otherwise bypass this policy.

A request span ends when the response/admission decision is complete. Queue and
execution spans describe their own bounded work. Carry context explicitly only
through owned handoffs; use span links for deferred work and lifecycle
observations. If context is absent, preserve the ticket and emit an untraced
record or a new root; never fabricate a parent. Long-running workers create
per-operation spans. SSE/feed connections use bounded read/delivery spans and
new reconnect attempts, not a session-long span. Async context is scoped and
restored on completion or exception. Python threads/processes and persistent
queues need explicit capture/restore; a ContextVar alone does not cross them.

Accept version-00 W3C traceparent only after authentication and boundary ownership
checks; malformed/absent input is ignored. Context is metadata, never permission
or admission authority. Reserved flag bits are preserved as metadata; the OTel
SDK decides sampling from the sampled bit. No context crosses vendor/device
boundaries by default. Do not add fields to closed controller/lifecycle wire
envelopes. Use qualified transport metadata or owned queue sidecars, separately
versioned if necessary. Receiver observations remain distinct from source logs.

## Ingestion and queries

One host-owned path per signal: canonical Pino/Python records are converted to
OTLP logs; host OTel SDK spans go to OTLP traces, to the host's bounded local span
sink, or to both. Both signals reach the configured local collector when there is
one. A local span sink receives the same projected OTLP span through the same
bounded queue, so tracing needs no collector. Canonical stderr may also serve local diagnostics, but do not scrape
it into the same backend when OTLP logs are enabled: that duplicates records.
Browser producers send approved bounded records to their authenticated same-origin
backend, which validates them before export. Browsers hold no exporter credentials.
Hooks remain silent; receiving owners emit observations on a separate channel.
Machine-readable stdout, domain journals and transport-proof receipts keep their
existing contracts and retention.

The B.U.N.N.Y. runtime exports this way (#813): its configuration file's
`diagnostics.export.collector` names an owned Collector origin, numeric loopback
or Docker Desktop's `host.docker.internal`, and the runtime's log writer feeds
each record it lets through to the host adapter's OTLP log pipeline after the
stderr journal, while the same adapter exports the spans it records. The
adapter's own severity filter is set below every level, since the runtime's
floors already apply. The export is never acknowledged to the work that wrote
the record; its bounded queue counts drops and failures, the runtime writes a
`telemetry.dropped` summary at most once a minute while the loss grows, and
`runtime.stopped`, the journal's last word after the final flush, carries the
totals; the export ends before it. The journal itself is not scraped.

Map OTLP logs to Loki and traces to Tempo in the pilot. Loki stream labels are
limited to namespace, service name and environment. Keep version, instance ID,
trace/span IDs, tickets and request IDs as searchable structured metadata, not
stream or metric labels. Preserve `bunny.*` attribute names/types through the
collector's configured mapping. Grafana log-to-trace links use `trace_id` to open
the corresponding Tempo trace. Queries select service, event, trace ID, ticket
and outcome fields; never parse `body`. The executable query fixture demonstrates
these joins across both languages/profiles. Actual backend mapping, ingestion,
queries and duplicate detection must be qualified by the pilot.

## Bounded behavior and compatibility

Executable hosts default to INFO-and-above local diagnostics. Libraries default
to no-op; hooks remain silent. Tracing/export require explicit enablement. Pilot
sampling is 100%; later enabled tracing defaults to 10% head sampling. No exporter,
listener, file, worker or network request starts merely by importing this artifact.
Python definitions load lazily on first use.

Each signal has at most 1,024 records or 4 MiB queued, whichever fills first;
active output remains counted. Drop newest. Keep bounded safe counters for
accepted, dropped, failed, queued and bytes; never recursively emit a failure
into the failing sink. Counters saturate at JavaScript's maximum safe integer.
Shutdown telemetry flush is at most one second, then pending work is dropped.
An in-flight host callback may retain one bounded record until it returns; hosts
must bound/cancel transport work independently. Never retry/spool device commands,
change authentication/queues or propagate telemetry failure into domain behavior.
No domain journal retention change is included. Pilot storage is bounded and
removed after evidence capture; only synthetic evidence is retained.

Closed profiles require explicit projections. Profile 1.0 rejects queue depth;
projecting 1.1 to 1.0 removes it while preserving all common fields. Unsupported
versions fail closed for diagnostics and fail open for product behavior. New
optional fields/catalog extensions require a new profile and fixtures, not silent
export. Required/type/meaning changes require a breaking profile and migration
plan. Artifact semver, profile version and OTel conventions are independently
pinned. No producer auto-upgrades, and published artifact bytes are immutable.

Budget review is required after queue drops, resource-cap failures, material
component/event-volume growth or runtime/host changes. Revised budgets need a
recorded rationale and fresh reviewed measurements. Never retroactively turn a
failed pilot into a pass by changing its thresholds.

## Adoption boundary

The following are source inventory boundaries, all **not yet adopted** by this
contract delivery. Ownership means source responsibility, not installation.

| Repository owner | Components and planned seam |
| --- | --- |
| Hub | Hub HTTP/MCP host and command routes: authenticated request metadata, admission/queue/execution records; preserve ready-line stdout. |
| Hub | Contracts, MCP, agent-state/status/lifecycle libraries: injected no-op emitter, host resource, no exporter. |
| Hub | Local-controller host, Tidbyt/LIFX runners: host sinks and queue context; vendor/LAN calls suppress tracing headers. |
| Hub | Dashboard/browser: registered operation/error metadata through authenticated bounded backend route; no visible UI change. |
| Hub | Provider/hook receiver: receiver observations; hooks remain bounded, silent and fail-open. |
| Hub | Setup, app verification, host routing, performance/compatibility and delivery/maintenance helpers: separate operational channel; preserve machine receipts/IPC. Retired tools remain retired. |
| Pixoo | Fastify backend, controller queues, playback/automation/media/storage: host identity, bounded sink and explicit context. |
| Pixoo | Web UI and simulator: authenticated browser relay; preserve exact simulator readiness banner and transport-guard proof format. |
| Pixoo | Detached media worker and operational helpers: explicit bounded IPC/context and owned sink; preserve worker resource bounds and result formats. |
| Nanoleaf | Python controller, CLI/MCP, detached worker and SQLite queue: explicit context/links across process boundaries and a bounded sink despite discarded stdout/stderr. |
| Nanoleaf | Wall server/browser: authenticated same-origin rate-limited relay preserving CSP/token checks; no visible UI change. |
| Nanoleaf | Copied runtime/bridge vendor layouts and helper tools: immutable artifact receipt in each packaging boundary; preserve helper output. |

Profile 1.2 adopts the B.U.N.N.Y. runtime in source: its own records and its
modules' are contract records on stderr. Profile 1.3 adds its decision records,
and the runtime records its spans to a bounded local span sink, with no exporter
(#949). A disposable verification run points that sink at a bounded, private file in
the run's state directory, and the run's query reads that file and the journal's
records for one request ID or trace, validates each against this contract before
it shows any, and reports a missing record as missing, never as proof that nothing
happened (#950). Its answer, its limits and every gap it names are in
[Follow one request](../apps/runtime/verify/README.md#follow-one-request). Profile 1.4 adds its gateway's route and
credentials reload (#835), and profile 1.5 its core's costly saves (#976). The runtime and its journal intake are
installed at the cutover
([#840](https://github.com/jimmie-potts/agent-device-hub/issues/840)). The
runtime exports its records and spans over OTLP to an owned Collector when its
configuration names one, and the Mac-local Grafana, Loki and Tempo stack that
receives them is owned by
[#813](https://github.com/jimmie-potts/agent-device-hub/issues/813) with its
[operating procedure](bunny-container.md#diagnostics-stack); that issue records
the installed evidence, and this document claims no ingestion a source test
did not show.

Generated static documentation/media artifacts emit no runtime diagnostics. Maintained
helper processes may emit operational metadata on a separate channel; raw compiler,
subprocess and third-party tool output is not automatically captured or exported.
Retired automation remains retired and is not an adoption target.

External devices, firmware and third-party services are observed only at owned
boundaries. No internal coverage is claimed. Pilot findings must refine adoption
seams and validation before source adoption; issue trackers own delivery sequence,
dependencies and current status. Contract completion alone is not system coverage.

## References

This profile follows the [OTel log data model](https://opentelemetry.io/docs/specs/otel/logs/data-model/),
[resource conventions](https://opentelemetry.io/docs/specs/semconv/resource/),
[non-OTLP context mapping](https://opentelemetry.io/docs/specs/otel/compatibility/logging_trace_context/)
and [W3C Trace Context](https://www.w3.org/TR/trace-context/).

## Wemo power failure details (profile 1.13)

On a failed Wemo power attempt, the owner emits one error span named
`bunny.device.failure` as a child of the existing `bunny.device.call` span.
The parent retains the existing device and operation correlation. Successful
power attempts, background reads, and hold release emit no failure span.

| Attribute | Values |
| --- | --- |
| `bunny.device.failure.phase` | `setup`, `metadata`, `final-guard`, `power-request`, `power-response`, `owner` |
| `bunny.device.failure.reason` | `identity-mismatch`, `http-status`, `transport-io`, `response-closed`, `invalid-response`, `soap-fault`, `missing-state`, `mismatched-state`, `guard-refused`, `deadline`, `cancelled`, `unknown` |
| `bunny.device.failure.http_status` | Integer 100–599, excluding 200, and present only for `http-status` |

A request error before response headers is `transport-io`. A response stream
interrupted by the peer after headers is `response-closed`. A response the local
transport stops at its byte limit is `invalid-response`, as is incomplete
metadata when no identity comparison can be made. A SOAP Fault is classified only
when the response passes the existing HTTP and XML checks. If the owner
deadline or cancellation settles the attempt first, the phase is `owner`.
The fields contain no payload, address, exception text or new identifiers.
They're private diagnostic evidence. A missing reply still leaves the effect
uncertain even if a separately recorded observation shows the requested state.
