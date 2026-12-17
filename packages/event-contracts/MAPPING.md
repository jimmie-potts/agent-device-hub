# 1.x to 2.0 field mapping

This table shows where each field of today's 1.x formats lands in the profile 2.0
core families ([Hub #842](https://github.com/jimmie-potts/agent-device-hub/issues/842))
and device families ([Hub #918](https://github.com/jimmie-potts/agent-device-hub/issues/918)).
Nothing converts 1.x messages at runtime: 1.x retires at the cutover
([#840](https://github.com/jimmie-potts/agent-device-hub/issues/840)). The
runtime's owners publish 2.0 directly, and the cutover migrates stored data with
these rules.

A field lands in one of these places:
- a field of a 2.0 family, written as `family /path`;
- an envelope attribute;
- a payload the profile owns (reply, outcome, removal, sync);
- a value consumers derive;
- the owner's own store, where it is never published;
- nowhere. A field with **no 2.0 home** has a recorded disposition. The coordinator
  decided those of #842 on 2026-10-06; #918 set those of the controller snapshot
  and the general commands.

`tests/mapping.test.mjs` checks that every field path of the 1.x schemas appears
in the first column below. It also converts the 1.x fixture corpora and a real
agent-state owner's expiry and retirement through these rules, then validates the
results. For the controller contract it walks the snapshot, its capabilities, the
request and each kind of the general command union, and fails on any field this
table does not name.

Three conventions apply throughout:
- Event kinds become kebab-case: `attention.approval` becomes `attention-approval`.
- Known ordering `{epoch, sequence}` gains `authority`, which is the producing
  `identity.sourceId`. A lifecycle sequence is meaningful only within its source.
- A session entity's `id` and envelope `subject` are `sessionEntityId(identity)`,
  the SHA-256 of the identity with sorted keys.

## Agent-state session record

The sources are the snapshot session record (snapshot 1.0 to 1.3) and the durable
2.1 stored session. The 2.0 home is `session/2.0`, published as
`org.bunny.session.updated`.

The runtime's qualified explicit receipt adds a separate session/2.1 output.
Its `readReceipt` records the authenticated source, observation time, exact
finished notice and closed lifecycle/2.1 receipt. It requires `read: read` and
an eligible finished root turn. This core-owned provenance is not a new field
in retained 1.x snapshots or durable agent-state exports. Records without it
continue to use the session/2.0 mapping below. Read evidence changes neither
notice acknowledgment, attention nor lifecycle freshness.

| 1.x field | 2.0 home | Notes |
| --- | --- | --- |
| `identity`, `identity.provider`, `identity.client`, `identity.hostId`, `identity.sourceId`, `identity.sessionId` | `session /identity` | Unchanged. Codex uses `cli` or `desktop`, Claude uses `code` (schema). |
| `turn`, `turn.status`, `turn.id` | `session /turn` | Unchanged tagged known ID. |
| `parent`, `parent.status`, `parent.identity` | `session /parent` | Unchanged. A known parent must have the same provider, client, host and source and a different session ID. The validator refuses cross-source parentage, as `validateSnapshot` did through the lifecycle validator. |
| `activity` | `session /activity` | `unknown`, `active`, `idle` or `interrupted`. `ended` has **no 2.0 value**: the reducer no longer produces it, and the owner settles stored `ended` records at startup. A runtime end removes the record instead. Decided by the coordinator, 2026-10-06: migrate only stores that the 3.2 owner has already settled. |
| `attention`, `attention[].id`, `attention[].kind`, `attention[].turn` | `session /attention` | Unchanged. Adding one also publishes `attention-raised`, and removing one publishes `attention-cleared` with its cause. Both carry the whole item, including the turn it was raised on. |
| `notices`, `notices[].id`, `notices[].kind`, `notices[].turn`, `notices[].acknowledgedBy` | `session /notices` | Unchanged. These are per-consumer notices, cleared by consumer policy and gone with the record. A finished turn is never a shared inbox item: its unread state stays here, on the session record (owner decision 7, 2026-10-06). The validator refuses a repeated notice ID. |
| `read` | `session /read` | Only Codex Desktop may report `read` or `unread` (schema). |
| `unavailable`, `unavailable[].dimension`, `unavailable[].reason` | `session /unavailable` | The validator refuses a repeated dimension. |
| `unavailable[].kind` | none | Always `evidence.unavailable`, so the list name carries it. Dropped. |
| `ordering`, `ordering.status`, `ordering.epoch`, `ordering.sequence` | `session /ordering` | The ordering block. Known ordering adds `authority`, which must equal `identity.sourceId`. |
| `observedAtMs`, `lastEvidenceAtMs` | `session /observedAtMs`, `/lastEvidenceAtMs` | Unchanged. |
| `observationAgeMs` | derived | This is read context, not record content: it changes every millisecond. A consumer computes `now - lastEvidenceAtMs`. Decided by the coordinator, 2026-10-06: not published; consumers derive it. |
| `freshness` | `session /freshness` | Retired in `session/3.0` (see [Session 2.x to 3.0](#session-2x-to-30)). Decided by the coordinator, 2026-10-06: the owner publishes a new revision when freshness turns `uncertain` at five minutes. In 1.x a read computed it without a new revision. `restartUncertain: true` forces `uncertain` (schema). Freshness must match the envelope `time`, as 1.x's matched `asOfMs`: `uncertain` exactly when the owner restarted since the last evidence or five minutes or more have passed (validator). An owner computes freshness at the envelope `time` of each message it sends, sync re-sends included, and when freshness has changed it bumps the revision before sending. The core (#831) publishes the record again on a timer when it turns uncertain, and brings freshness up to date before it serves a sync. |
| `restartUncertain` | `session /restartUncertain` | Retired in `session/3.0`, as the work claim's reason `restart`. From #1865 step 8, true only while running work is unconfirmed since a core start: the start marks every session whose activity is `active`, and fresh `turn-started`, `activity-observed` or `attention-resolved` evidence on the current turn, produced at or after the start, ends it. Other sessions keep their status across a restart. |
| `children`, `children.active`, `children.uncertain` | `session /children` | The owner's count. The owner republishes the parent when a child changes the count. The cross-record count check in `validateSnapshot` belongs to the owner, because one record cannot check it. |
| `generation` | `session /generation` | Required, and never after the record's `revision` (validator). Snapshot 1.0 records read as 0. |
| `label`, `labelOrigin` | `session /label` `{value, origin}` | Snapshots 1.0 and 1.1 hid agent labels, and 1.2 added `labelOrigin`. 2.0 always carries the winning label with its origin. Precedence holds: the owner never lets an agent label replace a user label, and the display order is the label, then the title, then a neutral fallback (`sessionTitle`). The label uses the lifecycle 1.1 credential check, which `setLabel` already applies. |
| `title`, `title.value`, `title.source` | `session /title` | Unchanged, with the credential check. |
| `project` | `session /project` | The display name, separate from `projectId`. |
| `projectId` | `session /projectId` | The explicit project identity. Names never merge sessions. |
| `hostSessionId` | `session /hostSessionId` | Routing metadata, never an identity. A record with a known parent never carries it (schema). 1.x kept it in owner memory only; the core (#831) keeps it with the record in its private store, so it survives a restart. |
| `retiredTurns`, `seen`, `seen[].key`, `seen[].content`, `watermarks`, `watermarks[].dimension`, `watermarks[].epoch`, `watermarks[].sequence`, `metadataObservedAtMs` | owner's store | These durable guards and watermarks stay in the core's store. No consumer reads them. |

## Session 2.x to 3.0

Since [Hub #1865](https://github.com/jimmie-potts/agent-device-hub/issues/1865)
step 9 the core publishes `session/3.0`. Since
[Hub #505](https://github.com/jimmie-potts/agent-device-hub/issues/505) it
publishes a native assistant conversation's record as `session/3.1`, which adds the
native identity and a notice `result`, and every other record as `session/3.0`.
Since [Hub #2054](https://github.com/jimmie-potts/agent-device-hub/issues/2054) a
native record that names its companions is `session/3.2`, which adds the
optional `companions` list; it has no 1.x or 2.x source.
The shared read function `readSession` reads those three versions. Nothing converts `session/2.x` records
at runtime: `session/2.0` and `2.1` stay registered for retained documents, and
a reader from an older release finds no record it accepts until it is updated.
The core builds each record from its stored session with `buildSession`
(`src/v2/session-view.ts`).

| 2.x member | 3.0 home | Notes |
| --- | --- | --- |
| `id`, `revision`, `generation`, `identity`, `parent`, `turn`, `unavailable`, `ordering`, `label`, `title`, `project`, `projectId`, `hostSessionId` | the same member | Unchanged. |
| `observedAtMs`, `lastEvidenceAtMs` | the same member | The instants of the record's last published change. A record whose meaning is unchanged publishes again once its `lastEvidenceAtMs` is at least one minute past the published one (Hub #1947), so its evidence time lags real evidence by less than a minute. |
| `activity` | `work /state` | `unknown`, `active`, `idle` or `interrupted`. |
| `freshness`, `restartUncertain` | `work /confidence`, `/reasons` | Retired. Only running work becomes unconfirmed: reason `restart` at a core start. Ambiguous or lost activity evidence adds its own reason. Silence changes no claim (Hub #1947 removed the five-minute work deadline). Its reason `deadline` stays accepted, so records and messages the release before it stored still read, and is never emitted; a reader shows the evidence age from `lastEvidenceAtMs`. |
| `attention` | `attention /items` | Unchanged items. The claim's confidence is unconfirmed while the `attention` dimension is ambiguous or lost. |
| `notices`, `read`, `readReceipt` | `outcome /notices`, `/read`, `/readReceipt` | Unchanged, with per-consumer acknowledgments. `readReceipt` was `session/2.1`'s; a record with read provenance is now an ordinary `session/3.0` record. |
| `children.active`, `children.uncertain` | `relationships /children/working`, `/unconfirmed` | A child counts as working only while its own work is active and confirmed. |
| none | `status` | The hub's status, `statusOf` of the claims: a closed class and an open detail. The validator refuses any other. |
| none | `work /evidenceAtMs`, `attention /evidenceAtMs`, `outcome /evidenceAtMs` | Each claim's evidence time, which the core gives as the record's `lastEvidenceAtMs`. |

## Agent-state snapshot

| 1.x field | 2.0 home | Notes |
| --- | --- | --- |
| `apiVersion` | envelope `dataschema` | `https://bunny.invalid/events/session/2.0`. |
| `revision` | `sync-completed /revision`, `session /revision` | The owner's revision. Each record carries the revision of its last change. |
| `asOfMs` | envelope `time` | |
| `sessions` | one `session` state event per record; `sync-completed /members` | A sync replaces the consumer's membership. Between syncs, removal events drop entities. |
| `collector` | **no 2.0 home** | Owner health. Decided by the coordinator, 2026-10-06: the runtime's module health (#830, #831), not a core family. |
| `lossCount` | **no 2.0 home** | Decided by the coordinator, 2026-10-06: the runtime's module health (#830, #831), as for `collector`. A capacity displacement still publishes its removals with reason `retired`. |

## Lifecycle observation

The source is the lifecycle envelope 1.0 to 1.2. The 2.0 home is `lifecycle/2.0`,
which a hook or the Desktop module publishes as `org.bunny.lifecycle.observed`.
Its envelope `subject` is `sessionEntityId(identity)`.

The current runtime also accepts `lifecycle/2.5` for a Claude question dialog
([Hub #823](https://github.com/jimmie-potts/agent-device-hub/issues/823)).
A `question-continuing` event with `dialog: "question"` raises a question
without a request ID. The corresponding `attention-resolved` is specific to
that dialog. The core deduplicates completions by tool-use ID on that session
and turn while the key remains in its 256-entry semantic history.
It never resolves a permission or generic question. A later completion clears
one unambiguous card on its known turn with cause `resolved`. Distinct
messages can carry identical card data, so only a matching source and
message ID prove a retry, even after an answer. If a delayed opening was
observed no later than a previous removal on that prompt, it remains
ambiguous. The owner privately keeps the latest such removal time for
up to 256 distinct prompts. A first Stop observed after the newest card,
a qualified denial or turn retirement clears this turn's card alongside the
usual approval handling. A blocked Stop can lead to a new card on the
same prompt. A repeated Stop leaves that card visible. A retained denial
blocks delayed cards for its prompt.
The core retains card provenance privately across restart and publishes only
the existing attention fields.

The Desktop observer uses `lifecycle/2.6` for a Codex goal continuation
([Hub #2312](https://github.com/jimmie-potts/agent-device-hub/issues/2312)).
The core requires the same existing root generation, a retained completion
notice for the predecessor and no conflicting turn or work evidence. Ordered
work and retired or finished targets are ineligible. A start observed since
the core started can advance the selected idle predecessor only when the
session has no pending attention. A terminal event requires the active
target to have directly replaced that predecessor, even when a prompt hook
selected the target first. It follows the existing Stop or Interrupt rules
on that turn. Identified approvals, questions and other turns' waits stay
visible. A delayed Stop can supply metadata without publishing another
finish.

For an explicit goal resume without a completed predecessor, `lifecycle/2.7`
uses the same source and root restrictions. The core accepts the start only
for an absent or unselected idle root or for work awaiting confirmation
after an identified request on the same turn. A routed request with a
known unretired turn and request ID can establish attention before the
activation reply, even after retirement. The matching start preserves it.
A conflict, prior notice or different wait prevents selection.

The core rejects fresh starts from before restart, through retirement or
outside the observer's 30-second delivery window. An overtaking SessionEnd
blocks older starts. A matching terminal can also prevent a delayed start.
The owner retains these markers privately for the delivery window under
separate keys in the existing guard table. At 128 roots or 256 closed turns
on one root, the owner refuses fresh starts in the affected scope. Further
closures extend protection through their own delivery window. Ordinary
retirements keep their own capacity and expiry. If the retirement list is
full, a start without its own guard must postdate the oldest retained receipt.

A delayed local SessionEnd cannot erase a newer resume or request. A
timestamp tie preserves the request without establishing work. An older
SessionStart or identified wait cannot recreate an ended root. The owner
compares observation times when available so late delivery of an end
does not discard newer requests. A fallback can end work
only on the same active turn and original start instant.
The 1.x mappings below remain unchanged.

| 1.x field | 2.0 home | Notes |
| --- | --- | --- |
| `apiVersion` | envelope `dataschema` | `https://bunny.invalid/events/lifecycle/2.0`. |
| `identity`, `identity.provider`, `identity.client`, `identity.hostId`, `identity.sourceId`, `identity.sessionId` | `lifecycle /identity` | Unchanged. |
| `turn`, `turn.status`, `turn.id` | `lifecycle /turn` | Unchanged. |
| `parent`, `parent.status`, `parent.identity` | `lifecycle /parent` | Unchanged, with the same refusal of cross-source parentage and a self parent as 1.x `validateEvent`. |
| `eventId` | `lifecycle /nativeEventId` | Renamed, so it is not confused with the envelope `id`. Native deduplication still hashes the identity, the turn and this ID. The envelope `id` is the hook's own retry identity: generated once and kept on retry, as `observedAtMs` is. |
| `event`, `event.kind` | `lifecycle /event/kind` | Kebab-case. |
| `event.attention` | `lifecycle /event/attention` | Required for `question-continuing`, `attention-input`, `attention-approval` and `attention-resolved`. |
| `event.consumerId`, `event.noticeId` | `notice-acknowledge /consumerId`, `/noticeId` | A `notice.acknowledged` observation becomes the `notice-acknowledge` command (#918), which a consumer sends to the core with the session's `id` as its subject; the `lifecycle` family refuses the event. The notice ID must be the SHA-256 hash the owner gives every notice. 1.x accepted any neutral ID, but one naming anything else could only ever be stale, so 2.0 refuses it. |
| `event.state` | `lifecycle /event/state` | For `read-observed`. Codex Desktop only (schema). |
| `event.dimension`, `event.reason` | `lifecycle /event/dimension`, `/event/reason` | For `evidence-unavailable`. |
| `observedAtMs`, `occurredAtMs` | `lifecycle /observedAtMs`, `/occurredAtMs` | Unchanged. |
| `ordering`, `ordering.status`, `ordering.epoch`, `ordering.sequence` | `lifecycle /ordering` | Known ordering adds `authority`, which equals `identity.sourceId`. |
| `projectId`, `project` | `lifecycle /projectId`, `/project` | Unchanged. |
| `label`, `label.origin`, `label.value` | `lifecycle /label` | Unchanged. 1.0 allowed only `user`; 2.0 allows both origins, as 1.1 does. |
| `title`, `title.value`, `title.source` | `lifecycle /title` | Unchanged. |
| `hostSessionId` | `lifecycle /hostSessionId` | Root observations only (schema). |

Hub #990 adds `metadata-observed` within this existing 2.0 family. It has no
1.x field or event to convert: `event.archived` is an optional boolean, and
`title` keeps its existing shape; at least one must be present. Identity must
be Codex Desktop, with unknown turn and ordering and unknown or top-level
parentage. Label, project, project ID, host session ID, native event ID and
occurrence instant are forbidden. The core accepts this input only from
`bunny/modules/codex-desktop`, uses archive evidence for admission and titles
for known roots, and never maps it to a 1.x lifecycle observation. Metadata
alone selects no turn and creates no activity, read or notice evidence.

Hub #2025 adds `lifecycle/2.3`, which also allows `metadata-observed` for the
native assistant source. It carries a conversation's title only, has no 1.x
equivalent and is accepted only from `bunny/modules/companions`.

Hub #2054 adds `lifecycle/2.4`, which adds an optional `companions` list to a
native lifecycle observation and never to `metadata-observed`. It has no 1.x
equivalent and is accepted only from `bunny/modules/companions`.

Hub #567 adds the separate `desktop-metadata/2.0` family, which also has no
1.x field or event to convert. It carries a host-local collector's bounded
snapshot of one Codex Desktop feed's unread IDs, archived IDs and provider
titles, published with the feed's source-bound `ingest` credential. Only the
Codex Desktop module consumes it, and the core ignores it; the module's
`metadata-observed` and read observations above remain the core's only Desktop
metadata input.

Hub #615 adds the separate `volcano-observation/2.0` family, which has no 1.x
field or event to convert. It carries one VOLCANO HYBRID snapshot from a
host-local collector, published with the feed's source-bound `ingest` credential.
Only the Volcano module consumes it, and controller 1.x kinds stay unchanged.

1.x had byte limits of its own: 8 KiB for the lifecycle envelope and 2,048 bytes
for an event the owner admits. In 2.0 only the profile's 256 KiB cap is in the
contract. The owner and the hook keep their own bounds.

What the core publishes for each accepted observation (agent-state `reducer.ts`
is the reference):

| Event kind | Session record | Occurrence |
| --- | --- | --- |
| `session-started` with a known parent (a child start), `activity-observed` | created or updated with activity `active` | none of its own. See turn selection below |
| `turn-interrupted` | interrupt the work and remove approvals without a request ID on that known turn, unless the approval has an equal or higher sequence in the same epoch. No completion notice | `attention-cleared` with cause `turn-ended` for each removed approval. No `turn-ended` occurrence |
| `session-started` without a known parent (a root start, #397) | a new root is created idle with an unknown turn, whatever turn the start carries; a known root keeps its activity and turn | none |
| `turn-started` | activity `active`; see turn selection below | none of its own; see turn selection below |
| `question-continuing`, `attention-input`, `attention-approval` | the attention item added on the observation's turn | `attention-raised`, whose `attention.turn` is the observation's turn |
| `attention-resolved` | A known ID on a known turn resolves the matching item. Codex and Claude preserve unidentified approvals. If multiple kinds match that ID on the same turn for either provider, attention becomes ambiguous and all remain. The native assistant also clears that turn's unidentified approvals. A missing ID or turn marks attention ambiguous and clears nothing. | `attention-cleared` with cause `resolved` for each removed item |
| `turn-ended` from an unordered Claude or Codex subagent stop with a consistent known parent, no child turn and no result (#1952) | The child becomes idle. Existing attention and notices stay intact. A later stop can advance the private child work time without a public change. | none |
| Other `turn-ended` | activity `idle`, a notice retained, and the turn's approvals without a request ID removed | `turn-ended`; `attention-cleared` with cause `turn-ended` for each removed approval |
| `runtime-ended` | the record and its known descendants removed | `session-ended`, then one removal per record, reason `retired` |
| `read-observed`, `evidence-unavailable` | updated | none |

Turn selection: selecting a newer known turn retires the current one. The owner
then removes every approval without a request ID raised on a retired turn, and
publishes `attention-cleared` with cause `turn-retired` for each. In that
occurrence, `turn` is the observation's turn and `attention.turn` is the retired
turn the item was raised on. The rules below follow agent-state `reducer.ts`.

An ordinary Codex or Claude `attention-resolved` observation outside the
Claude question dialog path never selects or retires a turn, even
when ordered. A decision outside the selected turn updates only its request's
watermark and leaves session ordering unchanged so an earlier turn start can
still arrive. Decisions on the selected turn retain normal ordering.
If the decision arrives first, the session starts with unknown turn and ordering.

Two other kinds never select or retire a turn:
- `read-observed` is read evidence, not a lifecycle observation.
- `runtime-ended` on a known session makes the owner retire the record before the
  reducer runs. On an unknown session it is stale.

A `notice-acknowledge` command is not an observation either. The core answers it
through agent-state's `acknowledge`, which adds the consumer to the notice's
`acknowledgedBy` and publishes the session record at a new revision, in the
command's trace, with no occurrence and no turn handling. Acknowledgments are recorded per consumer, and
each consumer's policy decides which acknowledgments clear what it shows, as today:
LIFX and Tidbyt clear a finished turn on any consumer's acknowledgment.

The core's reply (#831):

| Case | Reply |
| --- | --- |
| Recorded, or recorded before | `accepted` |
| The session or the notice is unknown | `not-found` |
| The consumer is not one the core records acknowledgments for | `invalid-request` |
| The sender's source does not end in the consumer ID, such as `bunny/modules/nanoleaf` for `pixoo` | `forbidden` |
| The core store is full | `capacity` |
| The core store failed for another reason, with nothing committed | `internal` |
| The core is stopping, or cannot take changes now | `unavailable` |

A consumer acknowledges for itself only, so one consumer cannot clear what
another shows. The acknowledgment commits before the reply, so `accepted` reports
a committed change. The session's state at its new revision is the evidence; no
outcome follows, and it is not a tracked kind.

In the rules below, an activity observation is a `session-started`,
`turn-started`, `activity-observed`, `turn-ended` or `turn-interrupted`. A root
start never selects, adopts or retires a turn (#1865 step 8).

An observation whose known turn is already retired never selects a turn, and an
activity observation on a retired turn is stale. An observation whose known
sequence is at or below the record's watermark for its dimension is stale too.
For observations eligible to select a turn, the following rules apply:
- Ordering is unknown and no qualified activity ordering governs the record: a
  `turn-started` selects its turn by receipt order. This is best effort.
- The record's turn is unknown: an activity observation, or any observation with
  known ordering, adopts its turn without retiring anything, unless the record's
  turn is marked ambiguous.
- Both turns are known and differ, and the observation's ordering is known and
  comparable with the record's, meaning the same epoch and a higher sequence: it
  selects its turn. Any of these kinds can: the five activity observations,
  `question-continuing`, `attention-input`, `attention-approval`,
  `attention-resolved` from the native assistant and `evidence-unavailable`.

An unordered `turn-interrupted` for a different known turn can clear that
turn's approval without a request ID. It leaves the selected turn and its work
unchanged. Without a matching approval it is stale. Ordered interrupts follow
the usual selection and retirement rules above.

The conflict path covers the remaining case: both turns are known and differ,
the observation is an activity observation or has known ordering, and the
orderings are not comparable. The owner selects no turn. It sets the turn
unknown and marks turn and ordering ambiguous. It retires the current turn only
on the best-effort path, which only an unordered `session-started`,
`activity-observed` or `turn-ended` for a different known
turn reaches. The retired turn's approvals are then removed with cause
`turn-retired`.

The owner also changes records without an observation:
- Expiry after 24 hours without evidence publishes a removal with reason `expired`.
- Displacing a finished child subtree publishes removals with reason `retired`.
- Explicit approval recovery publishes `attention-cleared` with cause `recovered`.
  The 1.x `recover-approval` operation of `/api/monitor/v1/commands` becomes
  the `approval-recover` command (Hub #835), whose `expectedRevision` is the
  session record's `revision`, not the 1.x snapshot's.
- Startup settlement of approvals on already retired turns publishes
  `attention-cleared` with cause `turn-retired`.
- Freshness turning `uncertain` publishes the record at a new revision.

No observation starts the recovery or the startup settlement, so the core (#831)
decided what those clearings carry in the observation's place:
- `turn`: the session's current turn when the owner cleared the item;
- `observedAtMs`: the owner's instant of the change;
- `ordering`: unknown, because the owner is no provider and has no sequence to
  claim.

`occurredAtMs` is absent, and `attention.turn` is still the turn the item was
raised on.

## Controller receipt

The source is controller receipt 1.0 and 1.1. A 2.0 receipt splits in two:
- a reply, `org.bunny.<entity>.<verb>.replied`, accepts or refuses the request;
- an outcome, `org.bunny.<entity>.<verb>.completed`, reports the result.

Both use the payloads the profile owns. For the core's requests the replies are
`org.bunny.mode.set.replied` and `org.bunny.moment.play.replied`, and the outcomes
are `org.bunny.mode.set.completed` and `org.bunny.moment.play.completed`.

| 1.x field | 2.0 home | Notes |
| --- | --- | --- |
| `apiVersion` | envelope `dataschema` | `reply/2.0` or `outcome/2.0`. |
| `controllerId` | envelope `source` | `bunny/<module>`. The module publishes; controller IDs become module-internal. |
| `deviceId` | envelope `subject` | The target. The payload names no device. |
| `requestId`, `requestId.epoch`, `requestId.sequence` | reply and outcome `/requestId` | The request's string ID correlates the request, its reply and its outcome. A module that keeps `{epoch, sequence}` tickets keeps them inside its own device command family. Decided by the coordinator, 2026-10-06: how history migration spells a 1.x ticket is deferred to the cutover's migration ([#840](https://github.com/jimmie-potts/agent-device-hub/issues/840)). |
| `configurationRevision` | module state `/revision` | **No core home.** The module's own device state family carries it. |
| `generation` | module state | **No core home.** The module's own device state family carries it. |
| `outcome` | reply, or outcome `/result` | See the rule below. |
| `priorEffects` | outcome `/evidence` | See the rule below. Decided by the coordinator, 2026-10-06: evidence `none` means there is no evidence that anything reached the device, as after a failure before sending or a lost answer, and ADR 0012 says so. |
| `completedOperations`, `uncertainOperations` | **no 2.0 home** | The profile's outcome payload is closed. Decided by the coordinator, 2026-10-06: the module keeps them in its own device state and command families. Profile 2.0's outcome stays unchanged, with no 2.1 operations list now. |
| `failure`, `failure.code` | reply or outcome `/error` | See the rule and the error table below. |

The receipt rule, applied in this order:
1. `queued` becomes the reply `accepted`, with no outcome yet.
2. Any receipt with `priorEffects: possible` becomes the outcome `uncertain` with
   evidence `none` and error `uncertain-result`, whatever its 1.x outcome. This
   includes `failed` and `cancelled`: LIFX, for one, reports a write cut short
   by a generation change as `cancelled` with `possible`. Decided by the
   coordinator, 2026-10-06.
3. Otherwise the evidence follows `priorEffects`: `none` stays `none`, and
   `confirmed-transmission` becomes `transmitted`.
   - `sent` becomes `succeeded` with `transmitted`. A failure code on a sent
     receipt is dropped, because a succeeded outcome carries no error.
   - `failed` with an admission code (`unauthenticated`, `forbidden`,
     `unsupported-capability`, `invalid-request`, `unknown-device`,
     `revision-conflict`, `stale-generation`, `request-conflict`,
     `request-expired`, `request-order` or `capacity`) becomes a reply carrying
     the error. 1.x kept these as the request's receipt; 2.0 refuses the request
     in the reply.
   - `failed` with `confirmed-transmission` and the code `uncertain-result` or
     `transport-failure` was sent and then lost its answer. It becomes
     `uncertain` with `transmitted` and error `uncertain-result`, as the
     profile's lost-answer scenario reports it. Decided by the coordinator,
     2026-10-06.
   - `failed` with any other code becomes `failed` with the error. Without a
     code, the error is `internal`.
   - `partially-applied` and `uncertain` become `uncertain` with error
     `uncertain-result`.
   - `cancelled` becomes `failed` with error `cancelled`.

The error's `detail` is the 1.x failure code. Without one, it is the 1.x outcome
when the 2.0 result renames it, such as `partially-applied`, or `cancelled` under
rule 2. The detail is omitted when it equals the 2.0 code.

The coordinator accepted these code mappings on 2026-10-06.

| 1.x failure code | 2.0 error code |
| --- | --- |
| `unauthenticated`, `forbidden`, `unsupported-capability`, `invalid-request`, `revision-conflict`, `capacity`, `uncertain-result` | The same code. |
| `unknown-device` | `not-found` |
| `stale-generation` | `revision-conflict` when refused at admission; `cancelled` when the queue retired it |
| `request-conflict` | `duplicate-conflict` |
| `request-expired`, `moment-missed` | `expired` |
| `request-order` | `revision-conflict`: read again before deciding, as for a stale ticket. Decided by the coordinator, 2026-10-06. |
| `external-control`, `moment-blocked` | `invalid-state` |
| `moment-duplicate` | `invalid-state`: a repeated moment ID is a state the device refuses, not a conflicting retry. Decided by the coordinator, 2026-10-06. |
| `transport-failure` | `unavailable` before sending; `uncertain-result` after |

## Moment request and moment state

The source is the controller 1.1 `moment` command and the snapshot's
`state.moment`. The 2.0 homes are `moment-play/2.0`, sent as
`org.bunny.moment.play.requested`, and `moment-ended/2.0`. `moment-play/2.1`
adds an optional `art: {compositionId}` (Hub #679), which has no 1.x source.

| 1.x field | 2.0 home | Notes |
| --- | --- | --- |
| `kind` | envelope `type` | `org.bunny.moment.play.requested`. |
| `momentId`, `palette`, `durationMs`, `priorityClass`, `coversStatus` | `moment-play /momentId`, `/palette`, `/durationMs`, `/priorityClass`, `/coversStatus` | Unchanged. A flourish never covers status (schema). |
| `mood` | `moment-play /mood` | Narrowed to kebab-case. Every mood declared today is kebab-case. Decided by the coordinator, 2026-10-06. |
| `start`, `start.domain`, `start.epoch`, `start.atMs`, `start.toleranceMs` | `moment-play /startAtMs`, `/toleranceMs` | **Meaning change.** Decided by the coordinator, 2026-10-06. Modules run in the runtime's one process and share its clock, so one wall-clock start serves every target. The per-device translation into a controller-monotonic epoch goes away: a module converts `startAtMs` to a deadline on its own monotonic clock when the request arrives. The start is at most 60,000 ms after the envelope `time` (validator). |
| `state.moment.last` (`momentId`, `requestId`, `ending`, `endedAt`) | `moment-ended` occurrence | `endedAt` becomes `endedAtMs` on the runtime's clock. |
| `state.moment.current` | module state | Device state. The module's own family carries it. |

The request envelope's `controllerId`, `deviceId`, `expectedConfigurationRevision`
and `expectedGeneration` move to the envelope `subject` or into the module, as in
the receipt. The general commands keep the two guards; see
[General commands](#general-commands).

## Playback snapshot

The source is the Hub's `/api/playback/v1/snapshot`. The 2.0 home is
`playback/2.0`, published as `org.bunny.playback.updated`.

| 1.x field | 2.0 home | Notes |
| --- | --- | --- |
| `apiVersion` | envelope `dataschema` | |
| `sourceId` | `playback /id` | The envelope subject. It is also the record's routing-key token, so 2.0 narrows it to lowercase letters and digits with single hyphens (the blocks' `routingId`, Hub #918); 1.x allowed any neutral ID. A configured ID outside that form is renamed when the installer converts the configuration (#929, [#935](https://github.com/jimmie-potts/agent-device-hub/issues/935)): the playback module's `routingIdOf` lowercases it and turns each run of other characters into one hyphen, so `HT-A9` becomes `ht-a9`. |
| `availability` | `playback /availability` | The owner publishes a new revision when it changes. Decided by the coordinator, 2026-10-06. |
| `observedAtMs` | `playback /observedAtMs` | Absent rather than null. 1.x gave the latest read's time. 2.0 gives the presented speaker's last read when the revision was published, because the owner publishes no revision for a read that changes nothing else (#929). |
| `ageMs` | **no 2.0 home** | 1.x computed it at each read. A 2.0 record's `observedAtMs` can be minutes old while the speaker answers every poll, so an age derived from it says nothing about freshness. Consumers judge freshness by `availability`, which the owner republishes at 5 s and 30 s. Corrected by #929: the coordinator's note of 2026-10-06 had consumers derive it. |
| `playback` | `playback /playback` | Null becomes `{"status": "unknown"}`. |
| `playback.status` | `playback /playback/player` | Renamed, because `status` now tags known and unknown. |
| `playback.title`, `playback.artist`, `playback.album`, `playback.controls` | `playback /playback/title`, `/artist`, `/album`, `/controls` | Unchanged. |

A request for one of the `controls` goes to the record's owner as
`playback-control` (#918), whose subject is the record's `id`.

The Hub's playback receipt becomes that command's outcome (#929): `sent` is
`succeeded` with `transmitted`; `failed`, a speaker's refusal (a JSON-RPC error
or a SOAP fault), answered the command, so it is `failed` with `transmitted` and
`invalid-state`, as the [receipt rule](#controller-receipt) gives a failure after
a confirmed transmission; and `uncertain` is `uncertain` with `none` and
`uncertain-result`. An action the speaker has no command for is never sent:
`failed` with `none` and `unsupported-capability`.

## Mode

1.x has no Hub mode: Nanoleaf Work/Quiet/Free and Pixoo Monitor/Media are device
modes in controller snapshots, and their modules keep them as native modes in
`device /desired/mode` and `/capabilities/modes`. The Hub-mode table in the
[README](README.md#hub-mode-table) maps the Hub's mode to each participating
device kind's native mode, one way only. `mode/2.1` keeps the global fields from
`mode/2.0` and adds saved per-device `overrides`. `mode-set/2.0` selects the global
mode and clears all overrides; `mode-override-set/2.0` selects one device's
Hub-facing choice. Neither infers a saved choice from native mode evidence. Profile 1.0's unused
`org.bunny.selection.committed` (`mode` `Work`, `Free` or `Quiet`) maps to
`mode /mode` in lowercase.

## Controller snapshot

The source is the controller contract 1.0 and 1.1 snapshot, `snapshot` and
`snapshotV1_1`, with its capabilities. The 2.0 home is `device/2.0`, which the
module that controls the device publishes as `org.bunny.device.updated`. Device
records are not migrated: each module publishes its devices fresh after the
cutover ([#840](https://github.com/jimmie-potts/agent-device-hub/issues/840)).
The record's `kind`, such as `nanoleaf` or `pixoo`, is new; 1.x kept it in the
Hub's controller configuration.

| 1.x field | 2.0 home | Notes |
| --- | --- | --- |
| `apiVersion` | envelope `dataschema` | `https://bunny.invalid/events/device/2.0`, `device/2.1` for a module that reports holds in `held` (Hub #975), or `device/2.2` for a module that declares `capabilities.moments.art` (Hub #679), which has no 1.x source. |
| `identity`, `identity.deviceId` | `device /id` | The envelope subject. It is also the last token of the device's routing keys, so 2.0 narrows it to the blocks' `routingId`: lowercase letters and digits with single hyphens, at most 128 characters. 1.x allowed any neutral ID. It must be unique across modules, because SDK responders may not overlap. |
| `identity.controllerId`, `identity.sourceId` | envelope `source` | `bunny/modules/<module>`. Controller and source IDs become module-internal. |
| `identity.controllerEpoch` | owner's store | The module's own continuity. Consumers follow `revision` and resync instead. |
| `identity.label` | `device /label` | The owner's label, at most 80 characters, with the session family's display-text and credential checks. |
| `configurationRevision` | `device /configurationRevision` | Unchanged. Commands guard on it with `expectedConfigurationRevision`. |
| `generation`, `generation.epoch`, `generation.sequence` | `device /generation` | Unchanged ticket. Commands guard on it with `expectedGeneration`. |
| `nextRequestId` | **no 2.0 home** | #918: the requester chooses a command's string `requestId`, and the retry identity is `(source, id)`. After a lost reply a client reads the device record or the tracker ([#782](https://github.com/jimmie-potts/agent-device-hub/issues/782)) instead of resubmitting. |
| `cursor` | **no 2.0 home** | #918: the sync revision replaces the feed cursor (`sync-completed /revision`, `device /revision`). |
| `sampleClock`, `sampleClock.domain`, `sampleClock.epoch`, `sampleClock.sampledAtMs` | envelope `time` | Modules share the runtime's clock, so the controller-monotonic clock goes away, as for the moment start (coordinator decision, 2026-10-06). |
| `serviceHealth` | `device /availability` | `ready` becomes `available`; `unknown`, `degraded` and `unavailable` are unchanged. `unavailable` means the module cannot reach the device, which never fails the module (module failure policy A, owner decision 2026-10-06). A health check is never an observation. 1.x has no field for a hold after an uncertain write; `device/2.1`'s `held` names it (Hub #975): present exactly while the module withholds the device's writes, with the held operation's `requestId` and `heldAtMs`, and gone once a person's later command or a later definitive outcome for that operation releases it. A held device is never `available`. |
| `capabilities` | `device /capabilities` | Every capability is required in 2.0. |
| `capabilities.power`, `capabilities.power.supported` | `device /capabilities/power` | Unchanged. |
| `capabilities.brightness`, `capabilities.brightness.supported`, `capabilities.brightness.minimum`, `capabilities.brightness.maximum` | `device /capabilities/brightness` | Unchanged: 0 to 100. |
| `capabilities.media`, `capabilities.media.supported`, `capabilities.media.actions`, `capabilities.media.playlistIds`, `capabilities.media.renditionIds` | `device /capabilities/media` | Unchanged. |
| `capabilities.zones`, `capabilities.zones.supported`, `capabilities.zones.zoneIds` | `device /capabilities/zones` | Unchanged. |
| `capabilities.scenes`, `capabilities.scenes.supported`, `capabilities.scenes.sceneIds` | `device /capabilities/scenes` | Unchanged. |
| `capabilities.preview`, `capabilities.preview.supported`, `capabilities.preview.profiles`, `capabilities.preview.profiles[].profileId`, `capabilities.preview.profiles[].profileVersion` | `device /capabilities/preview` | Unchanged. A preview profile never implies physical accuracy. |
| `capabilities.modes`, `capabilities.modes.supported`, `capabilities.modes.values` | `device /capabilities/modes` | Required: a 1.0 snapshot without `modes` becomes `{"supported": false}`. The values are the device's native modes in kebab-case, so `Work` becomes `work` and `Monitor` becomes `monitor`. They are never the Hub's mode. |
| `capabilities.moments`, `capabilities.moments.supported`, `capabilities.moments.moods`, `capabilities.moments.maxDurationMs`, `capabilities.moments.coversStatus` | `device /capabilities/moments` | Required: a 1.0 snapshot without `moments` becomes `{"supported": false}`. Moods are kebab-case, as `moment-play /mood` is. |
| `limits`, `limits.maxPending`, `limits.maxBodyBytes`, `limits.maxInFlight`, `limits.maxReceipts`, `limits.maxEvents`, `limits.maxStreams`, `limits.authenticationTimeoutMs` | **no 2.0 home** | #918: these bound the controller HTTP endpoint, which retires with 1.x ([#839](https://github.com/jimmie-potts/agent-device-hub/issues/839)). The profile's 256 KiB cap and the SDK's queue bounds replace them, and each module keeps its own pending bound. |
| `state` | `device` | The state fields sit at the record's top level. |
| `state.desired`, `state.desired.power`, `state.desired.power.status`, `state.desired.power.value`, `state.desired.brightness`, `state.desired.brightness.status`, `state.desired.brightness.value`, `state.desired.mode`, `state.desired.mode.status`, `state.desired.mode.value` | `device /desired` | Unchanged tagged values; the mode is a native mode in kebab-case. A known desired mode is one the device advertises (validator). |
| `state.pending` | `device /pending` | The count of accepted commands not yet completed. `pendingKinds` is empty exactly when it is 0 (validator). |
| `state.pending[].command.kind` | `device /pendingKinds` | The family of each pending command, each family once: `mode.set` becomes `device-mode-set`, `moment` becomes `moment-play`, and so on, as in [General commands](#general-commands). A dashboard asks it, for example, whether a mode change is pending. |
| `state.pending[].requestId`, `state.pending[].generation`, `state.pending[].command`, `state.pending[].command.on`, `state.pending[].command.percent`, `state.pending[].command.sceneId`, `state.pending[].command.zoneId`, `state.pending[].command.playlistId`, `state.pending[].command.action`, `state.pending[].command.mode`, `state.pending[].command.momentId`, `state.pending[].command.mood`, `state.pending[].command.palette`, `state.pending[].command.durationMs`, `state.pending[].command.priorityClass`, `state.pending[].command.coversStatus`, `state.pending[].command.start`, `state.pending[].command.start.domain`, `state.pending[].command.start.epoch`, `state.pending[].command.start.atMs`, `state.pending[].command.start.toleranceMs` | **no 2.0 home** | #918: the core's tracker (#782) records each request from sent to completed, and the module keeps its own queue, so the record keeps the count and the kinds. Each command's fields map as in [General commands](#general-commands) and [Moment request](#moment-request-and-moment-state). |
| `state.lastSuccessfulSend`, `state.lastSuccessfulSend.status` | `device /lastTransmission` | The last send that reached the device's transport, kept through later failures as in 1.x. A module sets it for every transmitted send, its own paints included, which never reach the tracker. It is never an observation. |
| `state.lastSuccessfulSend.requestId` | `device /lastTransmission/requestId` | A string, as in [Controller receipt](#controller-receipt). Optional in 2.0: a paint the module makes itself serves no request. |
| `state.lastSuccessfulSend.clock` | `device /lastTransmission/transmittedAtMs` | On the runtime's clock. |
| `state.lastSuccessfulSend.operationIds` | `device /lastTransmission/operationIds` | Unchanged: at most 256 unique IDs. |
| `state.lastOutcome`, `state.lastOutcome.status`, `state.lastOutcome.receipt`, `state.lastOutcome.receipt.apiVersion`, `state.lastOutcome.receipt.controllerId`, `state.lastOutcome.receipt.deviceId`, `state.lastOutcome.receipt.requestId`, `state.lastOutcome.receipt.configurationRevision`, `state.lastOutcome.receipt.generation`, `state.lastOutcome.receipt.outcome`, `state.lastOutcome.receipt.priorEffects`, `state.lastOutcome.receipt.completedOperations`, `state.lastOutcome.receipt.uncertainOperations`, `state.lastOutcome.receipt.failure`, `state.lastOutcome.receipt.failure.code` | `device /lastOutcome` | `receipt` becomes `outcome`, the profile's outcome payload, by the receipt rule in [Controller receipt](#controller-receipt). A receipt that the rule turns into a reply refused its request and is not a completed outcome. |
| `state.externalControl`, `state.externalControl.status`, `state.externalControl.owner`, `state.externalControl.clock` | `device /externalControl` | `owner` `controller` becomes `module`; `external` is unchanged. `clock` becomes `observedAtMs`, on the runtime's clock. |
| `state.observation`, `state.observation.status`, `state.observation.clock`, `state.observation.power`, `state.observation.brightness` | `device /observed` | `clock` becomes `observedAtMs`, the evidence time on the runtime's clock. Missing evidence stays `{"status": "unknown"}`. Only a reading from the device sets it: never a health check, a desired value or a transport acknowledgment. |
| `state.observation.evidenceAgeMs` | derived | Read context, like `observationAgeMs`: consumers compute `now - observedAtMs`. |
| `state.moment`, `state.moment.current`, `state.moment.current.status`, `state.moment.current.momentId`, `state.moment.current.requestId`, `state.moment.current.mood`, `state.moment.current.priorityClass`, `state.moment.current.coversStatus`, `state.moment.current.startAt`, `state.moment.current.startAt.domain`, `state.moment.current.startAt.epoch`, `state.moment.current.startAt.atMs`, `state.moment.current.toleranceMs`, `state.moment.current.durationMs`, `state.moment.current.endAt` | module state | As [Moment request](#moment-request-and-moment-state) decided: the module's own family carries the current moment. |
| `state.moment.last`, `state.moment.last.status`, `state.moment.last.momentId`, `state.moment.last.requestId`, `state.moment.last.ending`, `state.moment.last.endedAt` | `moment-ended` occurrence | As [Moment request](#moment-request-and-moment-state) decided. |

## General commands

The source is the controller 1.0 `request` and its closed `command` union. Each
kind of the union becomes its own command family, sent as
`org.bunny.<entity>.<verb>.requested`, whose verb is the family's last word. The
module that controls the device answers it with the profile's reply and outcome,
and refuses an operation the device does not offer with `unsupported-capability`
(`commandSupported`, the 1.x admission rule).

| 1.x field | 2.0 home | Notes |
| --- | --- | --- |
| `apiVersion` | envelope `dataschema` | The family's schema, such as `https://bunny.invalid/events/power-set/2.0`. |
| `controllerId` | the routing key | The module answers `bunny.cmd.<family>.<device id>`. |
| `deviceId` | envelope `subject` | The payload names no device. The subject must be a device ID (validator). |
| `requestId`, `requestId.epoch`, `requestId.sequence` | `/requestId` | A string, as in [Controller receipt](#controller-receipt). How history migration spells a 1.x ticket is deferred to #840. |
| `expectedConfigurationRevision` | `/expectedConfigurationRevision` | Optional in 2.0. A stale one is refused with `revision-conflict` before any change. |
| `expectedGeneration` | `/expectedGeneration` | Optional in 2.0. A stale one is refused with `revision-conflict` before any change. |
| `command`, `command.kind` | envelope `type` and `dataschema` | One family for each kind, below. |
| `power.set`, `on` | `power-set /on` | `org.bunny.power.set.requested`. |
| `brightness.set`, `percent` | `brightness-set /percent` | `org.bunny.brightness.set.requested`. 0 to 100. |
| `scene.activate`, `sceneId` | `scene-activate /sceneId` | `org.bunny.scene.activate.requested`. |
| `zone.power.set`, `zoneId`, `on` | `zone-power-set /zoneId`, `/on` | `org.bunny.zone-power.set.requested`. |
| `media.start`, `playlistId` | `media-start /playlistId` | `org.bunny.media.start.requested`. The optional `/requireMode` (Hub #1276) has no 1.x equivalent. It stays in the closed 2.0 schema, but no module admits by it: the Pixoo refuses a command that carries it with `invalid-request`, and the core sends none (ADR 0014). |
| `media.control`, `action` | `media-control /action` | `org.bunny.media.control.requested`. The seven 1.x actions. The same optional `/requireMode`. |
| `mode.set`, `mode` | `device-mode-set /mode` | `org.bunny.device-mode.set.requested`. A native mode in kebab-case that the device advertises; Nanoleaf and Pixoo advertise the Hub's `work`, `free` and `quiet` (ADR 0014). |

API 1.1's `moment` command maps to `moment-play` as
[Moment request](#moment-request-and-moment-state) describes.

## Agent status

The source is `@jimmie-potts/agent-status`'s status helper, which LIFX and Tidbyt
used. The 2.0 home is the shared session view, `@jimmie-potts/event-contracts/v2/session-view`
(re-exported by `./v2/session`), whose helper reads each session's `session/3.0`
record as its view (#1865). `@jimmie-potts/event-contracts/v2/status` keeps the
state names and `STATUS_COLORS`. The 1.x package stays for the old controllers
until #839.

| 1.x name | 2.0 home | Notes |
| --- | --- | --- |
| `sessionState` | `sessionState(view, consumers?)` | The same ranking on a session's view, from its status: attention, then working, then done. Read evidence never retires done. A notice a known later turn superseded is not done. |
| `highestStatus` | `highestStatus(copy, options)` | Reads a consumer's copy of the session family as views, `{synced, sessions}` (`ViewCopy`), instead of a snapshot. |
| `HighestStatusOptions.feedAvailable` | `copy.synced` | A copy that has not synced, or whose later sync failed, reads as `unknown`. |
| `HighestStatusOptions.acknowledgingConsumers` | `HighestStatusOptions.acknowledgingConsumers` | Unchanged: without it, any consumer's acknowledgment retires done. |
| `Snapshot.collector` | **no 2.0 home** | Owner health is the runtime's module health (#830, #831), as decided for the snapshot's `collector`. A consumer sees an owner that cannot serve it as a sync that fails. |
| `STATUS_COLORS` | `STATUS_COLORS` | The same colors on every device; a test keeps them equal to 1.x. |

## Art handoff

The `art-request`, `art-auto`, `art-stage`, `art-ambient-set` and `art-dispatch`
families (Hub #679) are new in 2.0 and have no 1.x source. Controller 1.1 stays as
released, and its command union gains no art command. See
[Exact-artwork payloads](README.md#exact-artwork-payloads).
