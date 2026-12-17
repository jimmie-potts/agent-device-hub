import type {ArtShowEffects, ArtShowRequest, ArtTargets} from './art-show.js';
import type {ReadReceipt} from './read-receipts.js';
import {assistantFamilies} from './assistant.js';
import {beamLibraryFamilies} from './beam-library.js';
import {lightingLayoutFamilies} from './lighting-layout.js';
import {apartmentZoneFamilies} from './apartment-zones.js';
export type {NamedFloorZone, ApartmentZonesRecord, ApartmentZonesSetRequest} from './apartment-zones.js';
import {playbackLayoutFamilies} from './playback-layout.js';
import {normalizeModeState} from './mode.js';
import {homeLayoutFamilies} from './home-layout.js';
export {homeArtShapes, homeShapeSize} from './home-layout.js';
export type {HomeArtFormat, HomeArtPlacement, HomePlacement, HomeArrangements, HomeLayoutRecord, HomeLayoutSetRequest, HomeShape, HomeSize} from './home-layout.js';
export type {PlaybackPlacement, PlaybackLayoutRecord, PlaybackLayoutSetRequest} from './playback-layout.js';
export type {LightingLayout, LightingLayoutRecord, LightingLayoutSetRequest, LightingRoom, LightingGroup, LightingPlug, LightingSelection} from './lighting-layout.js';
// The core payload families of profile 2.0 (Hub #842, #918): the facts every module can rely on, and the commands
// that change them. Each payload schema lives in `schemas/v2/families/<family>.schema.json` and is built from the
// shared blocks. `MAPPING.md` shows where each 1.x field lands. The device families are in `devices.ts`.
import {companionFamilies} from './companions.js';
import {codingFamilies} from './coding.js';
import {visualFamilies} from './visual.js';
import {musicCaptureFamilies} from './music-capture.js';
import {musicLightingFamilies} from './music-lighting.js';
import {musicPlaybackFamilies} from './music-playback.js';
import {artFamilies} from './art.js';
import {rainNoticeIssue, rainNoticeRefusal, type RainNotice} from './art-notice.js';
import type {ArtScheduleRecord} from './art-schedule.js';
import {createHash} from 'node:crypto';
import {MessageValidator, type ErrorDetail, type Message, type PayloadCheck} from './index.js';
import {defineFamily as define, registerFamilies, routedSubject, type PayloadFamily} from './registry.js';
import {statusOf} from './session-view.js';
import type {Client, HookProvider, Provider} from './sources.js';

export {FAMILY_VERSION, type PayloadFamily} from './registry.js';
/** Core-derived optional maximum-on state, independent of observed device power and tracked operation outcomes. */
export type PowerLimitRecord={id:string;revision:number;settingsRevision:number;enabled:boolean;durationMs:number;enforcement:'hub-dependent';status:'disabled'|'unavailable'|'off'|'armed'|'elapsed-unknown'|'due'|'attempted'|'blocked';startedAtMs:number|null;deadlineMs:number|null;observedAtMs:number|null;lastAttempt:null|{requestId:string;outcome:'intent'|'receipt'|'not-sent'|'uncertain';reason?:string};updatedAtMs:number};
/** A core payload family. */
export type CoreFamily = PayloadFamily;

/** A moment request's start lies at most this far after the request was sent. */
export const MOMENT_MAX_LEAD_MS = 60_000;
/**
 * The retained `session/2.0` and `2.1` freshness rule: `uncertain` once this long has passed without session evidence.
 * Only their validator applies it; `session/3.0`, which the core publishes since #1865 step 9, carries no freshness.
 */
const STALE_AFTER_MS = 300_000;

/** A session's native selector. Its provider and client come from the supported-source definition (`sources.ts`). */
export type Identity = {provider: Provider; client: Client; hostId: string; sourceId: string; sessionId: string};
/** A hook source's session selector, which the versions before the native source (Hub #505) and the 1.x packages name. */
export type HookIdentity = Omit<Identity, 'provider' | 'client'> & {provider: HookProvider; client: Client<HookProvider>};
export type KnownId = {status: 'unknown'} | {status: 'known'; id: string};
export type Parent = {status: 'unknown'} | {status: 'top-level'} | {status: 'known'; identity: Identity};
export type Ordering = {status: 'unknown'} | {status: 'known'; authority: string; epoch: string; sequence: number};
export type AttentionKind = 'question' | 'input' | 'approval';
/** One attention item. `turn` is the turn it was raised on. */
export type Attention = {id: KnownId; kind: AttentionKind; turn: KnownId};
export type Unavailable = {
  dimension: 'activity' | 'attention' | 'turn' | 'parent' | 'read' | 'ordering';
  reason: 'unsupported' | 'inaccessible' | 'missing' | 'ambiguous' | 'lost';
};
export type Label = {value: string; origin: 'user' | 'agent'};
export type Title = {value: string; source: 'provider' | 'user'};
/**
 * One companion a native conversation session belongs to (`session/3.2`, Hub #2054): a stable routing ID, such as the
 * assistant profile `reachy`, and a display name, such as `Reachy`. It is never the session's title or label.
 */
export type Companion = {id: string; name: string};

/** How a turn's task ended, when its producer knows (`session/3.1`, Hub #505). A notice without one proves nothing about success. */
export type NoticeResult = 'succeeded' | 'failed' | 'cancelled';
/** One turn-ended notice and the consumers that acknowledged it. Only `session/3.1` carries its `result`. */
export type Notice = {id: string; kind: 'turn-ended'; turn: KnownId; acknowledgedBy: string[]; result?: NoticeResult};
/** Explicit read provenance (`session/2.1`): the exact finished notice, when the receipt was observed, its source and the receipt. */
export type ReadProvenance = {noticeId: string; observedAtMs: number; source: string; receipt: ReadReceipt};

/**
 * `org.bunny.session.updated` under `session/2.0` and `2.1`: the full record of one agent session. Both stay registered
 * for reading retained documents; the core publishes `session/3.0` since #1865 step 9, and no live reader reads these.
 */
export type SessionRecord = {
  id: string; revision: number; generation: number; identity: Identity; parent: Parent; turn: KnownId;
  activity: 'unknown' | 'active' | 'idle' | 'interrupted';
  attention: Attention[];
  notices: Notice[];
  readReceipt?: ReadProvenance;
  read: 'unknown' | 'read' | 'unread'; unavailable: Unavailable[]; ordering: Ordering;
  observedAtMs: number; lastEvidenceAtMs: number; freshness: 'current' | 'uncertain'; restartUncertain: boolean;
  children: {active: number; uncertain: number};
  label?: Label; title?: Title; project?: string; projectId?: string; hostSessionId?: string;
};

/** `session/3.0`'s status class (Hub #1865): closed, so a reader can switch on it. */
export type StatusClass = 'needs-owner' | 'working' | 'finished' | 'quiet' | 'unknown';
/** The hub-computed status: a closed class and an open kebab-case detail. A detail a reader does not know falls back to its class. */
export type SessionStatus = {class: StatusClass; detail: string};
export type Confidence = 'confirmed' | 'unconfirmed';
/**
 * Why work is unconfirmed: a core restart, or ambiguous or lost activity evidence. Silence alone never makes it unconfirmed
 * (Hub #1947). `deadline`, the passed work deadline of a release before #1947, stays accepted so records and messages that
 * release stored still read; the record builder never emits it.
 */
export type WorkReason = 'deadline' | 'restart' | 'ambiguous' | 'lost';
/** The work claim. Confirmed work has no reason, and unconfirmed work at least one. */
export type WorkClaim = {state: 'active' | 'idle' | 'interrupted' | 'unknown'; confidence: Confidence; evidenceAtMs: number; reasons: WorkReason[]};
/** The attention claim: the items that need the owner. Silence never changes it. */
export type AttentionClaim = {items: Attention[]; confidence: Confidence; evidenceAtMs: number};
/** The outcome claim: the notices with their per-consumer acknowledgments, read evidence and its provenance. */
export type OutcomeClaim = {notices: Notice[]; read: 'unknown' | 'read' | 'unread'; readReceipt?: ReadProvenance; confidence: Confidence; evidenceAtMs: number};
/** The relationship claim. A child counts as working only while its own work is active and confirmed. */
export type RelationshipsClaim = {children: {working: number; unconfirmed: number}; confidence: Confidence};
/**
 * `org.bunny.session.updated` under `session/3.0` (Hub #1865): the full record of one agent session, with the hub's
 * status and its separately evidenced claims in place of `session/2.0`'s freshness and restart uncertainty. The
 * validator refuses a status that is not `statusOf` of the claims. It is registered beside 2.0 and 2.1, and the core
 * publishes it since #1865 step 9.
 */
export type Session30Record = {
  id: string; revision: number; generation: number; identity: Identity; parent: Parent; turn: KnownId;
  status: SessionStatus; work: WorkClaim; attention: AttentionClaim; outcome: OutcomeClaim; relationships: RelationshipsClaim;
  unavailable: Unavailable[]; ordering: Ordering; observedAtMs: number; lastEvidenceAtMs: number;
  label?: Label; title?: Title; project?: string; projectId?: string; hostSessionId?: string;
  /** `session/3.2` only (Hub #2054): the companions a native conversation session belongs to, each once. */
  companions?: Companion[];
};
/**
 * `org.bunny.session.updated` under `session/3.1` (Hub #505): `session/3.0` with the identity widened to the native
 * assistant source and an optional notice `result`. A `session/3.0` record is one, so the type is the same.
 */
export type Session31Record = Session30Record;
/**
 * `org.bunny.session.updated` under `session/3.2` (Hub #2054): `session/3.1` with the optional `companions` of a native
 * session. A `session/3.1` record is one, so the type is the same.
 */
export type Session32Record = Session30Record;
export type LifecycleEvent =
  /** Display metadata only: Codex Desktop's archived state or title, and from `lifecycle/2.3` a native conversation's title (Hub #2025). */
  | {kind: 'metadata-observed'; archived?: boolean}
  | {kind: 'session-started' | 'turn-started' | 'activity-observed' | 'turn-ended' | 'turn-interrupted' | 'runtime-ended'}
  /** Explicit resume with no completed predecessor, bound to the observed root start. */
  | {kind: 'turn-started' | 'turn-ended' | 'turn-interrupted'; resume: {startedAtMs: number}}
  /** Codex Desktop goal continuation (lifecycle/2.6), bound to one completed turn in the same generation. */
  | {kind: 'turn-started' | 'turn-ended' | 'turn-interrupted'; continuation: {generation: number; previousTurnId: string}}
  /**
   * `lifecycle/2.2`'s common inputs (Hub #505): the turn's work stopped to wait for an answer or delegated work, with no
   * notice; the turn's work stopped and the fate of its last effect is unknown; and a turn end that knows its task's result.
   */
  | {kind: 'turn-waiting' | 'turn-uncertain'}
  | {kind: 'turn-ended'; result: NoticeResult}
  | {kind: 'question-continuing' | 'attention-input' | 'attention-approval' | 'attention-resolved'; attention: KnownId}
  /** Claude Code card only (lifecycle/2.5). PermissionRequest has no request ID. Completion names the tool use. */
  | {kind: 'question-continuing'; dialog: 'question'; attention: {status: 'unknown'}}
  | {kind: 'attention-resolved'; dialog: 'question'; attention: {status: 'known'; id: string}}
  | {kind: 'read-observed'; state: 'read' | 'unread'}
  | ({kind: 'evidence-unavailable'} & Unavailable);
/**
 * `org.bunny.lifecycle.observed`: one hook observation for the core. A consumer's acknowledgment is not an observation:
 * it is the `notice-acknowledge` command (Hub #918).
 */
export type LifecycleObservation = {
  identity: Identity; turn: KnownId; parent: Parent; nativeEventId?: string; event: LifecycleEvent;
  observedAtMs: number; occurredAtMs?: number; ordering: Ordering;
  projectId?: string; label?: Label; title?: Title; project?: string; hostSessionId?: string;
  /** `lifecycle/2.4` only (Hub #2054): a native session's companions, on a lifecycle observation and never on metadata. */
  companions?: Companion[];
};
/** What every agent occurrence carries. `turn` is the observation's turn. */
export type AgentOccurrence = {
  session: string; identity: Identity; turn: KnownId; observedAtMs: number; occurredAtMs?: number; ordering: Ordering; revision: number;
};
export type AttentionRaised = AgentOccurrence & {attention: Attention};
export type AttentionCleared = AttentionRaised & {cause: 'resolved' | 'turn-ended' | 'turn-retired' | 'recovered'};
export type TurnEnded = AgentOccurrence & {noticeId?: string};
export type SessionEnded = AgentOccurrence;
export type MomentEnded = {requestId: string; momentId: string; ending: 'completed' | 'preempted' | 'superseded' | 'interrupted'; endedAtMs: number};
export type Mode = 'work' | 'free' | 'quiet';
export type ModeOverride = {target: string; mode: Mode; selectedAtMs: number};
/** overrides is absent only in the retained mode/2.0 contract. */
export type ModeState = {id: string; revision: number; mode: Mode; selectedAtMs: number; overrides?: ModeOverride[]};
export type ModeSetRequest = {requestId: string; mode: Mode; expectedRevision?: number};
export type MomentPlayRequest = {
  requestId: string; momentId: string; mood: string; palette?: string[]; durationMs: number; priorityClass: 'event' | 'flourish';
  coversStatus: boolean; startAtMs: number; toleranceMs: number;
  expectedConfigurationRevision?: number; expectedGeneration?: {epoch: string; sequence: number};
  /** `moment-play/2.1` only: the staged composition the device plays; it refuses an unknown or expired one before any effect. */
  art?: {compositionId: string};
  /** `moment-play/2.2` only, alongside exact art and affirmative notice capability. */
  notice?: RainNotice;
};
/**
 * `org.bunny.inbox-item.updated`: one failed or uncertain operation in the core's shared inbox. A finished turn is never
 * an inbox item: its unread state stays on the session record (Hub #782 removed the turn-ended item).
 */
export type InboxItem = {
  id: string; revision: number; createdAtMs: number; dismissedBy: string[];
  item: {
    kind: 'operation'; requestId: string; command: string; target: string; result: 'succeeded' | 'failed' | 'uncertain' | 'conflict';
    outcomes?: {source: string; id: string; result: 'succeeded' | 'failed'; evidence: 'transmitted' | 'observed' | 'none'; atMs: number; error?: ErrorDetail}[];
    evidence?: 'transmitted' | 'observed' | 'none'; error?: ErrorDetail;
  };
};
/**
 * `org.bunny.operation.updated`: the latest state of one action the core tracks (Hub #922, #782), a copy of the tracker's
 * row that the core publishes from the tracker's change, in the same transaction, and serves through sync. Its `id` is
 * `operationEntityId(requestId)`. `result` is absent while the action is `sent` or `accepted`. An accepted reply is never
 * evidence of an effect; `evidence` describes the action's transmitted or observed effect. `kind` is the tracker's
 * existing category and deadline class, not proof of a physical target; `family` and `target` identify the action,
 * including tracked core-local metadata changes. The core keeps the latest records only, removing the
 * oldest settled one with reason `retired`; the inbox (#923) points at an operation by its request ID.
 */
export type OperationRecord = {
  id: string; revision: number; requestId: string; kind: 'device' | 'moment' | 'mode'; family: string; command: string; target: string;
  requestedBy: string; status: 'sent' | 'accepted' | 'rejected' | 'expired' | 'uncertain' | 'completed' | 'conflict';
  result?: 'succeeded' | 'failed' | 'uncertain' | 'conflict'; evidence?: 'transmitted' | 'observed' | 'none'; error?: ErrorDetail; reply?: string;
  sentAtMs: number; updatedAtMs: number; deadlineAtMs: number;
};
/**
 * `org.bunny.outcome.recorded`: the outcome acknowledgment (ADR 0012, "Acknowledging outcomes", Hub #782). The core,
 * and only the core, tells the module whose `source` it names that it recorded the outcome with message `id`. It goes
 * out on `outcomeRecordedKey(source)` once the outcome commits, and again for each exact duplicate. Its subject is `id`.
 */
export type OutcomeRecorded = {source: string; id: string};
/** The only sender of an outcome acknowledgment: the core. */
export const CORE_SOURCE = 'bunny/core';
/** The key an acknowledgment of `source`'s outcomes travels on: `bunny.event.outcome-recorded.<its last segment>`. */
export const outcomeRecordedKey = (source: string): string => `bunny.event.outcome-recorded.${source.slice(source.lastIndexOf('/') + 1)}`;
/**
 * `org.bunny.notice.acknowledge.requested`: a consumer acknowledges one turn-ended notice for its own consumer ID. The
 * envelope subject is the session's `id`. The acknowledgment is recorded for that consumer, and each consumer's policy
 * decides which acknowledgments clear what it shows. It proves no readership.
 */
export type NoticeAcknowledgeRequest = {requestId: string; consumerId: string; noticeId: string};
/**
 * `org.bunny.approval.recover.requested`: an operator retires the one uncertain approval marker without an attention ID
 * that a session holds on `turnId` (Hub #835). The envelope subject is the session's `id`, and `expectedRevision` the
 * session record's revision the operator read. It approves or denies nothing at the agent.
 */
export type ApprovalRecoverRequest = {requestId: string; turnId: string; expectedRevision: number};
/** An operator override for the selected latest notice; null selects no notice and changes no session state. */
export type NoticeClearRequest = {requestId: string; noticeId: string | null; expectedRevision: number};
/** A tracked operator label change, guarded by the current session record's revision; null clears the label. */
export type SessionLabelSetRequest = {requestId: string; label: string | null; expectedRevision: number};
export type PlaybackAction = 'play' | 'pause' | 'next' | 'previous';
/**
 * `org.bunny.playback.control.requested`: one action for the presented playback source. The envelope subject is the
 * playback record's `id`; its owner sends the action once, to the source presented at admission.
 */
export type PlaybackControlRequest = {requestId: string; action: PlaybackAction; expectedRevision?: number};
/** Optional bounded artwork in playback/2.1; the token identifies the owner's presented observation. */
export type PlaybackArtwork =
  | {status: 'missing' | 'unsupported'; generation: string}
  | {status: 'ready'; generation: string; mediaType: 'image/png'; width: number; height: number; base64: string};
export type PlaybackState = {
  id: string; revision: number; availability: 'available' | 'stale' | 'unavailable'; observedAtMs?: number; artwork?: PlaybackArtwork;
  playback: {status: 'unknown'} | {
    status: 'known'; player: 'playing' | 'paused' | 'stopped' | 'inactive' | 'unknown';
    title?: string; artist?: string; album?: string; controls: PlaybackAction[];
  };
};

/**
 * The ID of a session entity: the lowercase hex SHA-256 of its identity as compact JSON with sorted keys, in UTF-8.
 * The same identity always has the same ID, so a recreated session reuses it and its `generation` tells the two
 * records apart.
 */
export function sessionEntityId(identity: Identity): string {
  const {client, hostId, provider, sessionId, sourceId} = identity;
  return createHash('sha256').update(JSON.stringify({client, hostId, provider, sessionId, sourceId}), 'utf8').digest('hex');
}

/** One Codex Desktop feed a host-local collector reports for: the session identity without its session (Hub #567). */
export type DesktopFeed = {provider: 'codex'; client: 'desktop'; hostId: string; sourceId: string};
/**
 * `org.bunny.desktop-metadata.observed`: one bounded snapshot of Codex Desktop's three metadata inputs for one feed, as
 * a source-bound collector publishes it on `bunny.event.desktop-metadata.<feed ID>` (Hub #567). `unread` is the marker's
 * unread thread IDs, or null when the marker is missing, unusable or over its bounds; `archived` is the positive rollout
 * filename scan, or null when it is unavailable or over its bounds; `titles` is the bounded index tail's latest valid
 * title per thread. `stamp` names the snapshot's content, so an unchanged one is recognized without comparing the sets.
 * Only the Codex Desktop module turns a snapshot into lifecycle evidence; the core ignores the family.
 */
export type DesktopMetadataSnapshot = {
  feed: DesktopFeed; observedAtMs: number; stamp: string;
  unread: string[] | null; archived: string[] | null; titles: {id: string; title: Title}[];
};
/** The `desktop-metadata` family's type, schema and routing-key prefix, for its one publisher and its one consumer (Hub #567). */
export const DESKTOP_METADATA_TYPE = 'org.bunny.desktop-metadata.observed';
export const DESKTOP_METADATA_SCHEMA = 'https://bunny.invalid/events/desktop-metadata/2.0';
export const DESKTOP_METADATA_KEY_PREFIX = 'bunny.event.desktop-metadata.';
/** The routing key of one feed's snapshots. */
export const desktopMetadataKey = (feed: DesktopFeed): string => `${DESKTOP_METADATA_KEY_PREFIX}${desktopFeedId(feed)}`;
/** The ID of a Desktop feed's entity: the lowercase hex SHA-256 of its four identity fields, sorted, in UTF-8 JSON. */
export function desktopFeedId(feed: DesktopFeed): string {
  const {client, hostId, provider, sourceId} = feed;
  return createHash('sha256').update(JSON.stringify({client, hostId, provider, sourceId}), 'utf8').digest('hex');
}

/** One enrolled VOLCANO HYBRID's feed from its host-local collector (Hub #615). */
export type VolcanoFeed = {provider: 'storz-bickel'; client: 'volcano'; hostId: string; sourceId: string};
/** What the collector knows of its Bluetooth link. A link that is not connected says nothing about the heater. */
export type VolcanoLink = 'connected' | 'disconnected' | 'unavailable' | 'identity-mismatch';
/** The device's registers as read: raw status registers, temperatures in degrees Celsius times ten and raw counters. */
export type VolcanoReading = {
  status1: number; status2: number; currentDeciC: number | null; targetDeciC: number | null; heatingHours: number | null; heatingMinutes: number | null;
};
/**
 * `org.bunny.volcano-observation.observed`: one bounded snapshot of one Volcano feed, as a source-bound collector publishes
 * it on `bunny.event.volcano-observation.<feed ID>` (Hub #615). `collectorEpoch` names one collector process and `sequence`
 * counts its snapshots; `reading` is null unless the link is connected. Only the Volcano module consumes it; the core
 * ignores the family and history does not keep it.
 */
export type VolcanoObservation = {
  feed: VolcanoFeed; observedAtMs: number; collectorEpoch: string; sequence: number; link: VolcanoLink; reading: VolcanoReading | null;
};
/** The `volcano-observation` family's type, schema and routing-key prefix, for its one publisher and its one consumer (Hub #615). */
export const VOLCANO_OBSERVATION_TYPE = 'org.bunny.volcano-observation.observed';
export const VOLCANO_OBSERVATION_SCHEMA = 'https://bunny.invalid/events/volcano-observation/2.0';
export const VOLCANO_OBSERVATION_KEY_PREFIX = 'bunny.event.volcano-observation.';
/** The ID of a Volcano feed's entity: the lowercase hex SHA-256 of its four identity fields, sorted, in UTF-8 JSON. */
export function volcanoFeedId(feed: VolcanoFeed): string {
  const {client, hostId, provider, sourceId} = feed;
  return createHash('sha256').update(JSON.stringify({client, hostId, provider, sourceId}), 'utf8').digest('hex');
}
/** The routing key of one feed's snapshots. */
export const volcanoObservationKey = (feed: VolcanoFeed): string => `${VOLCANO_OBSERVATION_KEY_PREFIX}${volcanoFeedId(feed)}`;

/** The ID of an operation entity: the lowercase hex SHA-256 of its request ID in UTF-8, so one request has one entity. */
export function operationEntityId(requestId: string): string {
  return createHash('sha256').update(requestId, 'utf8').digest('hex');
}

/** The display title by precedence: the label, then the title. Undefined leaves the consumer's neutral fallback. */
export function sessionTitle(record: {label?: Label; title?: Title}): string | undefined {
  return record.label?.value ?? record.title?.value;
}

const SOURCE_KEYS = ['provider', 'client', 'hostId', 'sourceId'] as const;
// A known parent is in the child's own provider, client, host and source, with a different session ID (lifecycle 1.x).
function parentage(identity: Identity, parent: Parent): string | undefined {
  if (parent.status !== 'known') return undefined;
  if (SOURCE_KEYS.some(key => parent.identity[key] !== identity[key])) return 'payload /parent/identity another source';
  return parent.identity.sessionId === identity.sessionId ? 'payload /parent/identity same session' : undefined;
}
// Lifecycle sequences are meaningful only within their producing source.
const authority = (identity: Identity, ordering: Ordering): string | undefined =>
  ordering.status === 'known' && ordering.authority !== identity.sourceId ? 'payload /ordering/authority not the source' : undefined;
const repeated = (values: string[]): boolean => new Set(values).size !== values.length;
// A session names each companion once (Hub #2054), which `uniqueItems` cannot state for objects that differ by name.
const repeatedCompanion = (companions: readonly Companion[] | undefined): string | undefined =>
  companions !== undefined && repeated(companions.map(companion => companion.id)) ? 'payload /companions duplicate id' : undefined;
const entity = (message: Message, id: unknown): string | undefined => message.subject === id ? undefined : 'envelope /subject not the entity';

const sameId = (a: KnownId, b: KnownId): boolean => a.status === b.status && (a.status === 'unknown' || (b.status === 'known' && a.id === b.id));
// 1.x computed freshness at each read; 2.0 publishes it, so it must match the envelope time: uncertain exactly when the
// owner restarted since the last evidence or five minutes or more have passed.
function fresh(message: Message, record: SessionRecord): string | undefined {
  const stale = Date.parse(message.time) - record.lastEvidenceAtMs >= STALE_AFTER_MS;
  if (record.freshness === 'current') return stale ? 'payload /freshness current after five minutes' : undefined;
  return stale || record.restartUncertain ? undefined : 'payload /freshness uncertain before five minutes';
}

const checkSession: PayloadCheck = message => {
  const record = message.data as SessionRecord;
  if (record.id !== sessionEntityId(record.identity)) return 'payload /id not the identity key';
  if (record.generation > record.revision) return 'payload /generation after the revision';
  if (record.readReceipt !== undefined && (record.turn.status !== 'known' || !record.notices.some(notice =>
    notice.id === record.readReceipt?.noticeId && notice.turn.status === 'known' && record.turn.status === 'known' && notice.turn.id === record.turn.id))) {
    return 'payload /readReceipt does not name the current finished turn';
  }
  return entity(message, record.id) ?? parentage(record.identity, record.parent) ?? authority(record.identity, record.ordering) ??
    fresh(message, record) ?? (repeated(record.notices.map(notice => notice.id)) ? 'payload /notices duplicate id' : undefined) ??
    (repeated(record.unavailable.map(item => item.dimension)) ? 'payload /unavailable duplicate dimension' : undefined);
};
// session/3.0 keeps the record rules of 2.0 and 2.1, drops the freshness rule and adds the status rule (Hub #1865,
// design decision 3): the published status is the status function of the record's claims. session/3.1 (Hub #505) keeps
// the same rules; its schema widens the identity and adds the notice result. session/3.2 (Hub #2054) adds the companions,
// each named once.
const checkSession30: PayloadCheck = message => {
  const record = message.data as Session30Record;
  if (record.id !== sessionEntityId(record.identity)) return 'payload /id not the identity key';
  if (record.generation > record.revision) return 'payload /generation after the revision';
  const receipt = record.outcome.readReceipt;
  if (receipt !== undefined && !record.outcome.notices.some(notice => notice.id === receipt.noticeId && notice.turn.status === 'known' &&
    record.turn.status === 'known' && notice.turn.id === record.turn.id)) {
    return 'payload /outcome/readReceipt does not name the current finished turn';
  }
  const status = statusOf(record);
  return entity(message, record.id) ?? parentage(record.identity, record.parent) ?? authority(record.identity, record.ordering) ??
    (repeated(record.outcome.notices.map(notice => notice.id)) ? 'payload /outcome/notices duplicate id' : undefined) ??
    (repeated(record.unavailable.map(item => item.dimension)) ? 'payload /unavailable duplicate dimension' : undefined) ??
    repeatedCompanion(record.companions) ??
    (status.class === record.status.class && status.detail === record.status.detail ? undefined : 'payload /status not the status of the claims');
};
const checkLifecycle: PayloadCheck = message => {
  const observation = message.data as LifecycleObservation;
  if (message.subject !== sessionEntityId(observation.identity)) return 'envelope /subject not the session';
  if ('resume' in observation.event) {
    const start = observation.event.resume.startedAtMs;
    if (start > observation.observedAtMs || (observation.event.kind === 'turn-started' && start !== observation.observedAtMs)) {
      return 'payload /event/resume does not match the observed start';
    }
  }
  if ('continuation' in observation.event && observation.turn.status === 'known' &&
    observation.event.continuation.previousTurnId === observation.turn.id) return 'payload /turn matches its predecessor';
  return parentage(observation.identity, observation.parent) ?? authority(observation.identity, observation.ordering) ?? repeatedCompanion(observation.companions);
};
const checkOccurrence: PayloadCheck = message => {
  const occurrence = message.data as AgentOccurrence;
  if (occurrence.session !== sessionEntityId(occurrence.identity)) return 'payload /session not the identity key';
  if (message.subject !== occurrence.session) return 'envelope /subject not the session';
  return authority(occurrence.identity, occurrence.ordering);
};
// A raised item belongs to the observation's turn; a cleared one keeps the turn it was raised on.
const checkRaised: PayloadCheck = message => {
  const raised = message.data as AttentionRaised;
  return checkOccurrence(message) ?? (sameId(raised.attention.turn, raised.turn) ? undefined : 'payload /attention/turn not the observed turn');
};
// A Desktop snapshot's subject is its feed, and it names each thread once: the schema refuses a repeated unread or
// archived ID, and this check a repeated title ID, which `uniqueItems` cannot state.
const checkDesktopMetadata: PayloadCheck = message => {
  const snapshot = message.data as DesktopMetadataSnapshot;
  if (message.subject !== desktopFeedId(snapshot.feed)) return 'envelope /subject not the feed';
  return repeated(snapshot.titles.map(title => title.id)) ? 'payload /titles duplicate id' : undefined;
};
// A Volcano snapshot's subject is its feed, and only a connected link has a reading.
const checkVolcanoObservation: PayloadCheck = message => {
  const snapshot = message.data as VolcanoObservation;
  if (message.subject !== volcanoFeedId(snapshot.feed)) return 'envelope /subject not the feed';
  return snapshot.link !== 'connected' && snapshot.reading !== null ? 'payload /reading on a link that is not connected' : undefined;
};
const checkEntity: PayloadCheck = message => entity(message, message.data.id);
const checkAutomationDefinition: PayloadCheck = message =>
  message.source === CORE_SOURCE ? checkEntity(message) : 'envelope automation definitions belong to the core';
// An operation's entity is its request's, and its command is its family's.
const checkOperation: PayloadCheck = message => {
  const record = message.data as OperationRecord;
  const verb = record.family.lastIndexOf('-');
  return entity(message, record.id) ?? (record.id === operationEntityId(record.requestId) ? undefined : 'payload /id not the request\'s entity')
    ?? (verb > 0 && record.command === `org.bunny.${record.family.slice(0, verb)}.${record.family.slice(verb + 1)}.requested` ? undefined : 'payload /command not the family\'s');
};
// Only the core acknowledges an outcome, and the acknowledgment's subject is the outcome's message ID.
const checkRecorded: PayloadCheck = message => {
  if (message.source !== CORE_SOURCE) return 'envelope /source not the core';
  return message.subject === (message.data as OutcomeRecorded).id ? undefined : 'envelope /subject not the outcome id';
};
// A moment goes to one device, named by its subject.
const checkMoment: PayloadCheck = message => routedSubject('device')(message) ??
  ((message.data as MomentPlayRequest).startAtMs > Date.parse(message.time) + MOMENT_MAX_LEAD_MS ?
    `payload /startAtMs more than ${MOMENT_MAX_LEAD_MS} ms after time` : undefined);

const checkArtSchedule: PayloadCheck = message => {
  const record = message.data as ArtScheduleRecord;
  if (message.source !== 'bunny/core' || message.subject !== 'art') return 'envelope art schedule belongs to the core';
  if (record.policy.wakingStartMinute === record.policy.wakingEndMinute) return 'payload /policy waking interval is empty';
  if (record.notice !== null && (record.notice.expiresAtMs <= record.notice.startAtMs
    || record.notice.expiresAtMs > Math.min(record.notice.startAtMs + 30_000, record.notice.forecast.staleAtMs, record.notice.forecast.forecastEndAtMs)))
    return 'payload /notice expiry exceeds the factual browser hold';
  return undefined;
};

const checkNoticeMoment: PayloadCheck = message => {
  const data = message.data as MomentPlayRequest, now = Date.parse(message.time);
  return checkMoment(message) ?? (data.notice === undefined ? undefined
    : rainNoticeIssue(data.notice, now) ?? rainNoticeRefusal(data.notice, data, now)?.error.detail);
};
// The command goes to the session it acknowledges or recovers, whose entity ID is a SHA-256 hash.
const checkSessionSubject: PayloadCheck = message => /^[0-9a-f]{64}$/.test(message.subject) ? undefined : 'envelope /subject not a session id';
const checkSessionLabel: PayloadCheck = message => {
  const {label} = message.data as SessionLabelSetRequest;
  return checkSessionSubject(message) ?? (label !== null && /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(label)
    ? 'payload /label not Unicode scalar values' : undefined);
};

/** Checks encoding and PNG header bounds without running an image decoder on the bus thread. */
const checkPlaybackArtwork: PayloadCheck = message => {
  const entity = checkEntity(message);
  if (entity !== undefined) return entity;
  const {artwork} = message.data as PlaybackState;
  if (artwork?.status !== 'ready') return undefined;
  const bytes = Buffer.from(artwork.base64, 'base64');
  if (bytes.length > 65_536 || bytes.toString('base64') !== artwork.base64 || bytes.length < 33 ||
      !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      bytes.readUInt32BE(16) !== artwork.width || bytes.readUInt32BE(20) !== artwork.height) {
    return 'payload /artwork invalid bounded PNG encoding or dimensions';
  }
  return undefined;
};

/** Every core family, in registration order: the session schema holds definitions the other agent families use. */
export const coreFamilies: readonly CoreFamily[] = [
  define('session', 'state', 'org.bunny.session.updated', checkSession),
  define('session', 'state', 'org.bunny.session.updated', checkSession, '2.1'),
  define('session', 'state', 'org.bunny.session.updated', checkSession30, '3.0'),
  define('session', 'state', 'org.bunny.session.updated', checkSession30, '3.1'),
  define('session', 'state', 'org.bunny.session.updated', checkSession30, '3.2'),
  define('mode', 'state', 'org.bunny.mode.updated', checkEntity),
  define('mode', 'state', 'org.bunny.mode.updated', message => checkEntity(message) ?? (normalizeModeState(message.data) === undefined ? 'payload mode choices are invalid' : undefined), '2.1'),
  define('automation-rule', 'state', 'org.bunny.automation-rule.updated', checkAutomationDefinition),
  define('automation-routine', 'state', 'org.bunny.automation-routine.updated', checkAutomationDefinition),
  define('automation-settings', 'state', 'org.bunny.automation-settings.updated', checkAutomationDefinition),
  define('automation-interrupt-set', 'state', 'org.bunny.automation-interrupt-set.updated', checkAutomationDefinition),
  define('power-limit', 'state', 'org.bunny.power-limit.updated', message=>{
    const issue=checkEntity(message);if(issue!==undefined)return issue;
    const record=message.data as PowerLimitRecord;
    if(record.deadlineMs!==(record.startedAtMs===null?null:record.startedAtMs+record.durationMs))return 'power-limit deadline must retain its original start';
    if(!record.enabled&&record.status!=='disabled'||record.enabled&&record.status==='disabled')return 'power-limit enabled/status mismatch';
    if((record.status==='armed'||record.status==='due')&&record.startedAtMs===null)return 'timed limit requires a known start';
    return undefined;
  }),
  define('inbox-item', 'state', 'org.bunny.inbox-item.updated', checkEntity),
  define('inbox-item', 'state', 'org.bunny.inbox-item.updated', message => {
    const checked = checkEntity(message);
    const {item} = message.data as InboxItem;
    return checked ?? (item.result === 'conflict' && !['succeeded', 'failed'].every(result => item.outcomes?.some(outcome => outcome.result === result) === true)
      ? 'payload /item/outcomes must retain opposite definitive results' : undefined);
  }, '2.1'),
  define('inbox-handle', 'command', 'org.bunny.inbox.handle.requested', routedSubject('routing')),
  define('playback', 'state', 'org.bunny.playback.updated', checkEntity),
  define('playback', 'state', 'org.bunny.playback.updated', checkPlaybackArtwork, '2.1'),
  define('operation', 'state', 'org.bunny.operation.updated', checkOperation),
  define('art-targets', 'state', 'org.bunny.art-targets.updated', message => {
    const {targets} = message.data as ArtTargets;
    return message.source === CORE_SOURCE && new Set(targets.map(item => item.target)).size === targets.length
      ? entity(message, 'art') : 'art display routing IDs must be distinct and supplied by the core';
  }),
  define('art-show-effects', 'state', 'org.bunny.art-show-effects.updated', message => {
    const record = message.data as ArtShowEffects;
    return message.source === CORE_SOURCE && record.id === operationEntityId(record.requestId)
      ? entity(message, record.id) : 'envelope art show effects belong to the core';
  }),
  define('lifecycle', 'occurrence', 'org.bunny.lifecycle.observed', checkLifecycle),
  define('lifecycle', 'occurrence', 'org.bunny.lifecycle.observed', checkLifecycle, '2.2'),
  define('lifecycle', 'occurrence', 'org.bunny.lifecycle.observed', checkLifecycle, '2.3'),
  define('lifecycle', 'occurrence', 'org.bunny.lifecycle.observed', checkLifecycle, '2.4'),
  define('lifecycle', 'occurrence', 'org.bunny.lifecycle.observed', checkLifecycle, '2.5'),
  define('lifecycle', 'occurrence', 'org.bunny.lifecycle.observed', checkLifecycle, '2.6'),
  define('lifecycle', 'occurrence', 'org.bunny.lifecycle.observed', checkLifecycle, '2.7'),
  define('desktop-metadata', 'occurrence', 'org.bunny.desktop-metadata.observed', checkDesktopMetadata),
  define('volcano-observation', 'occurrence', 'org.bunny.volcano-observation.observed', checkVolcanoObservation),
  define('attention-raised', 'occurrence', 'org.bunny.attention.raised', checkRaised),
  define('attention-raised', 'occurrence', 'org.bunny.attention.raised', checkRaised, '2.1'),
  define('attention-cleared', 'occurrence', 'org.bunny.attention.cleared', checkOccurrence),
  define('attention-cleared', 'occurrence', 'org.bunny.attention.cleared', checkOccurrence, '2.1'),
  define('turn-ended', 'occurrence', 'org.bunny.turn.ended', checkOccurrence),
  define('turn-ended', 'occurrence', 'org.bunny.turn.ended', checkOccurrence, '2.1'),
  define('session-ended', 'occurrence', 'org.bunny.session.ended', checkOccurrence),
  define('moment-ended', 'occurrence', 'org.bunny.moment.ended'),
  define('outcome-recorded', 'occurrence', 'org.bunny.outcome.recorded', checkRecorded),
  define('mode-set', 'command', 'org.bunny.mode.set.requested'),
  define('mode-override-set', 'command', 'org.bunny.mode-override.set.requested', routedSubject('routing')),
  define('moment-play', 'command', 'org.bunny.moment.play.requested', checkMoment),
  define('moment-play', 'command', 'org.bunny.moment.play.requested', checkMoment, '2.1'),
  define('moment-play', 'command', 'org.bunny.moment.play.requested', checkNoticeMoment, '2.2'),
  define('moment-play', 'command', 'org.bunny.moment.play.requested', checkMoment, '2.3'),
  define('notice-acknowledge', 'command', 'org.bunny.notice.acknowledge.requested', checkSessionSubject),
  define('approval-recover', 'command', 'org.bunny.approval.recover.requested', checkSessionSubject),
  define('notice-clear', 'command', 'org.bunny.notice.clear.requested', checkSessionSubject),
  define('session-label-set', 'command', 'org.bunny.session-label.set.requested', checkSessionLabel),
  define('playback-control', 'command', 'org.bunny.playback.control.requested', routedSubject('routing')),
  define('reachy-dispatch', 'command', 'org.bunny.reachy.dispatch.requested', message => message.subject === 'reachy' ? undefined : 'Reachy dispatch subject mismatch'),
  define('microduck-dispatch', 'command', 'org.bunny.microduck.dispatch.requested', message => message.subject === 'microduck' ? undefined : 'MicroDuck dispatch subject mismatch'),
  ...companionFamilies,
  ...codingFamilies,
  ...visualFamilies,
  ...musicCaptureFamilies,
  ...musicLightingFamilies,
  ...musicPlaybackFamilies,
  ...artFamilies,
  define('art-schedule', 'state', 'org.bunny.art-schedule.updated', checkArtSchedule),
  // The owner's on-demand show (Hub #1581). The core answers only its own `hub` subject and refuses any other with `not-found`.
  define('art-show', 'command', 'org.bunny.art.show.requested', routedSubject('routing')),
  define('art-show', 'command', 'org.bunny.art.show.requested', message => {
    const {guards, targets} = message.data as ArtShowRequest;
    const physical = targets.filter(target => target !== 'browser');
    return guards?.length === physical.length && physical.every(target => guards.some(item => item.target === target))
      ? routedSubject('routing')(message) : 'every selected display needs one identity guard';
  }, '2.1'),
  ...assistantFamilies,
  ...beamLibraryFamilies,
  ...lightingLayoutFamilies,
  ...playbackLayoutFamilies,
  ...apartmentZoneFamilies,
  ...homeLayoutFamilies,
];

/**
 * Registers every core family with its checks. A family's messages must use its kind and type. Their replies,
 * outcomes, removals and sync messages use the payloads the profile owns.
 */
export function registerCoreFamilies(validator: MessageValidator): void {
  registerFamilies(validator, coreFamilies);
}

let shared: MessageValidator | undefined;
/**
 * The process's one sealed validator with exactly the core families, compiled on first use. Compiling them takes Ajv
 * about 50 ms on a fast machine, and a runtime that gave each of its parts its own copy blocked its event loop for
 * seconds while starting (Hub #1503). An owner that needs more families builds its own validator. The result offers
 * only `validate`, so code that would register on the sealed instance, and throw while an owner starts, does not
 * compile (Hub #1537).
 */
export function coreValidator(): Pick<MessageValidator, 'validate'> {
  if (shared === undefined) {
    const validator = new MessageValidator();
    registerCoreFamilies(validator);
    shared = validator.seal();
  }
  return shared;
}
