# B.U.N.N.Y. observability contract

See [Verification checks](TESTING.md) for the canonical detailed procedures.

This private artifact defines canonical diagnostics for TypeScript, Python and
browser producers. Imports do not start an exporter or instrument a component.
Read `CONTRACT.md` in the archive (source: `docs/observability-contract.md`)
before integrating it. Source tests
prove the contract; they do not prove ingestion, installation or device behavior.

Node 24 consumers import the pure API from `@jimmie-potts/bunny-observability`
and the explicit Pino/context adapter from `@jimmie-potts/bunny-observability/node`.
Browser applications bundle only the pure entrypoint. Validation is compiled at
build time and works without `unsafe-eval`. Python 3.14 consumers add the
artifact's `python` directory to their module path and install the pinned
`requirements-contracts.txt` in their own environment.

Artifact 1.13.0 holds profiles 1.0 to 1.13. Profile 1.2 registers the
B.U.N.N.Y. runtime: the `runtime` service, its `bunny.runtime` and
`bunny.module` scopes, their events and attributes (see "The runtime's records"
in `CONTRACT.md`). Profile 1.3 adds the runtime's decision records, the outbox's
and a device's module records, three attributes and two span names (see
"Decision records and spans"). The catalog's `additions` lists what each profile
adds, span names included, and `scope_rules` lists the service and events each
runtime scope allows. A span's name must belong to its metadata's profile: the
host adapter and the Python helper record no `bunny.device.call` or
`bunny.outcome.publish` span at profile 1.2 or earlier. Profile 1.4 adds the
runtime gateway's `http.route` and `http.request.method` and its
`runtime.edge.reloaded` record (see "The gateway's records"). Profile 1.5 adds
a store's `storage.cost.high` and `storage.cost.normal` module records, with
`bunny.state.bytes` and `bunny.save.duration_ms` (see "Costly saves"). Producers
still default to profile 1.1; a producer of profile 1.2 to 1.13 sets
`schema_version` itself. Profile 1.6 adds assistant run/call events,
run/model/tool spans and bounded task/run/effect identifiers. These records
contain no conversation text and use the existing host adapter. Profile 1.7
adds the runtime's filtered exception fields, `exception.message`,
`exception.stacktrace`, `bunny.exception.redacted_count` and
`bunny.exception.truncated`, admitted together under the runtime's two scopes,
and `telemetry.dropped` under `bunny.runtime` (see "Private exception context");
`projectRecord` / `project_record` removes the four fields for an earlier profile. Profile 1.9 adds the core's hourly history warning and its registered metadata. Profile 1.10 adds Nanoleaf HTTP read timing. Profile 1.11 adds fixed rejection classes and whole-run counts, which explicit projection to 1.10 omits after validating the source. Profile 1.12 adds bounded Music capture checkpoints for the foreground producer, runtime and Nanoleaf worker. Older profiles refuse these events. Profile 1.13 registers the Wemo power failure child span and its bounded classification fields.

`createRecord` / `create_record` selects registered fields before serialization,
keeping only the attributes the record's own profile registers.
`validateRecord` / `validate_record` strictly rejects unknown fields.
`toOtlp` / `to_otlp` converts a valid record to an OTLP JSON logs request.
`projectRecord` / `project_record` explicitly targets a supported schema profile;
a record that uses a later profile's vocabulary fails the projection. Python's
helpers validate and convert 1.2 records but project only to 1.0 and 1.1.
Invalid input returns a fixed failure code or no output; never log rejected input.
Both languages expose a no-op emitter. Executable hosts explicitly create a sink;
libraries accept an injected emitter and default to no-op.

`createPinoEmitter(callback)` and Python `BoundedEmitter(callback)` accept canonical
records, apply the INFO minimum, bound their output queue and drop newest when
full. Call `close()` at shutdown (await it in Node). The callback receives one
canonical NDJSON line. It must be a bounded transport, not a device command.
Python uses one daemon thread per explicitly constructed emitter. Node callbacks
must return promptly; asynchronous transport work returns a promise. Neither
adapter can cancel arbitrary host callback code. Hosts own transport cancellation
and must not create repeated emitters to escape a stalled sink.

`DiagnosticContext` stores only validated IDs and flags. Capture explicitly at
owned queue boundaries and restore around each work item. Python context does
not cross threads or processes automatically. Authenticate and establish boundary
ownership before `parseTraceparent` / `parse_traceparent`; absent or malformed
context creates no parent. `traceHeaders` / `trace_headers` emits only qualified
`traceparent`, never baggage or tracestate.

## Immutable distribution

Build from the reviewed source revision with `npm run package:observability`.
The archive and `.sha256` sidecar are written under `artifacts/`. The archive
contains a manifest hashing every contract/helper/fixture file. Publish the
versioned archive once using the repository's private release convention; never
replace bytes under an existing version. Record the release URL, source revision,
archive SHA-256 and manifest SHA-256 in the consumer's dependency receipt.

Before extraction or installation, verify the archive SHA-256 against that
reviewed receipt. A downloaded sidecar alone is not an independent trust anchor.
Then verify manifest file hashes. Install Node consumers from that exact archive
with scripts disabled; preserve the package lock. Python copied consumers must
preserve the artifact layout (`python/` beside `src/`) and the receipt. Do not copy
only the Python module. No public registry publication is required.

`npm run test:observability:package` builds the archive twice, compares bytes,
installs it in an isolated consumer, checks hashes, and runs Node/Python/query
checks against the installed bytes. Browser verification has its own command,
`npm run test:observability:browser`; the package test also bundles the installed
pure entrypoint to verify it has no Node-only dependencies.

## Explicit host runtime (since artifact 1.1.0)

Node hosts import `createHostDiagnostics` from `@jimmie-potts/bunny-observability/host`.
Pass `enabled: true`, a contract-valid `resource`, a bounded `localSink` (stderr
by default), and optionally `collectorOrigin`, `tracing: true` and `samplingRatio`
(default 0.1). Tracing needs a Collector, a `localSpanSink` or both (since
artifact 1.3.0): the local span sink receives each recorded span as the projected
OTLP document, through the span pipeline's bounded queue, before any export, and
its failures are counted. `globalContext: false` installs no process context
manager, so spans take explicit parents and several hosts can record spans in one
process; `run` then parents an operation only through its explicit `traceparent`.
`schemaVersion` names the profile of the host's records and of its spans'
metadata, such as `1.3` for the runtime's resource; it defaults to the producer
default. Call `event` for registered lifecycle records, `run` around an
owned operation, or inject `emit`/`tracerFor` into an existing adapter. The
operation specifies registered `scope`, `operation` and optionally `spanName`,
allowlisted attributes and a trusted result-to-outcome mapping. It invokes the
action once and preserves its return/error. `root: true` isolates an entrypoint;
an incoming traceparent is adopted only with both authenticated and owned flags.
One enabled tracing runtime with the default `globalContext` owns the process
context manager. Await `shutdown` after domain work quiesces. Exporters never
initialize from ambient OTel settings.

Python hosts install this artifact's pinned `requirements-host.txt` in addition
to its contract requirements, then explicitly construct
`bunny_observability.host.HostDiagnostics` with equivalent snake_case options.
The local span sink, `globalContext` and `schemaVersion` are Node-only: no Python
producer records runtime spans.
`with host.operation(scope, operation): ...` records a bounded operation. Capture
with `capture_context()` and restore inside `with host.run_context(captured)` at
an owned thread/queue handoff. A persisted process without context begins a new
trace and may carry its allowlisted ticket; it must not invent a parent. Call
`close()` at quiescence. Detached workers supply an owned `local_sink` or use the
explicit owned Collector origin, a numeric loopback address or Docker Desktop's `host.docker.internal` (Hub #813); this package installs no service or log store.

Both runtimes keep the original queue/record limits, use one log ingestion path,
and expose safe counts. Local sinks must return promptly (Node may return a
promise); shutdown cancels owned transports but cannot interrupt arbitrary host
callback code. Python queue workers are daemon threads. Slow or absent collection
never retries a domain command. Manual tracing sends no context to device/vendor
endpoints. The host runtime adds no schema version, and the OTel semantic-convention pin is unchanged.
