import type {DeviceHistoryQuery, DeviceHistorySnapshot} from '@jimmie-potts/event-contracts/v2/assistant-actions';
import {readReceiptValidator, type Lifecycle21Observation} from '@jimmie-potts/event-contracts/v2/read-receipts';
import {isReadReceipt, receiptQualification} from '../read-receipts/qualification.js';
// The agent-session core (Hub #831, ADR 0012): the one owner of agent sessions in the runtime, as the source `bunny/core`.
// It keeps the sessions in the core store, takes hooks' 2.0 `lifecycle` observations through its session logic (#1865,
// `session/`), publishes
// each committed change as `session` state, removal and occurrence messages, serves `session` through sync and answers
// `notice-acknowledge` and tracked operator labels. It is first in the runtime's module list and registers everything
// on the bus before its first
// await, so a module that starts after it syncs from it, or republishes to it, finds it listening (#882). Its action
// dispatcher, tracker and outcome intake (#782, tracker.ts) and its history (history.ts) are its own; parts that later
// stories add, such as #923's inbox, join through `CorePart` and derive their rows from each tracked action's change.
// Its own `operation` family (Hub #922, operation-records.ts) is the first such part: each tracked action's latest state.
import type {DatabaseSync} from 'node:sqlite';
import {errorBody, type ErrorBody, type ErrorCode, type Message} from '@jimmie-potts/event-contracts/v2';
import {
  sessionEntityId, type ApprovalRecoverRequest, type NoticeAcknowledgeRequest, type NoticeClearRequest, type SessionLabelSetRequest, type Session30Record,
} from '@jimmie-potts/event-contracts/v2/families';
import {recordLog, Outcome as OutcomeWord, type BunnyModule, type Cancel, type Clock, type Command, type LogFields, type Logger, type ModuleContext, type ModuleScheduler, type ModuleTool,
  type Reply, type Sdk, type Snapshot, type StateDraft, type SyncRequest,
} from '@jimmie-potts/sdk';
import {prepareHistoryIndexes, type PendingHistory} from './history-migration.js';
import {DEFAULT_HISTORY_RULES, type HistoryFilter, type HistoryPage, type HistoryRow, type HistoryRules} from './history.js';
import type {HistoryDevice} from './history-alarm.js';
import {inboxTool, historyTool, devicePowerHistoryTool} from './read-tools.js';
import {NATIVE_SOURCE, PROVIDERS} from '@jimmie-potts/event-contracts/v2/sources';
import {InboxRecords} from './inbox.js';
import {OperationRecords} from './operation-records.js';
import {ModePart} from './mode.js';
import {LightingLayoutPart} from './lighting-layout.js';
import {ApartmentZonesPart} from './apartment-zones.js';
import {BeamLibraryPart} from './beam-library.js';
import {PlaybackLayoutPart} from './playback-layout.js';
import {HomeLayoutPart} from './home-layout.js';
import {AutomationError} from './automation.js';
import {MusicCapturePart} from './music-capture.js';
import {MusicLightingPart} from './music-lighting.js';
import {ArtPart} from './art-part.js';
import {ArtShowPart} from './art-show.js';
import {CompanionPart} from './companion-part.js';
import {AutomationPart, type AutomationControls} from './automation-part.js';
import {definitionFactFields, holdsAutomationSecret, isAutomationDefinitionFact, isAutomationDefinitionSchema, isAutomationDefinitionType, type HoldsAutomationSecret} from './automation-definitions.js';
import type {Redactions} from '../log.js';
import type {AutomationDevice} from './automation-devices.js';
import type {ArtCatalogRead} from './art-catalog.js';
import type {ModeParticipant} from './mode-participants.js';
import type {Operation} from './operations.js';
import {Tracker, type Action, type ActionAnswer, type CoreActions, type CoreOperatorActions, type Tracked} from './tracker.js';
import {CORE_MODULE} from '../host.js';
import {Backoff} from './backoff.js';
import {LIFECYCLE_TYPE} from './schemas.js';
import {sessionSchemaOf} from '@jimmie-potts/event-contracts/v2/session';
import {DEFAULT_CONSUMERS, type Consumer} from './session/model.js';
import {CoreStore, type CoreTransaction, type Deriver, type SessionOutcome} from './store.js';
import {admitRuntimeOwnership, assertRuntimeOwnership, bindRuntimeOwnership, ownershipUnavailable, type CoreOwnership, type RuntimeOwnership} from '../runtime-ownership.js';
import {readRoomContent} from './room-models.js';
import {readApartmentContent} from '../apartment/content.js';

export {CORE_MODULE, DEFAULT_CONSUMERS, type Consumer};
/**
 * The first wait before the core tries again after a failed commit, to commit what fell due or to open its store; each
 * further failure doubles it, up to `RETRY_MAX_MS`.
 */
export const REFRESH_RETRY_MS = 1000;
export const RETRY_MAX_MS = 60_000;
/** While the store keeps failing, the core summarizes the condition at most this often (ADR 0012, "Repetition"). */
export const SUMMARY_MS = 60_000;
const MAX_DELAY_MS = 2_147_483_647;
const MAX_DURATION_MS = 86_400_000;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** What the core gives one of its parts. */
export interface CoreHandle {
  /** The core's participant, `bunny/core`. */
  readonly sdk: Sdk;
  readonly log: Logger;
  readonly clock: Clock;
  /** The initial open attempt has finished. Storage may still be backing off
   * after a capacity failure. A transaction then refuses with unavailable. */
  readonly ready: Promise<void>;
  /** How the core took a message with this `(source, id)` before: `new`, an exact `duplicate`, or a `conflict`. */
  received(message: Message<unknown>): 'new' | 'duplicate' | 'conflict';
  /** Runs `work` in one transaction of the core store, once it is open; its messages go out after the commit. */
  transaction<R>(work: (tx: CoreTransaction) => R): Promise<R>;
  /** Sends one tracked action through the core's dispatcher (#782), as automation, moments and the Hub mode do. */
  dispatch(action: Action): Promise<ActionAnswer>;
  /** The tracked action with this request ID, if any. */
  operation(requestId: string): Operation | undefined;
}

/**
 * A part of the core with rows of its own in the core store: the extension point for #923's inbox and later core
 * stories. Its changes commit in the core store's transactions and go out through the core's outbox, and history keeps
 * what it publishes.
 */
export interface CorePart {
  /** The families it serves through the core's sync. Their records use the core's revision. */
  readonly families?: readonly string[];
  /** Creates its tables, once the core holds its store. */
  open?(database: DatabaseSync): void;
  /** Its current states of the requested families, for a sync. */
  states?(families: readonly string[]): StateDraft[];
  /** Rows it derives from each committed core change, in that change's transaction. */
  readonly derive?: Deriver;
  /**
   * Rows it derives from each change of a tracked action (#782), in that change's transaction: #923 turns failed,
   * expired, uncertain and conflicting results into inbox items.
   */
  readonly tracked?: Tracked;
  /** Starts its own intake on the core's participant. The core calls it before its first await. */
  start?(core: CoreHandle): Promise<unknown>;
}

export type CoreOptions = {
  /** The parts that later stories add, and test stand-ins for them. */
  parts?: readonly CorePart[];
  /** The consumers acknowledgments are recorded for. Defaults to `DEFAULT_CONSUMERS`. */
  consumers?: readonly Consumer[];
  /** Runs right after each commit, before anything is published. Crash tests kill the process here. */
  beforePublish?: () => void;
  /** How many `operation` records the core keeps (Hub #922). Defaults to `MAX_OPERATION_RECORDS`; tests lower it. */
  operationLimit?: number;
  /** Bounded schedule choice; deterministic fixture injection, never a runtime configuration field. */
  artScheduleChoice?: () => number;
  /**
   * The music capture part's monotonic clock in milliseconds, which it checks the context's wall clock against.
   * Defaults to `performance.now()`. Tests that run the runtime on a manual clock pass one that advances with it; never
   * a runtime configuration field.
   */
  monotonic?: () => number;
  /**
   * Each family's bookkeeping members and the families each module publishes on a poll, which history keeps repeated
   * readings and gaps by (#1772). The shipped list passes the contracts package's and every registration's; without
   * it, history uses the contracts package's members and no polled family.
   */
  history?: HistoryRules;
};

/** The consumer a source may acknowledge for: the last segment of its source, such as `pixoo` for `bunny/modules/pixoo`. */
export const consumerOf = (source: string): string => source.slice(source.lastIndexOf('/') + 1);

type Refusal = {code: ErrorCode; detail: string};

/** Each registry code's registered reason, as the runtime's records name it (src/runtime.ts `REGISTRY_REASONS`). */
const REASONS: Partial<Record<ErrorCode, string>> = {
  'invalid-request': 'invalid-input', 'invalid-message': 'invalid-input', 'too-large': 'oversize', 'unsupported-version': 'unsupported-version',
  'unknown-schema': 'invalid-input', 'not-found': 'invalid-input', 'forbidden': 'unauthorized', 'duplicate-conflict': 'duplicate',
  'capacity': 'busy', 'unavailable': 'unavailable',
};
const refused = (code: ErrorCode): LogFields => ({'bunny.outcome': OutcomeWord.rejected, 'bunny.code': code, ...(REASONS[code] === undefined ? {} : {'bunny.reason': REASONS[code]})});
const requestField = (requestId: unknown): LogFields => typeof requestId === 'string' && REQUEST_ID.test(requestId) ? {'bunny.request.id': requestId} : {};
const MESSAGE_ID = /^[A-Za-z0-9_.-]{1,128}$/;
const SOURCE = /^bunny(?:\/[a-z0-9][a-z0-9-]*)+$/;
const KINDS: readonly string[] = ['state', 'removal', 'occurrence', 'command', 'reply', 'outcome', 'sync-request', 'sync-completed'];
/** A received message's identifying fields, each only when it is well formed, so a refused message's record is still written. */
const messageFields = (message: Message<unknown>): LogFields => ({
  ...(typeof message.source === 'string' && SOURCE.test(message.source) && message.source.length <= 256 ? {'bunny.participant': message.source} : {}),
  ...(typeof message.id === 'string' && MESSAGE_ID.test(message.id) ? {'bunny.message.id': message.id} : {}),
  ...(typeof message.kind === 'string' && KINDS.includes(message.kind) ? {'bunny.message.kind': message.kind} : {}),
});

/** The longest text a `sessions` call may search for. */
const MAX_QUERY = 120;

/**
 * The core's MCP read tool (module API 1.2, Hub #835), `core_sessions`: the sessions it holds, as the old Hub's
 * `hub_sessions` read them, optionally only one provider's and those whose label, title, project or session ID holds
 * `q`, ignoring case. Reading changes nothing, acknowledges nothing and proves no readership.
 */
function sessionsTool(records: () => Promise<{revision: number; sessions: readonly Session30Record[]} | undefined> | undefined): ModuleTool {
  return {
    name: 'sessions',
    description: 'Read the agent sessions the core holds, optionally only one provider\'s and those whose label, title, project or session ID contains q, ignoring case. '
      + 'Each is a session/3.0 record, or session/3.1 for a native B.U.N.N.Y. assistant conversation (provider bunny) and session/3.2 when it also names its companions, whose status is the hub\'s shared status, a class (needs-owner, working, finished, quiet or unknown) with a detail, '
      + 'beside its work, attention, outcome and relationship claims, each confirmed or unconfirmed. Each record carries its revision, which approval recovery '
      + 'takes as expectedRevision. Reading changes nothing, acknowledges nothing and proves no readership.',
    input: {type: 'object', additionalProperties: false, properties: {q: {type: 'string', maxLength: MAX_QUERY}, provider: {enum: [...PROVIDERS]}}},
    output: {type: 'object', additionalProperties: false, required: ['revision', 'sessions'], properties: {revision: {type: 'integer', minimum: 0}, sessions: {type: 'array'}}},
    read: async ({q, provider}) => {
      const held = await records();
      if (held === undefined) return errorBody('unavailable', {detail: 'the core is not serving its sessions now'});
      const query = typeof q === 'string' ? q.toLowerCase() : '';
      const sessions = held.sessions.filter(record => (provider === undefined || record.identity.provider === provider) &&
        [record.label?.value, record.title?.value, record.project, record.identity.sessionId].some(text => text?.toLowerCase().includes(query) === true));
      return {revision: held.revision, sessions};
    },
  };
}

/** The core as the runtime hosts it: a module, with its dispatcher for the gateway's action routes (#782). */
export interface CoreModule extends BunnyModule {
  readonly actions: CoreActions;
  readonly automation: AutomationControls;
  readonly operatorActions: CoreOperatorActions;
  /** Internal qualified host admission bridge; assignment sends nothing. */
  setModeParticipants(participants: readonly ModeParticipant[]): void;
  setAutomationDevices(devices:readonly AutomationDevice[]):Promise<void>;
  /** Binds the runtime's live secret registry before opening the owner store. */
  setAutomationRedactions(redactions: Redactions): void;
  /** The host binds its reader of the art owner's retained catalog for owner shows (Hub #1584); binding sends nothing. */
  setArtCatalog(read: ArtCatalogRead): void;
  /** The host binds only the fixed Music producer connection lifetime. */
  setMusicCaptureRetirement(retire: () => void): void;
  /** Host admission names the machine IDs available to the history alarm before start. */
  setHistoryDevices?(devices: readonly HistoryDevice[]): void;
  followCodingSelection(): void;
  /**
   * Retained history's filtered read, and the rules this core's history keeps by (#1772): each family's bookkeeping
   * members and the polled families, as the core was built with them, so an entry point's tests can show which (#1795).
   * `page` is the gateway's read: the rows with the open spans of the entities that have a change row among them (#1773).
   */
  readonly history: {read: (filter: HistoryFilter) => HistoryRow[] | ErrorBody; page: (filter: HistoryFilter) => Promise<HistoryPage | ErrorBody> | ErrorBody; devicePower: (query: DeviceHistoryQuery) => DeviceHistorySnapshot | ErrorBody; readonly rules: HistoryRules};
}

/** Whether a hosted module is the core, whose dispatcher the gateway's action routes call. */
export const isCoreModule = (module: BunnyModule): module is CoreModule => module.manifest.name === CORE_MODULE && 'actions' in module;

// Structural module names cannot convey early data ownership.
const factoryStarts = new WeakMap<object, CoreModule>();
const factoryCores = new WeakMap<CoreModule, {
  bind(token: RuntimeOwnership): void; ownership(): CoreOwnership | undefined;
  prepare(root: string): Promise<void>;
}>();

/** Internal future entrypoint bridge. The core must be the original, not a structural copy. */
export function bindCoreRuntimeOwnership(core: CoreModule, token: RuntimeOwnership): void {
  const factory = factoryCores.get(core);
  if (factory === undefined) throw ownershipUnavailable();
  factory.bind(token);
}
/** Reserves every bound owner synchronously before waiting for any path checks. */
export async function admitBoundCoreOwnership(modules: readonly BunnyModule[], stateDir: string): Promise<void> {
  for (const module of modules) {
    // Inspect function identity without taking an invocable unbound method.
    const start: unknown = Reflect.get(module, 'start');
    const original = typeof start === 'function' ? factoryStarts.get(start) : undefined;
    if (original !== undefined && original !== module && factoryCores.get(original)?.ownership() !== undefined) throw ownershipUnavailable();
  }
  const admissions = modules.flatMap(module => {
    const binding = factoryCores.get(module as CoreModule)?.ownership();
    return binding === undefined ? [] : [admitRuntimeOwnership(binding, stateDir)];
  });
  await Promise.all(admissions);
}

/** Called only for the admitted core, before any module can open its database. */
export async function prepareCoreHistory(module: BunnyModule, stateDir: string): Promise<void> {
  if (!isCoreModule(module)) return;
  const start: unknown = Reflect.get(module, 'start');
  const original = typeof start === 'function' ? factoryStarts.get(start) : undefined;
  const factory = factoryCores.get(original ?? module);
  await factory?.prepare(stateDir);
}

/** The core as a module of the runtime's fixed list. Its `create` and `simulate` are the same: it reaches no device. */
export function createCoreModule(options: CoreOptions = {}): CoreModule {
  let core: Core | undefined;
  let contentContext: ModuleContext | undefined;
  let ownership: CoreOwnership | undefined;
  let pendingHistory: PendingHistory | undefined;
  let started = false;
  let redactions: Redactions | undefined;
  const containsAutomationSecret: HoldsAutomationSecret = data => redactions !== undefined && holdsAutomationSecret(redactions, data);
  let historyDevices: readonly HistoryDevice[] = [];
  const automation = (): AutomationControls => {
    if (core === undefined) throw new AutomationError('unavailable', 503);
    return core.automation;
  };
  const routines=()=>{
    const controls=automation().routines;
    if(controls===undefined) throw new AutomationError('unavailable',503);
    return controls;
  };
  const limits=()=>{const value=automation().limits;if(value===undefined)throw new AutomationError('unavailable',503);return value;};
  const artSchedule=()=>{const value=automation().artSchedule;if(value===undefined)throw new AutomationError('unavailable',503);return value;};
  const art=()=>{const value=automation().art;if(value===undefined)throw new AutomationError('unavailable',503);return value;};
  const module = {
    manifest: {name: CORE_MODULE, apiVersion: '1.3',
      content: async (ref, request) => {
        const context = contentContext;
        if (context === undefined || context.signal.aborted) return errorBody('unavailable');
        const files = () => context.files();
        return await readApartmentContent(files, ref, context.signal, request) ?? readRoomContent(files, ref, context.signal, request);
      },
      tools: [sessionsTool(() => core?.sessions()),
      inboxTool(() => core?.inbox()), historyTool(filter => core?.historyPage(filter)), devicePowerHistoryTool(query => core?.devicePowerHistory(query))]},
    start: (context: ModuleContext) => {
      if (ownership !== undefined) {
        if (started) throw ownershipUnavailable();
        assertRuntimeOwnership(ownership);
      }
      started = true;
      contentContext = context;
      core = new Core(context, options, historyDevices, ownership, containsAutomationSecret, pendingHistory);
      return core.start();
    },
    stop: () => core?.stop(),
    history: {read: filter => core?.history(filter) ?? errorBody('unavailable', {detail: 'the core has not started'}),
      page: filter => core?.historyPage(filter) ?? errorBody('unavailable', {detail: 'the core has not started'}),
      devicePower: query => core?.devicePowerHistory(query) ?? errorBody('unavailable'), rules: options.history ?? DEFAULT_HISTORY_RULES},
    // Hosts may capture controls before start; calls resolve the currently serving core.
    automation: {
      artSchedule:{get:()=>artSchedule().get(),save:(value,parent)=>artSchedule().save(value,parent)},
      art:{targets:approval=>art().targets(approval),targetAvailability:()=>art().targetAvailability?.()??[],present:(plan,permit,parent)=>art().present(plan,permit,parent)},
      limits:{list:()=>limits().list(),get:id=>limits().get(id),save:(id,value,parent)=>limits().save(id,value,parent),settled:()=>limits().settled()},
      routines:{list:()=>routines().list(),get:id=>routines().get(id),create:(value,owner,context)=>routines().create(value,owner,context),
        update:(id,value,context)=>routines().update(id,value,context),setEnabled:(id,enabled,context)=>routines().setEnabled(id,enabled,context),
        remove:(id,context)=>routines().remove(id,context),run:(id,parent)=>routines().run(id,parent),preview:id=>routines().preview(id),settled:()=>routines().settled()},
      rules: () => automation().rules(), rule: id => automation().rule(id),
      create: (value, owner, authorize, context) => automation().create(value, owner, authorize, context),
      update: (id, value, authorize, context) => automation().update(id, value, authorize, context),
      setEnabled: (id, enabled, context) => automation().setEnabled(id, enabled, context), remove: (id, context) => automation().remove(id, context),
      interruptSet: () => automation().interruptSet(), replaceInterruptSet: (value, context) => automation().replaceInterruptSet(value, context),
      settings: () => automation().settings(), replaceSettings: (value, context) => automation().replaceSettings(value, context),
      settled: () => automation().settled(), log: (limit, before) => automation().log(limit, before),
    },
    actions: {dispatch: action => core?.dispatch(action) ?? Promise.resolve(errorBody('unavailable', {detail: 'the core has not started'}))},
    operatorActions: {dispatch: action => core?.dispatchOperator(action) ?? Promise.resolve(errorBody('unavailable', {detail: 'the core has not started'}))},
    setAutomationRedactions: registry => { redactions = registry; },
    setHistoryDevices: devices => { historyDevices = devices; },
    followCodingSelection: () => core?.followCodingSelection(),
    setAutomationDevices:devices=>{
      if(core===undefined) throw new Error('core-not-started');
      return core.setAutomationDevices(devices);
    },
    setMusicCaptureRetirement: retire => {core?.setMusicCaptureRetirement(retire);},
    setArtCatalog: read => {
      if (core === undefined) throw new Error('core-not-started');
      core.setArtCatalog(read);
    },
    setModeParticipants: participants => {
      if (core === undefined) throw new Error('core-not-started');
      core.setModeParticipants(participants);
    },
  } satisfies CoreModule;
  factoryStarts.set(module.start, module);
  factoryCores.set(module, {
    bind: token => {
      if (started || ownership !== undefined) throw ownershipUnavailable();
      bindRuntimeOwnership(token, module);
      ownership = {token, core: module};
    },
    ownership: () => ownership,
    prepare: async root => { pendingHistory = await prepareHistoryIndexes(root, ownership); },
  });
  return module;
}

/**
 * The native assistant source's binding (Hub #505): only its producer, the companions module, may name it, that producer
 * names no other provider, and only it sends `lifecycle/2.2`, `2.3` and `2.4` (Hub #2054), whose inputs no hook sends. A native
 * session is never ended by a runtime end: its conversation and tasks are durable, and only expiry removes its monitoring
 * record. The schemas already refuse, as `invalid-message`, a native identity with another host or source ID and one in a
 * lifecycle version before 2.2, and a native `metadata-observed` before 2.3 or without a title (Hub #2025), so this
 * binding sees only messages the validator accepted.
 */
export function nativeBinding(message: Pick<Message<Lifecycle21Observation>, 'source' | 'dataschema' | 'data'>): 'forbidden' | 'invalid-request' | undefined {
  const native = message.data.identity.provider === NATIVE_SOURCE.provider, producer = message.source === NATIVE_SOURCE.producer;
  if (native !== producer || (NATIVE_SCHEMAS.includes(message.dataschema) && !producer)) return 'forbidden';
  return native && message.data.event.kind === 'runtime-ended' ? 'invalid-request' : undefined;
}
const NATIVE_SCHEMAS: readonly string[] = ['2.2', '2.3', '2.4'].map(version => `https://bunny.invalid/events/lifecycle/${version}`);
/** The sources whose `metadata-observed` the core takes: Codex Desktop's metadata, and the native producer's conversation titles (Hub #2025). */
const METADATA_SOURCES: readonly string[] = ['bunny/modules/codex-desktop', NATIVE_SOURCE.producer];

class Core {
  readonly #automation: AutomationPart;
  readonly #companions = new CompanionPart(action => this.dispatchOperator(action),
    (core, handling) => this.#inbox.handle(core, handling));
  readonly #art: ArtPart;
  setMusicCaptureRetirement(retire: () => void): void {this.#music.setRetirement(retire);}
  get automation(): AutomationControls {return this.#automation.controls;}
  #pendingDevices: readonly AutomationDevice[] | undefined;
  async setAutomationDevices(devices: readonly AutomationDevice[]): Promise<void> {
    // Admission can finish while a full store is backing off. Publish the
    // verified targets only once their transaction can commit.
    if (!this.#store.isOpen) {
      this.#pendingDevices = devices;
      return;
    }
    try {
      await this.#automation.setDevices(devices);
    } catch (error) {
      if (this.#store.takeFailure() !== 'full') throw error;
      this.#pendingDevices = devices;
      this.#storeFailed('capacity');
    }
  }
  setArtCatalog(read: ArtCatalogRead): void {this.#automation.setArtCatalog(read);}
  readonly #mode: ModePart;
  readonly #music: MusicCapturePart;
  readonly #apartmentZones: ApartmentZonesPart;
  readonly #lighting: MusicLightingPart;
  readonly #show: ArtShowPart;
  readonly #sdk: Sdk;
  readonly #log: Logger;
  readonly #clock: Clock;
  readonly #scheduler: ModuleScheduler;
  readonly #store: CoreStore;
  readonly #tracker: Tracker;
  readonly #parts: readonly CorePart[];
  readonly #inbox: InboxRecords;
  readonly #consumers: readonly Consumer[];
  readonly #validator = readReceiptValidator();
  readonly #ready: Promise<void>;
  #opened: () => void = () => {};
  #failed: (error: unknown) => void = () => {};
  /** Current positive Desktop archive evidence only; it expires when its module stops confirming it. */
  readonly #archived = new Map<string, {observedAtMs: number; untilMs: number}>();
  /** Why the store is not open, while it is not, and when to try again. */
  #storeDown: ErrorCode = 'unavailable';
  readonly #reopen = new Backoff(REFRESH_RETRY_MS, RETRY_MAX_MS);
  /** When to try again after a refresh the store refused. */
  readonly #due = new Backoff(REFRESH_RETRY_MS, RETRY_MAX_MS);
  /** Since when the store has refused durable work, and when that was last summarized. */
  #degradedSince: number | undefined;
  #summarizedAt = 0;
  /** The refusals since the condition was last recorded. */
  #unrecorded = 0;
  /** The core's own operations run one at a time, so each commit is the reduction of the one observation under way. */
  #queue: Promise<unknown> = Promise.resolve();
  #timer: Cancel | undefined;
  #stopped = false;
  /** The start under way, which a stop waits for so that a store it opens late is closed too. */
  #starting: Promise<void> | undefined;

  constructor(context: ModuleContext, {parts: added = [], consumers = DEFAULT_CONSUMERS, beforePublish, operationLimit, artScheduleChoice, monotonic, history}: CoreOptions, historyDevices: readonly HistoryDevice[], ownership: CoreOwnership | undefined,
    private readonly holdsAutomationSecret: HoldsAutomationSecret, pendingHistory?: PendingHistory) {
    this.#sdk = context.sdk;
    this.#log = context.log;
    this.#clock = context.clock;
    this.#scheduler = context.scheduler;
    this.#automation = new AutomationPart(context.scheduler, context.signal, artScheduleChoice, holdsAutomationSecret);
    this.#art = new ArtPart((authorization,target,compositionId)=>this.#automation.authorizeAmbient(authorization,target,compositionId));
    // The core's own `operation` family (Hub #922) comes first, then the parts later stories add.
    this.#inbox = new InboxRecords((action, handle) => this.#tracker.dispatchFromInbox(action, handle), () => this.#storeAvailable);
    this.#mode = new ModePart({
      admit: command => this.#tracker.admitOperator(command),
      complete: (tx, command, result) => this.#tracker.completeCore(tx, command, result),
      end: command => this.#tracker.endOperator(command),
    });
    this.#music = new MusicCapturePart({
      admit: command => this.#tracker.admitOperator(command),
      retain: command => this.#tracker.retainCore(command),
      complete: (tx, authority, result) => this.#tracker.completeOwnedCore(tx, authority, result),
      end: command => this.#tracker.endOperator(command),
    }, context.scheduler, monotonic);
    this.#lighting = new MusicLightingPart({
      admit: command => this.#tracker.admitOperator(command),
      complete: (tx, command, result) => this.#tracker.completeCore(tx, command, result),
      end: command => this.#tracker.endOperator(command),
    }, context.scheduler, () => this.#music.activeCapture());
    // The owner's on-demand art show (Hub #1581), admitted as the Hub mode is and run by automation's art plans.
    this.#show = new ArtShowPart({
      admit: command => this.#tracker.admitOperator(command),
      complete: (tx, command, result) => this.#tracker.completeCore(tx, command, result),
      end: command => this.#tracker.endOperator(command),
    }, () => this.#automation.artShow,
    () => recordLog(context.log, 'operation.failed', {'bunny.operation': 'storage', 'bunny.outcome': OutcomeWord.failed, 'bunny.code': 'internal'}));
    const lightingLayout = new LightingLayoutPart({
      admit: command => this.#tracker.admitOperator(command),
      complete: (tx, command, result) => this.#tracker.completeCore(tx, command, result),
      end: command => this.#tracker.endOperator(command),
      changed: (tx, command, before, after) => {homeLayout.reconcileLighting(tx, command, before, after);},
    });
    const beamLibrary = new BeamLibraryPart({
      admit: command => this.#tracker.admitOperator(command),
      complete: (tx, command, result) => this.#tracker.completeCore(tx, command, result),
      end: command => this.#tracker.endOperator(command),
    });
    const playbackLayout = new PlaybackLayoutPart({
      admit: command => this.#tracker.admitOperator(command),
      complete: (tx, command, result) => this.#tracker.completeCore(tx, command, result),
      end: command => this.#tracker.endOperator(command),
    });
    this.#apartmentZones = new ApartmentZonesPart(() => context.files(), {
      admit: command => this.#tracker.admitOperator(command),
      complete: (tx, command, result) => this.#tracker.completeCore(tx, command, result),
      end: command => this.#tracker.endOperator(command),
    });
    const homeLayout = new HomeLayoutPart({
      admit: command => this.#tracker.admitOperator(command),
      complete: (tx, command, result) => this.#tracker.completeCore(tx, command, result),
      end: command => this.#tracker.endOperator(command),
    });
    const parts: readonly CorePart[] = [new OperationRecords(operationLimit), this.#inbox, this.#mode, beamLibrary, lightingLayout, playbackLayout, this.#apartmentZones, homeLayout, this.#automation, this.#companions, this.#art, this.#show, this.#music, this.#lighting, ...added];
    this.#parts = parts;
    this.#consumers = consumers;
    this.#ready = new Promise<void>((resolve, reject) => {
      this.#opened = resolve;
      this.#failed = reject;
    });
    // A start that fails leaves the handlers waiting on `ready` to fail with it, not an unhandled rejection.
    this.#ready.catch(() => {});
    this.#store = new CoreStore({
      get database() { return context.database(); }, clock: context.clock, consumers,
      ...(pendingHistory === undefined ? {} : {pendingHistory}),
      // Archive admission evidence stays specific to Codex Desktop conversations, and lapses when the module stops confirming it.
      archived: (identity, ancestors) => [identity, ...ancestors].some(item => {
        const key = sessionEntityId(item), evidence = this.#archived.get(key);
        if (evidence === undefined) return false;
        if (this.#clock.now() >= evidence.untilMs) {
          this.#archived.delete(key);
          return false;
        }
        return true;
      }),
      ...(ownership === undefined ? {} : {ownership}),
      sdk: {source:context.sdk.source,publishMessage:async(key,message)=>{
        const failed=this.#automation.publishing(message);
        const companionFailed=this.#companions.publishing(message);
        try {return await context.sdk.publishMessage(key,message);} catch(error) {failed();companionFailed();throw error;}
      }},
      statePublication: {
        discard: (message, key) => isAutomationDefinitionFact(key, message) && holdsAutomationSecret(definitionFactFields(key, message)),
        discarded: trace => recordLog(context.log, 'operation.failed',
          {'bunny.operation': 'automation', 'bunny.outcome': OutcomeWord.rejected, 'bunny.code': 'forbidden'}, trace),
      },
      opened: records => { this.#automation.seed(records); this.#companions.seed(records); },
      committed: change => {
        this.#automation.committed(change);
        this.#companions.committed(change);
        return ()=>{this.#automation.publicationEnded(change);this.#companions.publicationEnded(change);};
      },
      derivers: parts.flatMap(part => part.derive ?? []),
      open: [
        database => this.#tracker.open(database),
        ...parts.flatMap(part => part.open === undefined ? [] : [(database: DatabaseSync) => { part.open?.(database); }]),
      ],
      ...(beforePublish === undefined ? {} : {beforePublish}),
      ...(history === undefined ? {} : {history}),
      // Committed is not published (ADR 0012): the change stands, its messages go out at the next commit or start, and
      // the outbox records the refusal as `outbox.deferred`, once per run of refusals.
      log: context.log, trace: context.trace, historyDevices,
    });
    this.#tracker = new Tracker({
      store: this.#store, sdk: context.sdk, log: context.log, trace: context.trace, clock: context.clock, scheduler: context.scheduler,
      files: context.files, currentDevice: id => this.#automation.currentDevice(id),
      registeredDevice: id => this.#automation.registeredDevice(id),
      tracked: parts.flatMap(part => part.tracked ?? []), ready: this.#ready,
      storage: {failed: code => { this.#degraded(code); }, recovered: () => { this.#recovered(); }},
    });
  }

  start(): Promise<void> {
    // Everything registers before the first await: the runtime runs the next module's start once this one awaits.
    const handle: CoreHandle = {
      sdk: this.#sdk, log: this.#log, clock: this.#clock, ready: this.#ready,
      received: message => this.#store.received(message),
      transaction: async work => {
        await this.#ready;
        return this.#store.transaction(work);
      },
      dispatch: action => this.dispatch(action),
      operation: requestId => this.#tracker.operation(requestId),
    };
    const families = ['session', ...this.#parts.flatMap(part => part.families ?? [])];
    const registered: Promise<unknown>[] = [
      this.#sdk.serveSync(families, request => this.#serve(request)),
      this.#sdk.subscribe<Lifecycle21Observation>('bunny.event.lifecycle.*', message => this.#observe(message)),
      this.#sdk.respond<NoticeAcknowledgeRequest>('bunny.cmd.notice-acknowledge.*', command => this.#acknowledge(command)),
      this.#sdk.respond<ApprovalRecoverRequest>('bunny.cmd.approval-recover.*', command => this.#recover(command)),
      this.#sdk.respond<NoticeClearRequest>('bunny.cmd.notice-clear.*', command => this.#clearNotice(command)),
      this.#sdk.respond<SessionLabelSetRequest>('bunny.cmd.session-label-set.*', command => this.#label(command)),
      ...this.#tracker.start(),
      ...this.#parts.flatMap(part => part.start?.(handle) ?? []),
    ];
    this.#starting = (async () => {
      try {
        await Promise.all(registered);
        try {
          await this.#store.open();
        } catch (error) {
          // A full disk at the start, as when the reset fell on one, leaves the core up, refusing durable work until it
          // has room. Anything else, such as a store it cannot read or a lease another runtime holds, fails it.
          if (this.#store.takeFailure() !== 'full') throw error;
          this.#storeFailed('capacity');
        }
        // Let handlers reach the retry path even if the first open ran out
        // of space. Recovery needs the store, so it waits for a successful open.
        if (this.#stopped || !this.#store.isOpen) this.#opened();
        else await this.#recoverStore();
      } catch (error) {
        this.#failed(error);
        throw error;
      }
    })();
    return this.#starting;
  }

  /** Once per successful open, including an open after capacity backoff. */
  async #recoverStore(): Promise<void> {
    // The start transaction marks running work unconfirmed (#1865 step 8), and the records say so at once. If the
    // store refuses, syncs answer `unavailable` until a later refresh succeeds.
    await this.#refresh();
    // What a crash kept from going out goes out now, with its stored `id` and `time`.
    await this.#store.republish().catch(() => {
      // Whatever was not sent stays stored, and goes out with the next commit.
    });
    this.#opened();
    await this.#music.recover();
    await this.#lighting.recover();
    this.#schedule();
    // Every action still pending after a restart waits for its deadline, never to be sent again.
    this.#tracker.resume();
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#timer?.();
    await this.#starting?.catch(() => {});
    this.#timer?.();
    await this.#queue;
    this.#show.close();
    await this.#automation.close();
    this.#companions.close();
    this.#art.close();
    await this.#music.close();
    await this.#lighting.close();
    await this.#tracker.stop();
    await this.#store.drain();
    this.#store.close();
  }

  /** Runs one of the core's operations after those before it. */
  #run<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(work);
    this.#queue = result.catch(() => {});
    return result;
  }

  /** The store could not be opened: refuse with `code` meanwhile, and try again after a capped backoff. */
  #storeFailed(code: ErrorCode): void {
    this.#storeDown = code;
    this.#reopen.failed(this.#clock.now());
    this.#degraded(code);
  }

  /** Retry a failed open or initial target publication after the core's capped backoff. */
  async #ensureStore(): Promise<Refusal | undefined> {
    if (!this.#store.isOpen || this.#pendingDevices !== undefined) {
      const refusal = (): Refusal => ({code: this.#storeDown, detail: this.#storeDown === 'capacity' ? 'the core store is full' : 'the core is not taking changes now'});
      if (!this.#reopen.ready(this.#clock.now())) return refusal();
      try {
        if (!this.#store.isOpen) {
          await this.#store.open();
          if (this.#stopped || !this.#store.isOpen) return refusal();
          await this.#recoverStore();
        }
        if (this.#pendingDevices !== undefined) {
          await this.#automation.setDevices(this.#pendingDevices);
          this.#pendingDevices = undefined;
        }
        this.#reopen.reset();
      } catch {
        this.#storeFailed(this.#store.takeFailure() === 'full' ? 'capacity' : 'unavailable');
        this.#log.debug('operation.failed', {'bunny.operation': 'storage', 'bunny.outcome': 'unavailable', 'bunny.code': this.#storeDown});
        return refusal();
      }
    }
    // A failed start transaction still has to settle before the next session change.
    if (await this.#store.settle()) return undefined;
    const code = this.#store.takeFailure() === 'full' ? 'capacity' : 'unavailable';
    this.#degraded(code);
    return {code, detail: code === 'capacity' ? 'the core store is full' : 'the core is not taking changes now'};
  }

  /**
   * Runs one session change on the open store, mapping a refusal to the registry's terms. A commit the store refused
   * changed nothing, and the store stays open, holding its lock, for the next change.
   */
  async #session(work: () => Promise<SessionOutcome>, saveRefusal?: () => Refusal | undefined): Promise<Extract<SessionOutcome, {ok: true}> | {ok: false; refusal: Refusal}> {
    if (this.#stopped) return {ok: false, refusal: {code: 'unavailable', detail: 'the core is stopping'}};
    const down = await this.#ensureStore();
    if (down !== undefined) return {ok: false, refusal: down};
    const result = await work();
    if (result.ok) {
      if (result.outcome === 'applied' || result.outcome === 'ambiguous') this.#recovered();
      return result;
    }
    const guarded = saveRefusal?.();
    const refusal = guarded ?? this.#refusal(result.code);
    if (guarded !== undefined) this.#store.takeFailure();
    if (result.code === 'storage-failed' && guarded === undefined && !this.#stopped) this.#degraded(refusal.code);
    return {ok: false, refusal};
  }

  /** Why a refused session change was refused, in the registry's terms. */
  #refusal(code: Extract<SessionOutcome, {ok: false}>['code']): Refusal {
    switch (code) {
      case 'capacity':
        return {code: 'capacity', detail: 'the core holds as many sessions as it can'};
      case 'storage-failed':
        // Nothing committed: the store refused the change before anything reported it accepted.
        return this.#store.takeFailure() === 'full' ? {code: 'capacity', detail: 'the core store is full'} : {code: 'internal', detail: 'the core store failed'};
      case 'invalid-request':
        return {code: 'invalid-request', detail: 'the observation is not one the core admits'};
      case 'not-found':
        return {code: 'not-found', detail: 'no such session or notice'};
      case 'revision-conflict':
        return {code: 'revision-conflict', detail: 'the core changed meanwhile'};
      case 'invalid-state':
        return {code: 'invalid-state', detail: 'the session\'s state does not allow it'};
    }
  }

  /**
   * The store refused durable work. Repeated failures log their transition, then a summary at most once a minute
   * (ADR 0012, "Repetition"), never a record per attempt above DEBUG.
   */
  #degraded(code: ErrorCode): void {
    this.#music.storageFailed();
    const now = this.#clock.now();
    const fields = {'bunny.operation': 'storage', 'bunny.outcome': 'unavailable', 'bunny.code': code};
    const record = (extra: LogFields = {}): void => {
      if (code === 'internal') recordLog(this.#log, 'operation.failed', {...fields, ...extra});
      else recordLog(this.#log, 'operation.failed', {...fields, ...extra});
    };
    if (this.#degradedSince === undefined) {
      this.#degradedSince = now;
      this.#summarizedAt = now;
      this.#unrecorded = 0;
      record();
      return;
    }
    this.#unrecorded += 1;
    if (now - this.#summarizedAt < SUMMARY_MS) return;
    this.#summarizedAt = now;
    record({'bunny.duration_ms': Math.min(MAX_DURATION_MS, Math.max(0, now - this.#degradedSince)), 'bunny.attempt_count': this.#unrecorded});
    this.#unrecorded = 0;
  }

  /** A durable change committed again: the condition ends, with one record. */
  #recovered(): void {
    if (this.#degradedSince === undefined) return;
    const duration = Math.min(MAX_DURATION_MS, Math.max(0, this.#clock.now() - this.#degradedSince));
    this.#degradedSince = undefined;
    recordLog(this.#log, 'operation.completed', {'bunny.operation': 'storage', 'bunny.outcome': 'current', 'bunny.duration_ms': duration});
  }

  /**
   * Commits what has fallen due: the start transaction and expiry (design decision 4). A refusal is not fatal: the next attempt waits
   * a capped, doubling backoff, and each one is logged at DEBUG only. True when the records are up to date.
   */
  async #refresh(): Promise<boolean> {
    try {
      if (await this.#store.refresh()) this.#recovered();
      this.#due.reset();
      return true;
    } catch {
      this.#due.failed(this.#clock.now());
      this.#degraded(this.#store.takeFailure() === 'full' ? 'capacity' : 'unavailable');
      this.#log.debug('operation.failed', {'bunny.operation': 'status', 'bunny.outcome': 'unavailable'});
      return false;
    }
  }

  /** Takes one hook observation into the reducer, once by `(source, id)`. */
  async #observe(message: Message<Lifecycle21Observation>): Promise<void> {
    await this.#ready;
    if (this.#stopped) return;
    await this.#run(async () => {
      const fields: LogFields = {...messageFields(message), 'bunny.operation': 'lifecycle'};
      // The bus does not check messages; a remote edge has, but an in-process sender may not have. A refused message's
      // record carries only its well-formed fields and no trace, so the record is still written.
      const checked = this.#validator.validate(message);
      if (!checked.ok || message.type !== LIFECYCLE_TYPE) {
        recordLog(this.#log, 'message.received', {...fields, ...refused(checked.ok ? 'invalid-message' : checked.error.code)});
        return;
      }
      const binding = nativeBinding(message);
      if (binding !== undefined) {
        recordLog(this.#log, 'message.received', {...fields, ...refused(binding)}, message);
        return;
      }
      // A store that could not open, as on a first start on a full disk, holds nothing to check against: it opens now,
      // or the observation is refused with the store's code.
      const down = await this.#ensureStore();
      if (down !== undefined) {
        recordLog(this.#log, 'message.received', {...fields, ...refused(down.code)}, message);
        return;
      }
      const verdict = this.#store.received(message);
      if (verdict === 'duplicate') {
        this.#log.debug('message.received', {...fields, 'bunny.outcome': 'duplicate'}, message);
        return;
      }
      if (verdict === 'conflict') {
        recordLog(this.#log, 'message.received', {...fields, ...refused('duplicate-conflict')}, message);
        return;
      }
      const observation = message.data;
      if (isReadReceipt(observation)) {
        const receipt = {...message, data: observation};
        const qualification = receiptQualification(receipt);
        if (qualification === undefined) {
          recordLog(this.#log, 'message.received', {...fields, ...refused('forbidden')}, message);
          return;
        }
        try {
          const applied = await this.#store.readReceipt(receipt, qualification);
          recordLog(this.#log, 'message.received', {...fields, 'bunny.outcome': applied ? 'accepted' : 'stale',
            'bunny.state.revision': this.#store.revision, ...(!applied ? {'bunny.reason': 'stale'} : {})}, message);
        } catch {
          this.#degraded(this.#store.takeFailure() === 'full' ? 'capacity' : 'unavailable');
          recordLog(this.#log, 'message.received', {...fields, ...refused('unavailable')}, message);
        }
        this.#schedule();
        return;
      }
      if (observation.event.kind === 'metadata-observed') {
        // The schemas bind each source's identity: Codex Desktop's to codex/desktop, the native producer's to its own source.
        if (!METADATA_SOURCES.includes(message.source)) {
          recordLog(this.#log, 'message.received', {...fields, ...refused('forbidden')}, message);
          return;
        }
        const key = sessionEntityId(observation.identity), nowMs = this.#clock.now();
        const before = this.#archived.get(key);
        if (observation.event.archived !== undefined && observation.observedAtMs >= (before?.observedAtMs ?? 0)) {
          if (observation.event.archived && observation.observedAtMs + 7000 > nowMs) {
            this.#archived.set(key, {observedAtMs: observation.observedAtMs, untilMs: Math.min(nowMs, observation.observedAtMs) + 7000});
          } else this.#archived.delete(key);
        }
        const title = observation.title;
        if (title === undefined) {
          this.#log.debug('message.received', {...fields, 'bunny.outcome': 'accepted'}, message);
          return;
        }
        const result = await this.#session(() => this.#store.title({...message, data: observation}, title));
        recordLog(this.#log, 'message.received', {...fields, ...(result.ok ? {'bunny.outcome': result.outcome === 'applied' ? 'accepted' : result.outcome} : refused(result.refusal.code))}, message);
        return;
      }
      const result = await this.#session(() => this.#store.observe({...message, data: observation}));
      if (result.ok) {
        const outcome = result.outcome === 'duplicate' ? 'duplicate' : result.outcome === 'stale' ? 'stale' : 'accepted';
        const record = {...fields, 'bunny.outcome': outcome, 'bunny.state.revision': this.#store.revision, ...(outcome === 'stale' ? {'bunny.reason': 'stale'} : {})};
        if (outcome === 'duplicate') this.#log.debug('message.received', record, message);
        else recordLog(this.#log, 'message.received', record, message);
      } else {
        // A refusal is a domain outcome; a store that keeps refusing is the condition `#degraded` records.
        recordLog(this.#log, 'message.received', {...fields, ...refused(result.refusal.code)}, message);
      }
      this.#schedule();
    });
  }

  /**
   * Answers `notice-acknowledge` (#918) through the session logic. A consumer acknowledges for itself only: its
   * source's last segment must be the consumer ID. The acknowledgment commits before the reply, so `accepted` reports a
   * committed change; the session's state at its new revision is its evidence, and no outcome follows.
   */
  async #acknowledge(command: Command<NoticeAcknowledgeRequest>): Promise<Reply> {
    await this.#ready;
    if (this.#stopped) return errorBody('unavailable', {detail: 'the core is stopping'});
    // Check authorization before availability, and refuse before joining a
    // queue that may be waiting for a long store migration.
    const {requestId, consumerId, noticeId} = command.data;
    const fields: LogFields = {'bunny.participant': command.source, 'bunny.operation': 'status', ...requestField(requestId)};
    const refuse = (code: ErrorCode, detail: string): ErrorBody => {
      // A correct consumer never sends one for another; the store's own condition is recorded by `#degraded`.
      recordLog(this.#log, 'command.rejected', {...fields, ...refused(code)}, command);
      return errorBody(code, {detail});
    };
    const checked = this.#validator.validate(command);
    if (!checked.ok) return refuse(checked.error.code, 'the acknowledgment is not a valid notice-acknowledge command');
    if (!this.#consumers.some(consumer => consumer.id === consumerId)) return refuse('invalid-request', 'no such consumer');
    if (consumerOf(command.source) !== consumerId) return refuse('forbidden', 'a consumer acknowledges notices for itself only');
    if (!this.#storeAvailable) return refuse('unavailable', 'the core store is unavailable');
    return this.#run(async () => {
      if (!this.#storeAvailable) return refuse('unavailable', 'the core store is unavailable');
      const record: Session30Record | undefined = this.#store.records().find(item => item.id === command.subject);
      if (record === undefined) return refuse('not-found', 'no such session');
      if (!record.outcome.notices.some(notice => notice.id === noticeId)) return refuse('not-found', 'no such notice');
      // The session's new revision joins the command's trace.
      const result = await this.#session(() => this.#store.acknowledge(command, record.id, noticeId, consumerId));
      if (!result.ok) return refuse(result.refusal.code, result.refusal.detail);
      recordLog(this.#log, 'command.completed', {...fields, 'bunny.outcome': result.outcome === 'duplicate' ? 'duplicate' : 'accepted', 'bunny.state.revision': this.#store.revision}, command);
      return {status: 'accepted'};
    });
  }

  /** Assigns qualified mode participants once, without sending a command. */
  followCodingSelection(): void {this.#companions.followCodingSelection(this.#sdk);}
  setModeParticipants(participants: readonly ModeParticipant[]): void {
    this.#mode.setParticipants(participants);
    this.#automation.setParticipants(participants);
    this.#lighting.setParticipants(participants);
  }

  /** Only a fully opened store can distinguish missing records from unloaded
   * ones. Inspecting availability never initiates recovery or queues a command. */
  get #storeAvailable(): boolean {
    return !this.#stopped && this.#store.isOpen;
  }

  inbox(): ReturnType<InboxRecords['records']> | undefined {
    return this.#storeAvailable ? this.#inbox.records() : undefined;
  }
  /** In-process history rows without span lookups. */
  history(filter: HistoryFilter): HistoryRow[] | ErrorBody {
    return this.#storeAvailable ? this.#store.history.read(filter) : errorBody('unavailable', {detail: 'the core history is unavailable'});
  }
  devicePowerHistory(query: DeviceHistoryQuery): DeviceHistorySnapshot | ErrorBody {
    return this.#storeAvailable ? this.#store.history.devicePower(query) : errorBody('unavailable');
  }
  /** History's rows with the open spans of the entities that have a change row among them (#1773): the gateway's read. */
  async historyPage(filter: HistoryFilter): Promise<HistoryPage | ErrorBody> {
    if (!this.#storeAvailable) return errorBody('unavailable', {detail: 'the core history is unavailable'});
    const window = this.#store.history.pages(filter);
    const start = performance.now();
    let result = window.next();
    while (result.done !== true) {
      await new Promise<void>(resolve => setImmediate(resolve));
      if (!this.#storeAvailable || performance.now() - start > 4000) {
        return errorBody('unavailable', {detail: 'history read interrupted'});
      }
      result = window.next();
    }
    const page = result.value;
    if (page.rows.some(row => row.source === this.#sdk.source &&
      isAutomationDefinitionType(row.type) && this.holdsAutomationSecret(row.record))) {
      return errorBody('internal', {detail: 'history holds a secret, which the gateway never serves'});
    }
    return page;
  }

  /** Sends one tracked action through the dispatcher (#782); see `CoreActions.dispatch`. */
  dispatch(action: Action): Promise<ActionAnswer> {
    if (this.#stopped) return Promise.resolve(errorBody('unavailable', {detail: 'the core is stopping'}));
    return this.#tracker.dispatch(action);
  }

  /** The gateway's dedicated entry point; dispatch never holds the queue its responder must enter. */
  dispatchOperator(action: Action): Promise<ActionAnswer> {
    if (this.#stopped) return Promise.resolve(errorBody('unavailable', {detail: 'the core is stopping'}));
    return this.#tracker.dispatchOperator(action);
  }

  /** Sets or clears one user label and completes the tracked action in that same session transaction. */
  async #label(command: Command<SessionLabelSetRequest>): Promise<Reply> {
    if (!this.#tracker.admitOperator(command)) return errorBody('forbidden', {detail: 'this command has no operator admission'});
    // Keep the admitted command facts stable while its queued owner work waits.
    command = {...command, data: structuredClone(command.data)};
    try {
      await this.#ready;
      if (this.#stopped) return errorBody('unavailable', {detail: 'the core is stopping'});
      return await this.#run(async () => {
        const down = await this.#ensureStore();
        if (down !== undefined) return errorBody(down.code, {detail: down.detail});
        const {label, expectedRevision} = command.data;
        const current = (): Session30Record | undefined => this.#store.records().find(record => record.id === command.subject);
        const guard = (): Refusal | undefined => current() === undefined ? {code: 'not-found', detail: 'no such session'} :
          current()?.revision !== expectedRevision ? {code: 'revision-conflict', detail: 'the session changed since it was read; read it again'} : undefined;
        const refusal = guard();
        if (refusal !== undefined) return errorBody(refusal.code, {detail: refusal.detail});
        const record = current();
        if (record === undefined) return errorBody('not-found', {detail: 'no such session'});
        let committed: (() => void) | undefined;
        const complete = (tx: CoreTransaction): void => { committed = this.#tracker.completeCore(tx, command, {result: OutcomeWord.succeeded, evidence: OutcomeWord.observed}); };
        if ((label === null && record.label === undefined) || (record.label?.origin === 'user' && record.label.value === label)) {
          try {
            await this.#store.transaction(complete);
          } catch {
            return errorBody(this.#store.takeFailure() === 'full' ? 'capacity' : 'internal', {detail: 'the core could not complete the label action'});
          }
        } else {
          let intervened: Refusal | undefined;
          const result = await this.#session(() => this.#store.label(command, record.id, label, (_change, tx) => {
              // Compare the prior committed record inside this save's transaction, as a due change may have come first.
              intervened = guard();
              if (intervened !== undefined) throw new Error('label-revision-conflict');
              complete(tx);
            }), () => intervened);
          if (!result.ok) {
            const failed = intervened ?? result.refusal;
            return errorBody(failed.code, {detail: failed.detail});
          }
          if (committed === undefined) return errorBody('internal', {detail: 'the label save did not complete its action'});
        }
        committed?.();
        this.#schedule();
        return {status: 'accepted'};
      });
    } finally {
      this.#tracker.endOperator(command);
    }
  }

  /** One operator override: all configured acknowledgments and completion share one session save. */
  async #clearNotice(command: Command<NoticeClearRequest>): Promise<Reply> {
    if (!this.#tracker.admitOperator(command)) return errorBody('forbidden', {detail: 'this command has no operator admission'});
    command = {...command, data: structuredClone(command.data)};
    try {
      await this.#ready;
      if (this.#stopped) return errorBody('unavailable', {detail: 'the core is stopping'});
      return await this.#run(async () => {
        const down = await this.#ensureStore();
        if (down !== undefined) return errorBody(down.code, {detail: down.detail});
        const {noticeId, expectedRevision} = command.data;
        const current = (): Session30Record | undefined => this.#store.records().find(record => record.id === command.subject);
        const guard = (): Refusal | undefined => {
          const record = current();
          return record === undefined ? {code: 'not-found', detail: 'no such session'} :
            record.revision !== expectedRevision || (record.outcome.notices.at(-1)?.id ?? null) !== noticeId
              ? {code: 'revision-conflict', detail: 'the session or current notice changed since it was read; read it again'} : undefined;
        };
        const refusal = guard();
        if (refusal !== undefined) return errorBody(refusal.code, {detail: refusal.detail});
        const record = current();
        if (record === undefined) return errorBody('not-found', {detail: 'no such session'});
        const notice = record.outcome.notices.at(-1);
        let committed: (() => void) | undefined;
        const complete = (tx: CoreTransaction): void => { committed = this.#tracker.completeCore(tx, command, {result: OutcomeWord.succeeded, evidence: OutcomeWord.observed}); };
        if (noticeId === null || this.#consumers.every(consumer => notice?.acknowledgedBy.includes(consumer.id) === true)) {
          try { await this.#store.transaction(complete); }
          catch { return errorBody(this.#store.takeFailure() === 'full' ? 'capacity' : 'internal', {detail: 'the core could not complete the notice action'}); }
        } else {
          let intervened: Refusal | undefined;
          const result = await this.#session(() => this.#store.acknowledgeAll(command, record.id, noticeId, (_change, tx) => {
              intervened = guard();
              if (intervened !== undefined) throw new Error('notice-revision-conflict');
              complete(tx);
            }), () => intervened);
          if (!result.ok) {
            const failed = intervened ?? result.refusal;
            return errorBody(failed.code, {detail: failed.detail});
          }
          if (committed === undefined) return errorBody('internal', {detail: 'the notice save did not complete its action'});
        }
        committed?.();
        this.#schedule();
        return {status: 'accepted'};
      });
    } finally { this.#tracker.endOperator(command); }
  }

  /**
   * The sessions the core holds at its revision, once its store is open and while it runs; undefined otherwise. A pending
   * start transaction commits first (#1865 step 8), so the records read are the ones the core serves.
   */
  async sessions(): Promise<{revision: number; sessions: readonly Session30Record[]} | undefined> {
    if (!this.#storeAvailable) return undefined;
    return this.#run(async () => {
      if (!this.#storeAvailable || await this.#ensureStore() !== undefined) return undefined;
      return {revision: this.#store.revision, sessions: this.#store.records()};
    });
  }

  /**
   * Answers `approval-recover` (Hub #835), the old Hub's operator recovery, through the session logic: it
   * retires the one approval marker without an attention ID that the session holds on `turnId`, only while the
   * session's running work is unconfirmed by a core restart (Hub #1947). `expectedRevision` must be the session record's revision, so an operator who read a
   * record that has changed since is refused with `revision-conflict` and reads again. The change commits before the
   * reply, in the command's trace, with `attention-cleared` (cause `recovered`) and the session's new state as its
   * evidence; no outcome follows. A session with no such marker, or whose work is confirmed, is `invalid-state`.
   */
  async #recover(command: Command<ApprovalRecoverRequest>): Promise<Reply> {
    await this.#ready;
    if (this.#stopped) return errorBody('unavailable', {detail: 'the core is stopping'});
    return this.#run(async () => {
      const {requestId, turnId, expectedRevision} = command.data;
      const fields: LogFields = {'bunny.participant': command.source, 'bunny.operation': 'status', ...requestField(requestId)};
      const refuse = (code: ErrorCode, detail: string): ErrorBody => {
        recordLog(this.#log, 'command.rejected', {...fields, ...refused(code)}, command);
        return errorBody(code, {detail});
      };
      const checked = this.#validator.validate(command);
      if (!checked.ok) return refuse(checked.error.code, 'the recovery is not a valid approval-recover command');
      const down = await this.#ensureStore();
      if (down !== undefined) return refuse(down.code, down.detail);
      const record: Session30Record | undefined = this.#store.records().find(item => item.id === command.subject);
      if (record === undefined) return refuse('not-found', 'no such session');
      if (record.revision !== expectedRevision) return refuse('revision-conflict', 'the session changed since it was read; read it again');
      // The operator's guard is the record's revision, checked above as the core runs this change alone.
      const result = await this.#session(() => this.#store.recoverApproval(command, record.id, turnId));
      if (!result.ok) {
        const {code, detail} = result.refusal;
        // The session exists, so a recovery whose preconditions do not hold is refused for the session's state.
        return code === 'not-found' || code === 'invalid-state'
          ? refuse('invalid-state', 'the session holds no uncertain approval without an ID on that turn') : refuse(code, detail);
      }
      recordLog(this.#log, 'command.completed', {...fields, 'bunny.outcome': 'accepted', 'bunny.state.revision': this.#store.revision}, command);
      return {status: 'accepted'};
    });
  }

  /**
   * Serves a sync: the core's records at its revision. What has fallen due commits first, at a new revision when it
   * changed something, so each record holds what was due by the sync's time and one revision always carries one payload.
   */
  async #serve(request: Message<SyncRequest>): Promise<Snapshot | ErrorBody> {
    try {await this.#ready;} catch {
      // A sync during failed startup refuses; the startup owner reports the original store failure once.
      return errorBody('unavailable', {detail: 'the core could not open its store'});
    }
    if (this.#stopped) return errorBody('unavailable', {detail: 'the core is stopping'});
    // The gateway also syncs the inbox to check a saved command before Send again.
    // An inbox lookup must refuse before queueing, even after the reopen backoff.
    if (!this.#storeAvailable && request.data.families.every(family => family === 'inbox-item')) {
      return errorBody('unavailable', {detail: 'the core inbox is unavailable'});
    }
    // Resolve optional content outside the transaction queue. A later sync can recover a failed read.
    if (request.data.families.includes('apartment-zones')) await this.#apartmentZones.prepare();
    return this.#run(async () => {
      // A store that could not open, as at a first start on a full disk, has nothing to serve until it opens.
      if (await this.#ensureStore() !== undefined || !await this.#refresh()) {
        this.#schedule();
        return errorBody('unavailable', {detail: 'the core cannot bring its sessions up to date now'});
      }
      this.#schedule();
      const {families} = request.data;
      if (families.includes('music-capture-state') && !this.#music.available()) return errorBody('unavailable', {detail: 'the capture owner cannot serve current state'});
      const states: StateDraft[] = families.includes('session') ? this.#store.records().map(record => ({
        type: 'org.bunny.session.updated', subject: record.id, dataschema: sessionSchemaOf(record), data: record,
      })) : [];
      for (const part of this.#parts) {
        if (!(part.families ?? []).some(family => families.includes(family))) continue;
        const current = part.states?.(families) ?? [];
        if (part === this.#automation && current.some(state =>
          isAutomationDefinitionSchema(state.dataschema) &&
          this.holdsAutomationSecret(state.data))) {
          return errorBody('internal', {detail: 'an automation definition could not be served'});
        }
        states.push(...current);
      }
      return {revision: this.#store.revision, states};
    });
  }

  /**
   * Runs the core's next due change on its scheduler: a session expiring or a guard lapsing (design decision 4). After a refresh the store refused, the next attempt waits its backoff instead.
   */
  #schedule(): void {
    this.#timer?.();
    this.#timer = undefined;
    if (this.#stopped) return;
    const at = this.#due.pending ? this.#due.next : this.#store.nextDue();
    if (at === undefined) return;
    const delay = Math.min(MAX_DELAY_MS, Math.max(0, at - this.#clock.now()));
    this.#timer = this.#scheduler.after(delay, () => this.#run(async () => {
      await this.#refresh();
      this.#schedule();
    }));
  }
}
