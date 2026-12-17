// The Pixoo runtime module (Hub #843, ADR 0012). It wraps the Pixoo library, player and presentation as the module
// `pixoo`: its own SQLite file holds the library's catalog, the player's checkpoint, its settings and its outbox, and its
// private folder holds the media. It follows the core's `session/3.0` records for the status base and the playback owner's
// `playback/2.0` record for Now Playing, by sync, and stores neither. It takes the Hub's Work, Free and Quiet as its own
// modes, as policy only (ADR 0014). It answers device, mode, player, playlist and catalog
// commands on `bunny.cmd.<family>.<device id>`: it refuses before acting with a typed refusal, or accepts, stores its
// own record of the work, replies, and reports the outcome through its outbox. It never sends a command again.
//
// Under policy A its start opens only local resources and never waits on the Pixoo: it reaches the device afterwards, on
// the runtime's scheduler, and turns the device's errors and timeouts into outcomes and an `unavailable` device record.
import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {MessageValidator, errorBody, type ErrorBody, type ErrorCode, type ErrorDetail, type Message} from '@jimmie-potts/event-contracts/v2';
import {artCommandRefusal, EXTENDED_ART_STAGE_SCHEMA, MAX_ART_BYTES, type ArtStageRequest} from '@jimmie-potts/event-contracts/v2/art';
import {
  commandSupported, DEVICE_READBACK_SCHEMA, registerDeviceFamilies, type BrightnessReadback, type BrightnessSetRequest, type Capabilities, type CompletedOutcome, type DeviceCommand, type DeviceRecord,
} from '@jimmie-potts/event-contracts/v2/devices';
import {registerCoreFamilies, type MomentEnded, type MomentPlayRequest, type PlaybackState} from '@jimmie-potts/event-contracts/v2/families';
import {readSession, type SessionView} from '@jimmie-potts/event-contracts/v2/session';
import {recordLog, DeviceAvailability, MAX_UPLOAD_BYTES, Outbox, SdkError, type AddMessage, type BunnyModule, type Cancel, type Command, type LogFields, type ModuleContext, type Reply,
  type ModuleStagedUpload, type ModuleUploadRequest,
  type ModuleContent, type ModuleContentRequest, type Snapshot, type StateDraft, type SyncChange, type TraceContext, Outcome} from '@jimmie-potts/sdk';
import type {Clock as DeviceClock} from '../device/index.js';
import {Library} from '../library/index.js';
import {Player, LibraryPlaybackStore} from '../playback/index.js';
import {MOMENT_MAX_MS, MOMENT_MOODS, MonitorPresentation, defaultMoments, defaultNowPlaying, defaultPresentation, momentContent, monitorView, nowPlayingView} from '../presentation/index.js';
import {SIMULATED_SECTION, configurePixoo, HOSTED_PROFILE, type PixooConfig} from './configuration.js';
import {pixooSettings} from './settings.js';
import {OBSERVED, PixooControl, deviceCompletion, errorCompletion, type Completion, type MediaAction} from './control.js';
import {readPixooContent} from './content.js';
import {playerContent} from './player-content.js';
import {readMonitorContent} from './monitor-content.js';
import type {PlaybackSourceStatus} from '../presentation/sources.js';
import {PixooUploads} from './upload.js';
import type {RenderRequest, RenderReply} from './render-worker.js';
import {artworkKey, type CardContext} from '../presentation/card-context.js';
import {
  DEVICE_SCHEMA, DISPLAY_SCHEMA, HOSTED_DEVICE_SCHEMA, FAMILIES, MAX_INLINE_BYTES, OUTCOME_SCHEMA, PIXOO_KIND, REMOVAL_SCHEMA, pixooOwnSchemas, renditionSchemaOf, schemaOf,
  type AssetChangeRequest, type DisplayRecord, type HubMode, type MomentsSetRequest, type MonitorSetRequest, type NoticeDismissRequest, type NowPlayingSetRequest, type PlaylistChangeRequest,
  type PlaylistRecord, type RenditionRecord, type ShowRequest,
} from './schemas.js';
import {PixooStore} from './store.js';
import {PixooArt, type ArtLease} from './art.js';
import {storageIsFull} from '../media/contracts.js';
import {animationRoute} from '../device/animation-policy.js';
import {rainNoticeRefusal} from '@jimmie-potts/event-contracts/v2/art-notice';
import {SimulatedPixoo, httpPixooTransport, type OpenedDevice, type PixooTransport} from './transport.js';

export const PIXOO_MODULE = 'pixoo';
/** How often the presentation ticks: it pages the status base, ends pop-ups and paints, as the Pixoo service's render timer did. */
export const TICK_MS = 100;
/** How long a reachability probe may take before the device counts as unavailable. */
export const REACH_MS = 2000;
/** How often an available device is probed, and the longest wait between probes of an unavailable one. */
export const PROBE_MS = 30_000;
/** The first wait before an unreachable device is probed again; each later wait doubles, up to `PROBE_MS`. */
export const FIRST_RETRY_MS = 1000;
/** How long a sync of the core's sessions or the playback record may take, and the longest wait before trying again. */
export const SYNC_MS = 5000;
export const SYNC_RETRY_MAX_MS = 60_000;
/** How long a render worker may take. */
export const RENDER_MS = 10_000;
/** How long the module waits for the core to answer a notice acknowledgment. */
export const ACKNOWLEDGE_MS = 5000;
/** How long a change waits for a running command's completion to publish it, before it is published on its own. */
export const COALESCE_MS = 1000;
/** The device kind's capability lists hold at most this many playlists and renditions. */
const MAX_LISTED = 256;
const MAX_DELAY_MS = 2_147_483_647;
const MEDIA_ACTIONS: readonly MediaAction[] = ['pause', 'resume', 'stop', 'next', 'previous', 'restart-with-changes', 'clear'];
/** The Hub's modes, which the Pixoo advertises as its own native modes (ADR 0014). */
const HUB_MODES: readonly HubMode[] = ['work', 'free', 'quiet'];
/** The player actions that start playback, which Work refuses with `pixoo-media-show` and `media-start`. */
const STARTING_ACTIONS: readonly MediaAction[] = ['resume', 'restart-with-changes'];
const RENDER_WORKER = new URL('./render-worker.js', import.meta.url);
const NOTICE_ACKNOWLEDGE_SCHEMA = schemaOf('notice-acknowledge');
const MOMENT_ENDED_SCHEMA = schemaOf('moment-ended');
/** The consumer ID the core records the Pixoo's acknowledgments under, its source's last segment. */
const CONSUMER = 'pixoo';

/** The module's waits, in milliseconds. Tests shorten them; the runtime uses the defaults above. */
export type PixooTiming = {reachMs: number; probeMs: number; firstRetryMs: number; syncMs: number; syncRetryMaxMs: number};
const TIMING: PixooTiming = {reachMs: REACH_MS, probeMs: PROBE_MS, firstRetryMs: FIRST_RETRY_MS, syncMs: SYNC_MS, syncRetryMaxMs: SYNC_RETRY_MAX_MS};

export type PixooOptions = {
  /** How the module reaches its device: `httpPixooTransport()`, or `SimulatedPixoo` in tests and disposable runs. */
  transport: PixooTransport;
  /** Replaces the render worker's file, so a test can make every render fail. */
  renderWorker?: URL;
  /** Shorter waits for tests. */
  timing?: Partial<PixooTiming>;
};

/** Each refusal code's level, as ADR 0012's "Levels" sets it: domain refusals are INFO, refusals a correct caller never gets WARN. */
const known = <T>(value: T): {status: 'known'; value: T} => ({status: 'known', value});
const UNKNOWN = {status: 'unknown'} as const;
/** A promise and the function that resolves it. */
function deferred(): {promise: Promise<void>; resolve: () => void} {
  let resolve = (): void => {};
  const promise = new Promise<void>(settle => { resolve = settle; });
  return {promise, resolve};
}
/** JSON with each object's keys in order, so equal content always hashes alike. */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
  item !== null && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item);
const requestField = (requestId: string): LogFields => /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(requestId) ? {'bunny.request.id': requestId} : {};

/** The Pixoo module. Its manifest's `configure` checks its section of the runtime's configuration file. */
export function createPixooModule(options: PixooOptions): BunnyModule<PixooConfig> {
  let running: PixooRuntime | undefined;
  return {
    manifest: {
      name: PIXOO_MODULE, apiVersion: '1.3', configure: section => configurePixoo(section, {simulated: options.transport.simulated}),
      deviceCommandAvailability: {
        [FAMILIES.monitor]: 'owner-admission',
        [FAMILIES.nowPlaying]: 'owner-admission',
        [FAMILIES.moments]: 'owner-admission',
        [FAMILIES.playlistChange]: 'owner-admission',
        [FAMILIES.assetChange]: 'owner-admission',
        [FAMILIES.dismiss]: 'owner-admission',
      },
      pages: [{id: 'playlists', title: 'Playlists', presentation: 'react'}, {id: 'library', title: 'Library', presentation: 'react'},
        {id: 'player', title: 'Player', presentation: 'react'}, {id: 'monitor', title: 'Monitor', presentation: 'react'},
        {id: 'settings', title: 'Settings', presentation: 'react'}],
      settings: pixooSettings(options.transport.simulated),
      content: (ref, request) => running?.content(ref, request) ?? errorBody('unavailable', {detail: 'the Pixoo is not running'}),
      upload: {family: FAMILIES.assetChange, maxBytes: MAX_UPLOAD_BYTES,
        stage: request => running?.stage(request) ?? errorBody('unavailable', {detail: 'the Pixoo is not running'})},
    },
    async start(context) {
      // The runtime starts a module that declares `configure` only with what `configure` accepted.
      const {config} = context;
      if (config === undefined) throw new Error('the Pixoo started without its configuration');
      running = new PixooRuntime(context, config, options);
      await running.start();
    },
    async stop() {
      await running?.stop();
    },
  };
}

/**
 * The runtime's factory for the shipped list: the real HTTP transport, or a simulated Pixoo under `--simulate`. The edge
 * registers the general device families itself, so `schemas` holds the module's own. Tests and disposable runs of the
 * shipped list configure the simulated build with `simulatedSection`.
 */
export const pixooFactory = {
  name: PIXOO_MODULE,
  create: (): BunnyModule<PixooConfig> => createPixooModule({transport: httpPixooTransport()}),
  simulate: (): BunnyModule<PixooConfig> => createPixooModule({transport: new SimulatedPixoo()}),
  schemas: pixooOwnSchemas,
  simulatedSection: SIMULATED_SECTION,
};

/** A copy of another owner's records, and whether a warning about it is outstanding. */
type Copy<T> = {state: 'current' | 'stale' | 'unavailable'; revision: number | null; records: Map<string, T>; parents: Map<string, TraceContext>; warned: boolean};
type Catalog = {renditions: Omit<RenditionRecord, 'revision'>[]; playlists: Omit<PlaylistRecord, 'revision'>[]};
type Shown = {json: string; revision: number};
/** What one publish also does in its transaction: see `#publishNow`. */
type Work = {before?: () => void; add?: (add: AddMessage) => void; parent?: Message<unknown>; transmission?: DeviceRecord['lastTransmission']};
/** A command's check before it is accepted: undefined to go on, or the refusal. */
type Check = () => ErrorBody | undefined;

/** One start of the module: everything it holds until it stops. */
class PixooRuntime {
  readonly #context: ModuleContext<PixooConfig>;
  readonly #config: PixooConfig;
  readonly #options: PixooOptions;
  readonly #timing: PixooTiming;
  readonly #device: string;
  /** The epoch of the device's generation ticket: a new one at each start. */
  readonly #epoch = randomUUID();
  readonly #validator = new MessageValidator();
  readonly #availability: DeviceAvailability;
  readonly #deviceClock: DeviceClock;
  /** The views of the core's sessions, each read through the shared session read function. */
  readonly #sessions: Copy<SessionView> = {state: 'unavailable', revision: null, records: new Map(), parents: new Map(), warned: false};
  readonly #playback: Copy<PlaybackState> = {state: 'unavailable', revision: null, records: new Map(), parents: new Map(), warned: false};
  /** The JSON and revision of each record last served or published, by `<family>/<id>`. */
  readonly #shown = new Map<string, Shown>();
  readonly #timers = new Set<Cancel>();
  #store: PixooStore | undefined;
  #library: Library | undefined;
  #art: PixooArt | undefined;
  #artCleanupFailed = false;
  #uploads: PixooUploads | undefined;
  #outbox: Outbox | undefined;
  #opened: OpenedDevice | undefined;
  #player: Player | undefined;
  #monitor: MonitorPresentation | undefined;
  #control: PixooControl | undefined;
  /** The catalog as the module serves it, read after the start and again after each catalog command; undefined until then. */
  #catalog: Catalog | undefined;
  /** The catalog's records as JSON, by `<family>/<id>`, built once per read of the catalog rather than at every change. */
  #catalogRecords = new Map<string, string>();
  /** The revision of the records last committed and applied to `#shown`, which a sync is answered at. */
  #servedRevision = 0;
  /** Referenced player/Monitor details may change while their small display summary stays equal. */
  #detailVersion = 0;
  #publishedDetails = 0;
  /** Admissions and publishes run one at a time, so each compares against what the one before it committed. */
  #serial: Promise<unknown> = Promise.resolve();
  /** The Now Playing view last given to the presentation, so an unchanged one is not given again. */
  #nowPlaying = '';
  #cardInputKey = '';
  #artworkFailing: ErrorCode | undefined;
  #catalogTail: Promise<unknown> = Promise.resolve();
  /** Hosted renditions the first read of the catalog listed before their frames were checked. */
  readonly #unchecked = new Set<string>();
  /**
   * Settles once the first read of the catalog has succeeded or failed, or the module stops. A sync of the catalog's
   * families waits for it, and is refused while the catalog has never been read.
   */
  readonly #catalogRead = deferred();
  /** How many reads of the catalog in a row have failed, and whether a read waits to try again. */
  #catalogFailures = 0;
  #catalogWaiting = false;
  /** The device's last transmission as last committed: a command's completion, or one of the module's own paints. */
  #lastTransmission: DeviceRecord['lastTransmission'] = UNKNOWN;
  #publishing = false;
  /** When the first change not yet published happened, or undefined once a publish has taken every change. */
  #changedAt: number | undefined;
  /** How many accepted commands are still running. */
  #running = 0;
  #renderFailing = false;
  #cardParent: TraceContext | undefined;
  #stopping = false;

  constructor(context: ModuleContext<PixooConfig>, config: PixooConfig, options: PixooOptions) {
    this.#context = context;
    this.#config = config;
    this.#options = options;
    this.#timing = {...TIMING, ...options.timing};
    this.#device = config.device.id;
    this.#availability = new DeviceAvailability({log: context.log, clock: context.clock});
    registerCoreFamilies(this.#validator);
    registerDeviceFamilies(this.#validator);
    for (const [dataschema, schema] of Object.entries(pixooOwnSchemas)) this.#validator.register(dataschema, schema);
    const {clock, scheduler, signal} = context;
    // The device writer and the player run on the runtime's clock and scheduler, so their evidence times are the
    // runtime's and their timers stop with the module.
    this.#deviceClock = {
      now: () => clock.now(),
      schedule: (delayMs, callback) => {
        if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError('Delay must be finite and nonnegative');
        if (signal.aborted) return () => {};
        if (delayMs <= MAX_DELAY_MS) return scheduler.after(Math.ceil(delayMs), callback);
        // A native timer is shorter than some valid playback dwells. Each slice consumes elapsed
        // time, including a late wake, while the host retains ownership of the currently armed timer.
        let remaining = Math.ceil(delayMs), cancelled = false, cancel: Cancel = () => {};
        const arm = (): void => {
          const slice = Math.min(MAX_DELAY_MS, remaining), started = performance.now();
          cancel = scheduler.after(slice, () => {
            if (cancelled || signal.aborted) return;
            remaining -= Math.max(slice, Math.floor(performance.now() - started));
            if (remaining > 0) arm();
            else { cancelled = true; callback(); }
          });
        };
        arm();
        return () => { cancelled = true; cancel(); };
      },
    };
  }

  async start(): Promise<void> {
    const {sdk, database, files, clock, log, trace} = this.#context;
    const db = database();
    const store = this.#store = new PixooStore(db);
    const library = this.#library = await Library.attach({
      database: db, directory: files(),
      hostedChecks: {get: (renditionId, profile) => store.hostedCheck(renditionId, profile), set: (renditionId, profile, fits) => { store.saveHostedCheck(renditionId, profile, fits); }},
    });
    this.#art = new PixooArt(db, join(files(), 'art'), this.#config.device.profile, () => clock.now(), this.#context.signal);
    await this.#art.initialize();
    store.prune(clock.now());
    const outbox = this.#outbox = new Outbox({sdk, database: db, clock, log, trace});
    // The outbox follows the core's acknowledgments itself (Hub #782), first, so one of a resent outcome is not missed,
    // then sends what is still stored.
    const republished = await outbox.republish();
    recordLog(log, 'outbox.republished', {'bunny.outbox.republished_count': republished});

    const {device, hostedGif} = this.#config;
    const simulated = this.#options.transport.simulated;
    // A device configuration's playback, as the Pixoo service ran it: an observed device holds a still frame 500 ms and
    // pauses on an uncertain write; the simulator holds 100 ms and does not.
    const stillDelayMs = simulated ? 100 : 500;
    this.#opened = await this.#options.transport.open({
      address: device.address, profile: device.profile, clock: this.#deviceClock, ...(hostedGif === undefined ? {} : {hostedGif}),
    });
    const player = this.#player = await Player.open({
      store: new LibraryPlaybackStore(library, {profile: device.profile, stillDelayMs}), device: this.#opened.adapter, clock: this.#deviceClock,
      pauseOnUncertain: !simulated, operationTimeoutMs: device.profile.name === HOSTED_PROFILE ? 15_000 : 5000,
    });
    const monitor = this.#monitor = new MonitorPresentation(player, {
      configuration: store.presentation() ?? this.#config.presentation ?? defaultPresentation,
      nowPlaying: store.nowPlaying() ?? this.#config.nowPlaying ?? defaultNowPlaying,
      // The last Hub mode, read for the device record only: the start applies no mode (ADR 0014).
      mode: store.hubMode(),
      saveMode: mode => {
        store.saveHubMode(mode);
        return Promise.resolve();
      },
      // Owner decision on divoom-app-upgrade#77: a device's start draws the status base when the player holds no item;
      // the simulator's stays passive until a command.
      passive: simulated,
      save: value => {
        store.savePresentation(value);
        return Promise.resolve();
      },
      saveNowPlaying: value => {
        store.saveNowPlaying(value);
        return Promise.resolve();
      },
      moments: store.moments() ?? defaultMoments,
      saveMoments: value => {
        store.saveMoments(value);
        return Promise.resolve();
      },
      clock: () => clock.now(),
      renderDashboard: layout => this.#render({kind: 'dashboard', layout}),
      renderCard: (view, context) => {
        const key = JSON.stringify([view, context?.observation, artworkKey(context?.artwork)]);
        return this.#render({kind: 'card', view, ...(context?.artwork === undefined ? {} : {artwork: context.artwork})}, key).then(([frame]) => {
          if (frame === undefined) throw new SdkError(errorBody('internal', {detail: 'the render worker answered without a frame'}));
          return frame;
        });
      },
    });
    this.#control = new PixooControl({player, monitor, library, profile: device.profile, quiet: {
      level: this.#config.quietBrightness, remembered: () => store.rememberedBrightness(), remember: percent => { store.saveRememberedBrightness(percent); },
    }});
    store.retirePendingReadbacks(clock.now());
    // Everything the module serves at its start carries the revision it starts at; each later change raises it. The
    // catalog is not read here: it follows once the module has started, so a large library never delays the start.
    for (const [key, json] of this.#records()) this.#shown.set(key, {json, revision: store.revision});
    this.#servedRevision = store.revision;

    // Commands left from before this start are reported, never run again (ADR 0012, "accepted").
    await this.#reportUnfinished();
    const uploads = this.#uploads = new PixooUploads({folder: files(), target: this.#device, signal: this.#context.signal,
      pending: requestId => store.pending().some(command => command.source === 'bunny/core' && command.requestId === requestId && command.family === FAMILIES.assetChange),
      failed: error => { this.#failedWrite(error); }});
    await uploads.recover();
    await this.#serve();
    await this.#respond();
    player.subscribe(() => { this.#detailVersion += 1; this.#changed(); });
    monitor.onChange = () => { this.#detailVersion += 1; this.#changed(); };
    monitor.onShown = () => { this.#detailVersion += 1; this.#changed(true); };
    // The copies of the core's sessions and of the playback record, rebuilt by sync and never stored.
    await this.#follow(['session'], this.#sessions, 'feed', () => { this.#sessionsChanged(); }, readSession);
    await this.#follow(['playback'], this.#playback, 'playback', () => { this.#playbackChanged(); }, message => message.data as PlaybackState);
    this.#after(0, () => this.#tick());
    this.#after(0, () => this.#probe(0));
    this.#after(60_000, () => this.#pruneArt());
    // Read at once after the start, not on the runtime's scheduler, so a sync that waits for the catalog never waits
    // for time to pass.
    void Promise.resolve().then(() => this.#readCatalog('start'));
  }

  /**
   * Reads the catalog: once after the start (`start`), and again after each catalog command (`command`), whose
   * completion publishes what the read changed. A sync of the catalog's families waits for the first read, so no copy
   * can hold the catalog before it: that read is served from then on at the current revision, with no publish, and only
   * the device record's capabilities change. A read that fails leaves the catalog as last read, and until one succeeds,
   * a sync of its families is refused. The read that begins a run of failures logs it once and reads again after a
   * doubling wait (`again`), and the read that ends it logs one recovery. It never throws.
   */
  async #readCatalog(cause: 'start' | 'command' | 'again'): Promise<void> {
    const first = this.#catalog === undefined;
    try {
      await this.#refreshCatalog();
    } catch (error) {
      this.#catalogRead.resolve();
      this.#catalogFailures += 1;
      if (this.#catalogFailures === 1) this.#failedWrite(error);
      if (!this.#catalogWaiting) {
        this.#catalogWaiting = true;
        this.#after(Math.min(this.#timing.probeMs, this.#timing.firstRetryMs * 2 ** Math.min(this.#catalogFailures - 1, 16)), () => {
          this.#catalogWaiting = false;
          return this.#readCatalog('again');
        });
      }
      return;
    }
    this.#catalogRead.resolve();
    if (this.#catalogFailures > 0) {
      recordLog(this.#context.log, 'operation.completed', {
        'bunny.device.id': this.#device, 'bunny.operation': 'storage', 'bunny.outcome': Outcome.succeeded, 'bunny.attempt_count': this.#catalogFailures,
      });
      this.#catalogFailures = 0;
    }
    if (cause !== 'command') this.#changed();
    if (first) void this.#checkHosted().catch((error: unknown) => { this.#failedWrite(error); });
  }

  /** Reads the private catalog or a referenced preview; expected read refusals never change owner state. */
  content(ref: string, request?: ModuleContentRequest): Promise<ModuleContent | ErrorBody> | ModuleContent | ErrorBody {
    const library = this.#library;
    if (library === undefined || this.#stopping) return errorBody('unavailable', {detail: 'the Pixoo is not running'});
    if (ref.startsWith('art-preview.') || ref.startsWith('art-frame.')) return this.#art?.content(ref, request) ?? errorBody('unavailable');
    if (ref === 'player') {
      if (Object.keys(request?.query ?? {}).length !== 0) return errorBody('invalid-request', {detail: 'the content read takes no query'});
      if (request?.signal.aborted === true) return errorBody('cancelled', {detail: 'the content read was cancelled'});
      return this.#player === undefined ? errorBody('unavailable', {detail: 'the Pixoo player is not running'})
        : playerContent(this.#player, this.#deviceClock.now(), this.#options.transport.simulated);
    }
    if (ref === 'monitor' || ref === 'monitor-sessions' || ref.startsWith('monitor-frame.') || ref === 'now-playing-frame') {
      return this.#monitor === undefined ? errorBody('unavailable', {detail: 'the Pixoo presentation is not running'})
        : readMonitorContent({monitor: this.#monitor, sessions: [...this.#sessions.records.values()],
          playback: this.#nowPlaying === '' ? {source: 'unavailable', view: {card: false}}
            : JSON.parse(this.#nowPlaying) as PlaybackSourceStatus}, ref, request);
    }
    return readPixooContent(library, this.#config.device.profile, ref, request, this.#options.transport.simulated ? 100 : 500);
  }

  /** Prepare one ordinary import; its core reply and owner outcome determine when temporary input may be released. */
  stage(request: ModuleUploadRequest): Promise<ModuleStagedUpload | ErrorBody> | ErrorBody {
    if (this.#uploads === undefined || this.#stopping) return errorBody('unavailable', {detail: 'the Pixoo is not running'});
    return this.#uploads.stage(request);
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    // A sync still waiting for the first read of the catalog is refused.
    this.#catalogRead.resolve();
    for (const cancel of this.#timers) cancel();
    this.#timers.clear();
    this.#control?.close();
    try {
      await this.#monitor?.close();
      await this.#player?.close();
    } finally {
      try {
        await this.#opened?.close();
      } finally {
        await this.#art?.close();
        await this.#library?.close();
      }
    }
  }

  /**
   * Serves the Pixoo's records through sync: the general `device` family (#918), which every device module serves for its
   * own devices, so a reader syncs it naming `bunny/modules/pixoo` (Hub #967), with the Pixoo's own families.
   */
  async #serve(): Promise<void> {
    const catalog: readonly string[] = [FAMILIES.rendition, FAMILIES.playlist];
    // A sync that names the catalog's families waits for the catalog's first read, and is refused until a read succeeds.
    await this.#context.sdk.serveSync(['device', FAMILIES.display, ...catalog], async request => {
      if (request.data.families.some(family => catalog.includes(family))) {
        await this.#catalogRead.promise;
        if (this.#catalog === undefined) return errorBody('unavailable', {detail: 'the Pixoo cannot read its catalog'});
      }
      return this.#snapshot(request.data.families);
    });
  }

  // Timers

  /** A timer on the runtime's scheduler that the module's stop cancels. */
  #after(delayMs: number, callback: () => void | Promise<void>): void {
    if (this.#stopping || this.#context.signal.aborted) return;
    const cancel = this.#context.scheduler.after(delayMs, async () => {
      this.#timers.delete(cancel);
      if (!this.#stopping) await callback();
    });
    this.#timers.add(cancel);
  }

  /** Ticks the presentation and comes back. */
  #tick(): void {
    this.#monitor?.tick();
    this.#after(TICK_MS, () => { this.#tick(); });
  }

  /**
   * Probes the device on the runtime's scheduler. A probe that answers marks it available and comes back in `PROBE_MS`;
   * one that fails or times out marks it unavailable and comes back after a doubling wait. One failure is one warning:
   * later ones are summarized, and the recovery is one record.
   */
  async #probe(failures: number): Promise<void> {
    const player = this.#player;
    if (player === undefined) return;
    let reached: boolean;
    let code: ErrorCode = 'unavailable';
    const call = this.#context.trace.start('bunny.device.call', {kind: 'client', attributes: {'bunny.device.id': this.#device, 'bunny.operation': 'status'}});
    try {
      const result = await player.probe({timeoutMs: this.#timing.reachMs});
      reached = result.ok;
      if (!result.ok && (result.code === 'cancelled' || result.code === 'stale-generation')) {
        // A newer write took the device's writer: no evidence either way.
        call.end();
        this.#after(this.#timing.firstRetryMs, () => this.#probe(failures));
        return;
      }
      if (!result.ok && result.code === 'device-error') code = 'invalid-state';
    } catch {
      // The player closed as the module stops.
      call.end();
      return;
    }
    call.end(reached ? 'unset' : 'error');
    if (this.#stopping) return;
    if (reached) {
      this.#availability.reached(this.#device);
      this.#after(this.#timing.probeMs, () => this.#probe(0));
    } else {
      this.#availability.unreachable(this.#device, code);
      this.#after(Math.min(this.#timing.probeMs, this.#timing.firstRetryMs * 2 ** Math.min(failures, 16)), () => this.#probe(failures + 1));
    }
    this.#changed();
  }

  // Rendering

  /**
   * Draws a dashboard, a card or a moment in a worker thread. A failed render is no evidence about the device: the
   * presentation keeps its last picture and tries again, and one record reports a run of failures, and one its end. A
   * moment is drawn once, and its own outcome reports a failure.
   */
  async #render(request: RenderRequest, cardInputKey?: string): Promise<Uint8Array[]> {
    const {workers, signal, log} = this.#context;
    const parent = request.kind === 'card' ? this.#cardParent : undefined;
    try {
      const reply = await workers.call<Uint8Array[] | RenderReply>(this.#options.renderWorker ?? RENDER_WORKER, request, {timeoutMs: RENDER_MS, signal});
      const frames = Array.isArray(reply) ? reply : reply?.frames;
      const maxFrames = request.kind === 'moment' && request.content.kind === 'art-notice' ? request.content.frames.length : 2;
      if (!Array.isArray(frames) || frames.length < 1 || frames.length > maxFrames || frames.some(frame => !(frame instanceof Uint8Array) || frame.length !== 12288)
        || (request.kind === 'moment' && request.content.kind === 'art-notice' && frames.length !== maxFrames)) {
        throw new SdkError(errorBody('internal', {detail: 'the render worker answered without complete frames'}));
      }
      if (request.kind === 'card' && cardInputKey === this.#cardInputKey) {
        const code = Array.isArray(reply) ? undefined : reply.artworkCode;
        const fields = {'bunny.device.id': this.#device, 'bunny.operation': 'playback'};
        if (code !== undefined && code !== this.#artworkFailing) {
          this.#artworkFailing = code; recordLog(log, 'operation.failed', {...fields, 'bunny.code': code}, parent);
        } else if (code === undefined && request.artwork?.status === 'ready' && this.#artworkFailing !== undefined) {
          this.#artworkFailing = undefined; recordLog(log, 'operation.completed', {...fields, 'bunny.outcome': Outcome.succeeded}, parent);
        }
      }
      if (this.#renderFailing && request.kind !== 'moment' && (request.kind !== 'card' || cardInputKey === this.#cardInputKey)) {
        this.#renderFailing = false;
        recordLog(log, 'operation.completed', {'bunny.device.id': this.#device, 'bunny.operation': 'feed', 'bunny.outcome': Outcome.succeeded}, parent);
      }
      return frames;
    } catch (error) {
      if (!this.#renderFailing && !signal.aborted && request.kind !== 'moment' && (request.kind !== 'card' || cardInputKey === this.#cardInputKey)) {
        this.#renderFailing = true;
        recordLog(log, 'operation.failed', {'bunny.device.id': this.#device, 'bunny.operation': 'feed', 'bunny.code': error instanceof SdkError ? error.body.error.code : 'internal'}, parent);
      }
      throw error;
    }
  }

  // Copies of other owners' state

  /**
   * Keeps a copy of one owner's families. The first sync runs in start; a refusal, or a later sync the owner cannot
   * serve, leaves the copy unavailable or stale and tries again after a doubling wait. A copy that followed its owner
   * and lost it is one warning at once. An owner that has not answered since the start, as one that starts later or is
   * not shipped, is a warning only once the wait has grown to its longest; until then each attempt is DEBUG. A recovery
   * after a warning is one record. `read` gives each record's entry in the copy; a record it does not accept is not one.
   */
  async #follow<T extends {id: string; revision: number}>(families: string[], copy: Copy<T>, operation: 'feed' | 'playback', updateMonitor: () => void,
    read: (message: Message<unknown>) => T | undefined, failures = 0): Promise<void> {
    if (this.#stopping) return;
    const {sdk, log} = this.#context;
    const fields = {'bunny.device.id': this.#device, 'bunny.operation': operation};
    const retry = (code: ErrorCode): void => {
      const delay = Math.min(this.#timing.syncRetryMaxMs, this.#timing.firstRetryMs * 2 ** Math.min(failures, 16));
      if (!copy.warned && (copy.state === 'stale' || delay >= this.#timing.syncRetryMaxMs)) {
        copy.warned = true;
        recordLog(log, 'operation.failed', {...fields, 'bunny.code': code, 'bunny.attempt_count': failures + 1});
      } else {
        log.debug('operation.failed', {...fields, 'bunny.code': code, 'bunny.attempt_count': failures + 1});
      }
      this.#after(delay, () => this.#follow(families, copy, operation, updateMonitor, read, failures + 1));
    };
    // Stage the first snapshot and each replacement until the SDK confirms membership. A replacement can
    // omit unchanged records, so it starts from the last complete projection, even across repeated gaps.
    let records = new Map<string, T>();
    let parents = new Map<string, TraceContext>();
    let revision = copy.revision;
    const onRestarted = (): void => {
      if (this.#stopping || copy.state !== 'current') return;
      copy.state = 'stale';
      records = new Map(copy.records);
      parents = new Map(copy.parents);
      updateMonitor();
      this.#changed(true);
    };
    const handle = (change: SyncChange<unknown>): void => {
      const recovered = change.type === 'synced' && copy.state === 'stale';
      switch (change.type) {
        case 'updated': {
          const entry = read(change.message);
          if (entry === undefined) {
            records.delete(change.entity.id);
            parents.delete(change.entity.id);
            break;
          }
          records.set(change.entity.id, entry);
          parents.set(change.entity.id, {traceparent: change.message.traceparent});
          revision = Math.max(revision ?? 0, entry.revision);
          break;
        }
        case 'removed':
          records.delete(change.entity.id);
          parents.delete(change.entity.id);
          break;
        case 'synced':
          copy.records = records;
          copy.parents = parents;
          copy.state = 'current';
          revision = Math.max(revision ?? 0, change.message.data.revision);
          break;
        case 'failed':
          copy.state = 'stale';
          failures = 0;
          retry(change.error.error.code);
          break;
      }
      if (copy.state === 'current') copy.revision = revision;
      else if (change.type !== 'failed') return;
      updateMonitor();
      if (recovered) this.#changed(true);
    };
    let result;
    try {
      result = await sdk.sync(families, handle, {timeoutMs: this.#timing.syncMs, onRestarted});
    } catch (error) {
      // Only a module that is stopping is refused the call itself.
      if (this.#stopping) return;
      throw error;
    }
    if (result.status === 'rejected') {
      retry(result.error.error.code);
      return;
    }
    if (copy.warned) {
      copy.warned = false;
      recordLog(log, 'operation.completed', {...fields, 'bunny.outcome': Outcome.succeeded, 'bunny.attempt_count': failures});
    } else if (failures > 0) {
      log.debug('operation.completed', {...fields, 'bunny.outcome': Outcome.succeeded, 'bunny.attempt_count': failures});
    }
    updateMonitor();
  }

  #sessionsChanged(): void {
    this.#monitor?.submit(monitorView({state: this.#sessions.state, revision: this.#sessions.revision, sessions: [...this.#sessions.records.values()]}));
  }

  /** The playback record Now Playing follows: the configured one, or else the first by ID. */
  #playbackChanged(): void {
    const records = [...this.#playback.records.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const chosen = this.#config.playback === undefined ? records[0] : this.#playback.records.get(this.#config.playback);
    this.#cardParent = chosen === undefined ? undefined : this.#playback.parents.get(chosen.id);
    const current = this.#playback.state === 'current';
    const status = {source: this.#playback.state, view: nowPlayingView(chosen, {current})};
    const artwork = chosen?.artwork;
    const context: CardContext = {observation: JSON.stringify(['bunny/modules/playback', chosen?.id, artwork?.generation ?? chosen?.revision]),
      ...(artwork === undefined ? {} : {artwork})};
    const shown = JSON.stringify(status);
    const inputKey = JSON.stringify([status.view, context.observation, artworkKey(artwork)]);
    if (shown === this.#nowPlaying && inputKey === this.#cardInputKey) return;
    this.#nowPlaying = shown; this.#cardInputKey = inputKey;
    this.#monitor?.submitPlayback(status, context);
  }

  // Records

  /**
   * The device's capabilities. The device record lists at most `MAX_LISTED` playlists and renditions; a command's
   * admission passes the IDs it names, which the library holds, so a playlist beyond the listed ones still starts.
   */
  #capabilities(admitted?: {playlistIds: string[]}): Capabilities {
    const catalog = this.#catalog;
    return {
      power: {supported: true}, brightness: {supported: true, minimum: 0, maximum: 100}, modes: {supported: true, values: [...HUB_MODES]},
      moments: {supported: true, moods: [...MOMENT_MOODS], maxDurationMs: MOMENT_MAX_MS, coversStatus: this.#monitor?.momentSummary().overStatus ?? defaultMoments.overStatus,
        art: {formats: ['png', 'gif'], maxBytes: MAX_ART_BYTES, notices: ['rain-forecast'], ...(this.#hostedArt() ? {stageVersion: '2.1'} : {})}},
      media: {
        supported: true, actions: [...MEDIA_ACTIONS], playlistIds: admitted?.playlistIds ?? (catalog?.playlists ?? []).slice(0, MAX_LISTED).map(item => item.id),
        renditionIds: (catalog?.renditions ?? []).slice(0, MAX_LISTED).map(item => item.id),
      },
      scenes: {supported: false}, zones: {supported: false}, preview: {supported: false},
    };
  }

  #generation(): {epoch: string; sequence: number} {
    return {epoch: this.#epoch, sequence: this.#player?.getState().generation ?? 0};
  }

  /**
   * The last transmission a record would show: `base`, the committed one or a completion's about to commit, unless one
   * of the module's own paints went out later. A probe only reads, so it never counts.
   */
  #transmission(base: DeviceRecord['lastTransmission']): DeviceRecord['lastTransmission'] {
    const transport = this.#player?.getDisplayEvidence().transport;
    if (transport?.ok !== true || transport.source === 'probe') return base;
    if (base.status === 'known' && transport.atMs <= base.transmittedAtMs) return base;
    return {status: 'known', transmittedAtMs: transport.atMs, operationIds: [transport.source === 'upload' ? 'media' : transport.source]};
  }

  /** The device record without its revision: the general `device/2.0` family (#918). */
  #deviceRecord(transmission: DeviceRecord['lastTransmission']): Omit<DeviceRecord, 'revision'> {
    const player = this.#player, store = this.#store;
    const state = player?.getState(), evidence = player?.getDisplayEvidence();
    // The last Hub mode the module was given, the device's desired mode (ADR 0014).
    const mode = this.#monitor?.currentMode();
    const brightness = evidence?.brightness.observed ?? null, screen = evidence?.screen.observed ?? null;
    const times = [brightness?.atMs, screen?.atMs].filter((value): value is number => value !== undefined);
    const pending = store?.pending() ?? [];
    const outcome = store?.lastOutcome() as CompletedOutcome | undefined;
    const brightnessReadbacks = store?.brightnessReadbacks(this.#context.clock.now()) ?? [];
    return {
      id: this.#device, kind: PIXOO_KIND, ...(this.#config.device.label === undefined ? {} : {label: this.#config.device.label}),
      availability: state?.availability === 'available' ? 'available' : state?.availability === 'offline' ? 'unavailable' : 'unknown',
      configurationRevision: store?.configurationRevision ?? 0, generation: this.#generation(), capabilities: this.#capabilities(),
      desired: {
        power: evidence === undefined ? UNKNOWN : known(evidence.requestedScreenOn),
        brightness: evidence?.requestedBrightness === null || evidence === undefined ? UNKNOWN : known(evidence.requestedBrightness),
        mode: mode === undefined ? UNKNOWN : known(mode),
      },
      observed: times.length === 0 ? UNKNOWN : {
        status: 'known', observedAtMs: Math.min(...times), power: screen === null ? UNKNOWN : known(screen.value), brightness: brightness === null ? UNKNOWN : known(brightness.value),
      },
      pending: pending.length, pendingKinds: [...new Set(pending.map(command => command.family))],
      lastOutcome: outcome === undefined ? UNKNOWN : {status: 'known', outcome},
      lastTransmission: structuredClone(transmission), externalControl: UNKNOWN,
      ...(brightnessReadbacks.length === 0 ? {} : {brightnessReadbacks}),
    };
  }

  #displayRecord(): Omit<DisplayRecord, 'revision'> | undefined {
    const monitor = this.#monitor, player = this.#player;
    if (monitor === undefined || player === undefined) return undefined;
    const status = monitor.status(), playing = monitor.nowPlayingSummary(), state = player.getState();
    const layout = monitor.layout() ?? undefined;
    const item = player.getSession()?.playlist.items.find(entry => entry.id === state.itemId);
    const {filter, cadenceMs} = status.configuration;
    return {
      id: this.#device, mode: status.mode, pendingMode: status.pendingMode, base: status.base, participating: status.participating, showing: playing.showing,
      monitor: {
        filter, cadenceMs, connection: status.sourceConnection, sessions: layout?.total ?? 0, matched: layout?.matched ?? 0,
        attention: layout?.attentionTotal ?? 0, page: layout?.page ?? 0, pages: layout?.pages ?? 1,
      },
      nowPlaying: {media: playing.setting.media, card: playing.view.card, stale: playing.view.card && playing.view.stale, takeover: playing.takeover},
      moments: monitor.momentSummary(),
      player: {
        state: state.state, intent: state.intent, playlistId: state.playlistId, itemId: state.itemId, renditionId: item?.renditionId ?? null,
        lastError: state.lastError?.code ?? null,
      },
    };
  }

  /** Every record the module serves, as JSON without its revision, by `<family>/<id>`, with the device's last transmission. */
  #records(transmission = this.#transmission(this.#lastTransmission)): Map<string, string> {
    const records = new Map<string, string>();
    records.set(`device/${this.#device}`, JSON.stringify(this.#deviceRecord(transmission)));
    const display = this.#displayRecord();
    if (display !== undefined) records.set(`${FAMILIES.display}/${this.#device}`, JSON.stringify(display));
    for (const [key, json] of this.#catalogRecords) records.set(key, json);
    return records;
  }

  #hostedArt(): boolean {
    return animationRoute(this.#config.device.profile.name) === 'hosted';
  }

  /** A state draft for one record, from its family, its JSON and its revision. */
  #state(key: string, json: string, revision: number): {key: string; draft: StateDraft} {
    const slash = key.indexOf('/'), family = key.slice(0, slash), id = key.slice(slash + 1);
    const type = family === 'device' ? 'org.bunny.device.updated' : `org.bunny.${family}.updated`;
    const data = JSON.parse(json) as DeviceRecord | DisplayRecord | RenditionRecord | PlaylistRecord;
    let dataschema = family === FAMILIES.display ? DISPLAY_SCHEMA : schemaOf(family);
    if (family === 'device') {
      dataschema = 'brightnessReadbacks' in data ? DEVICE_READBACK_SCHEMA : this.#hostedArt() ? HOSTED_DEVICE_SCHEMA : DEVICE_SCHEMA;
    }
    if (family === FAMILIES.rendition && 'frameCount' in data) dataschema = renditionSchemaOf(data.frameCount);
    return {key: `bunny.state.${family}.${id}`, draft: {type, subject: id, dataschema, data: {...data, id, revision}}};
  }

  /** Serves a sync of the families asked for: the current records at the module's revision. */
  #snapshot(families: readonly string[]): Snapshot {
    const store = this.#store;
    if (store === undefined) return {revision: 0, states: []};
    const states: StateDraft[] = [];
    for (const [key, shown] of this.#shown) {
      if (families.includes(key.slice(0, key.indexOf('/')))) states.push(this.#state(key, shown.json, shown.revision).draft);
    }
    return {revision: this.#servedRevision, states};
  }

  /** Runs `work` after every admission and publish before it has settled. */
  #serialize<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#serial.then(work);
    this.#serial = next.catch(() => undefined);
    return next;
  }

  /** Publishes what changed, after the admissions and publishes before it; see `#publishNow`. */
  #publish(work?: Work): Promise<void> {
    return this.#serialize(() => this.#publishNow(work));
  }

  /**
   * Publishes, in one transaction, every record that changed since it was last served, at a new revision, and a removal
   * for each catalog entry that is gone. `work.before` runs first in the same transaction, such as a command's
   * acceptance or completion, and `work.add` may add its own messages after the records; `work.transmission` is the
   * device's last transmission once it commits. Only a committed transaction changes what the module serves and its
   * last transmission, so a rollback leaves both at what followers heard. Ticks and polls that change nothing publish
   * nothing.
   */
  async #publishNow(work?: Work): Promise<void> {
    const outbox = this.#outbox, store = this.#store;
    if (outbox === undefined || store === undefined) return;
    const changes = (records: Map<string, string>): {changed: [string, string][]; removed: string[]} =>
      ({changed: [...records].filter(([key, json]) => this.#shown.get(key)?.json !== json
        || key === `${FAMILIES.display}/${this.#device}` && this.#detailVersion !== this.#publishedDetails),
      removed: [...this.#shown.keys()].filter(key => !records.has(key))});
    if (work === undefined) {
      const {changed, removed} = changes(this.#records());
      if (changed.length === 0 && removed.length === 0) {
        this.#changedAt = undefined;
        return;
      }
    }
    const applied: [string, Shown | undefined][] = [];
    let transmission = this.#lastTransmission, revision = this.#servedRevision, detailVersion = this.#publishedDetails;
    await outbox.transaction(add => {
      // This publish takes every change so far; one after this point waits for the next.
      this.#changedAt = undefined;
      work?.before?.();
      transmission = this.#transmission(work?.transmission ?? this.#lastTransmission);
      const {changed, removed} = changes(this.#records(transmission));
      detailVersion = this.#detailVersion;
      const parent = work?.parent === undefined ? {} : {parent: work.parent};
      if (changed.length > 0 || removed.length > 0) {
        revision = store.nextRevision();
        for (const [key, json] of changed) {
          const {key: routing, draft} = this.#state(key, json, revision);
          add(routing, {kind: 'state', ...draft}, parent);
          applied.push([key, {json, revision}]);
        }
        for (const key of removed) {
          const slash = key.indexOf('/'), family = key.slice(0, slash), id = key.slice(slash + 1);
          add(`bunny.state.${family}.${id}`, {
            kind: 'removal', type: `org.bunny.${family}.removed`, subject: id, dataschema: REMOVAL_SCHEMA,
            data: {entity: {family, id}, revision, reason: 'deleted'},
          }, parent);
          applied.push([key, undefined]);
        }
      }
      work?.add?.(add);
    });
    // Committed: the records went out, or wait in the outbox for the next send.
    for (const [key, shown] of applied) {
      if (shown === undefined) this.#shown.delete(key);
      else this.#shown.set(key, shown);
    }
    this.#servedRevision = revision;
    this.#publishedDetails = detailVersion;
    this.#lastTransmission = transmission;
  }

  /**
   * A change somewhere in the player or the presentation: publishes what changed, once, after the current turn. While
   * a command runs, it waits up to `COALESCE_MS`, so the command's completion usually carries the change in its own
   * transaction and the wait then finds nothing left to publish. A moment's command runs for its whole life.
   * Publish its acknowledged picture and any source loss or recovery after the current turn even then (Hub #1724,
   * #1974). A wait already under way then finds nothing left, or waits on for the changes after it.
   */
  #changed(prompt = false): void {
    if (this.#stopping) return;
    this.#changedAt ??= this.#context.clock.now();
    if (prompt) {
      queueMicrotask(() => { this.#publishWaiting(); });
      return;
    }
    if (this.#publishing) return;
    this.#publishing = true;
    this.#publishChanges();
  }

  /** Publishes the waiting change after the current turn, or once no command runs or it has waited `COALESCE_MS`. */
  #publishChanges(): void {
    const since = this.#changedAt;
    const waited = since === undefined ? COALESCE_MS : this.#context.clock.now() - since;
    if (this.#running > 0 && waited < COALESCE_MS) {
      this.#after(COALESCE_MS - waited, () => { this.#publishChanges(); });
      return;
    }
    queueMicrotask(() => {
      this.#publishing = false;
      this.#publishWaiting();
    });
  }

  /** Publishes the waiting change, unless another publish, such as a command's completion, carried it already. */
  #publishWaiting(): void {
    if (this.#stopping || this.#changedAt === undefined) return;
    void this.#publish().catch((error: unknown) => { this.#failedWrite(error); });
  }

  /** A storage failure while the module runs: one ERROR record; the change waits for the next one. */
  #failedWrite(error: unknown): void {
    if (this.#stopping) return;
    recordLog(this.#context.log, 'operation.failed', {
      'bunny.device.id': this.#device, 'bunny.operation': 'storage', 'bunny.code': storageIsFull(error) ? 'capacity' : 'internal', 'error.type': error instanceof Error ? error.name : 'unknown',
    });
  }

  #setCatalog(catalog: Catalog): void {
    this.#catalog = catalog;
    this.#catalogRecords = new Map([
      ...catalog.renditions.map((rendition): [string, string] => [`${FAMILIES.rendition}/${rendition.id}`, JSON.stringify(rendition)]),
      ...catalog.playlists.map((playlist): [string, string] => [`${FAMILIES.playlist}/${playlist.id}`, JSON.stringify(playlist)]),
    ]);
  }

  /**
   * The library's catalog, as the module serves it: every rendition and playlist, with each rendition's compatibility
   * with the device's profile. Reading it reads no frames. A multi-frame rendition the hosted profile has not checked is
   * checked now when it is new, as right after its import; one the first read meets is listed as compatible, as its
   * timing allows, until `#checkHosted` checks its frames after the start. Each check is kept by rendition and profile,
   * so a rendition's frames are read once, not at every start, catalog change or playlist start.
   */
  async #loadCatalog(): Promise<Catalog> {
    const library = this.#library;
    if (library === undefined) return {renditions: [], playlists: []};
    const {profile} = this.#config.device, stillDelayMs = this.#options.transport.simulated ? 100 : 500;
    const first = this.#catalog === undefined;
    const renditions: Catalog['renditions'] = [];
    for (const item of await library.catalogMedia(profile, stillDelayMs)) {
      let {compatible} = item;
      if (compatible === undefined && (first || this.#unchecked.has(item.renditionId))) {
        this.#unchecked.add(item.renditionId);
        compatible = true;
      }
      compatible ??= await this.#checkFrames(library, item.renditionId);
      renditions.push({id: item.renditionId, assetId: item.assetId, name: item.name, format: item.format, frameCount: item.frameCount, durationMs: item.durationMs, compatible});
    }
    // A rendition gone from the library takes its kept checks with it.
    const present = new Set(renditions.map(item => item.id));
    for (const gone of (this.#catalog?.renditions ?? []).filter(item => !present.has(item.id))) {
      this.#store?.dropHostedChecks(gone.id);
      this.#unchecked.delete(gone.id);
    }
    const playlists = (await library.listPlaylists()).map(playlist => ({
      id: playlist.id, name: playlist.name, playlistRevision: playlist.revision, repeat: playlist.repeat, shuffle: playlist.shuffle,
      items: playlist.items.map(item => ({id: item.id, renditionId: item.renditionId, playback: item.playback})),
    }));
    return {renditions, playlists};
  }

  /** Checks a rendition's frames against the hosted profile; the library keeps the result. Unreadable frames play nowhere for now. */
  async #checkFrames(library: Library, renditionId: string): Promise<boolean> {
    try {
      return await library.playbackCompatible(renditionId, this.#config.device.profile, this.#options.transport.simulated ? 100 : 500);
    } catch {
      return false;
    }
  }

  /**
   * After the first read of the catalog, checks the frames of each hosted rendition it listed unchecked, one at a time
   * between other reads of the catalog, and publishes a rendition whose frames do not fit as incompatible.
   */
  async #checkHosted(): Promise<void> {
    const library = this.#library;
    for (const renditionId of [...this.#unchecked]) {
      if (this.#stopping || library === undefined) return;
      const step = this.#catalogTail.then(async () => {
        if (!this.#unchecked.delete(renditionId)) return;
        const fits = await this.#checkFrames(library, renditionId);
        const catalog = this.#catalog;
        if (fits || catalog === undefined) return;
        this.#setCatalog({...catalog, renditions: catalog.renditions.map(item => item.id === renditionId ? {...item, compatible: false} : item)});
        this.#changed();
      });
      this.#catalogTail = step.catch(() => undefined);
      await step;
    }
  }

  // Commands

  async #respond(): Promise<void> {
    const {sdk} = this.#context;
    const key = (family: string): string => `bunny.cmd.${family}.${this.#device}`;
    const control = (): PixooControl => {
      if (this.#control === undefined) throw new Error('the Pixoo has no control');
      return this.#control;
    };
    await sdk.respond<{playlistId: string; requireMode?: string}>(key('media-start'), command =>
      this.#admit(command, 'media-start', {family: 'media-start', data: command.data}, () => control().start(command.data.playlistId),
        () => this.#modeRefused(command.data.requireMode, true)));
    await sdk.respond<{action: MediaAction; requireMode?: string}>(key('media-control'), command =>
      this.#admit(command, 'media-control', {family: 'media-control', data: command.data}, () => control().control(command.data.action), () => {
        const {action, requireMode} = command.data;
        const starts = STARTING_ACTIONS.includes(action);
        if (requireMode === undefined && starts && this.#player?.getSession() === null) return errorBody('invalid-state', {detail: 'nothing is selected to resume'});
        return this.#modeRefused(requireMode, starts);
      }));
    await sdk.respond<{mode: HubMode}>(key('device-mode-set'), command =>
      this.#admit(command, 'device-mode-set', {family: 'device-mode-set', data: command.data}, () => control().mode(command.data.mode)));
    await sdk.respond<{percent: number}>(key('brightness-set'), command =>
      this.#admit(command, 'brightness-set', {family: 'brightness-set', data: command.data}, () => control().brightness(command.data.percent)));
    await sdk.respond<{on: boolean}>(key('power-set'), command =>
      this.#admit(command, 'power-set', {family: 'power-set', data: command.data}, () => control().power(command.data.on)));
    await sdk.respond<ShowRequest>(key(FAMILIES.show), command =>
      this.#admit(command, FAMILIES.show, undefined, () => control().show(command.data.renditionId, command.data.playback), () =>
        this.#library?.renditionExists(command.data.renditionId) === true ? this.#modeRefused(undefined, true) : errorBody('not-found', {detail: 'no such rendition'})));
    await sdk.respond<MonitorSetRequest>(key(FAMILIES.monitor), command =>
      this.#admit(command, FAMILIES.monitor, undefined, () => control().view({operation: 'view', filter: command.data.filter, cadenceMs: command.data.cadenceMs})));
    await sdk.respond<NowPlayingSetRequest>(key(FAMILIES.nowPlaying), command =>
      this.#admit(command, FAMILIES.nowPlaying, undefined, () => control().nowPlaying(command.data.media)));
    await sdk.respond<MomentsSetRequest>(key(FAMILIES.moments), command =>
      this.#admit(command, FAMILIES.moments, undefined, () => control().moments(command.data.overStatus)));
    await sdk.respond<MomentPlayRequest>(key('moment-play'), command => this.#momentCommand(command));
    await sdk.respond<ArtStageRequest>(key('art-stage'), command => {
      const art = this.#art;
      if (art === undefined) return errorBody('unavailable', {detail: 'the private art store is not running'});
      let admittedAtMs = this.#context.clock.now();
      return this.#admit(command, 'art-stage', undefined, async () => {
        try {
          await art.stage(command.data, admittedAtMs);
          return OBSERVED;
        } catch (error) {
          return error instanceof SdkError ? {result: Outcome.failed, evidence: Outcome.none, error: error.body.error} : errorCompletion(error);
        }
      }, () => artCommandRefusal(command.source)
        ?? (command.dataschema === EXTENDED_ART_STAGE_SCHEMA && !this.#hostedArt()
          ? errorBody('unsupported-capability', {detail: 'Only the hosted Pixoo route accepts extended art stages.'}) : art.stageRefusal(command.data)), false,
      () => { admittedAtMs = this.#context.clock.now(); });
    });
    await sdk.respond<PlaylistChangeRequest>(key(FAMILIES.playlistChange), command =>
      this.#admit(command, FAMILIES.playlistChange, undefined, () => control().playlist(command.data.change), undefined, true));
    await sdk.respond<AssetChangeRequest>(key(FAMILIES.assetChange), command =>
      this.#admit(command, FAMILIES.assetChange, undefined, () => this.#asset(command.data.change), undefined, true));
    await sdk.respond<NoticeDismissRequest>(key(FAMILIES.dismiss), command =>
      this.#admit(command, FAMILIES.dismiss, undefined, () => this.#dismiss(command), () => {
        const session = this.#sessions.records.get(command.data.session);
        return session?.outcome.notices.some(notice => notice.id === command.data.noticeId) === true ? undefined : errorBody('not-found', {detail: 'no such notice'});
      }));
  }

  async #pruneArt(): Promise<void> {
    try {
      await this.#art?.prune();
      if (this.#artCleanupFailed) recordLog(this.#context.log, 'operation.completed', {'bunny.device.id': this.#device, 'bunny.operation': 'storage', 'bunny.outcome': Outcome.succeeded});
      this.#artCleanupFailed = false;
    } catch (error) {
      if (!this.#artCleanupFailed) this.#failedWrite(error);
      this.#artCleanupFailed = true;
    }
    if (!this.#stopping) this.#after(60_000, () => this.#pruneArt());
  }

  async #momentCommand(command: Command<MomentPlayRequest>): Promise<Reply> {
    let art: ArtLease | undefined;
    const result = await this.#admit(command, 'moment-play', {family: 'moment-play', data: command.data},
      () => this.#playMoment(command.data, art).finally(() => { art?.release(); }),
      () => (command.data.art === undefined ? undefined : artCommandRefusal(command.source) ?? this.#art?.referenceRefusal(command.data.art.compositionId))
        ?? this.#momentRefused(command.data), false, () => {
        if (command.data.art !== undefined) art = this.#art?.retain(command.data.art.compositionId);
        this.#store?.rememberMoment(command.data.momentId, this.#context.clock.now());
      });
    if ('error' in result) art?.release();
    return result;
  }

  /**
   * Whether a moment is refused before it is accepted: one seen before, one that missed its window, one while another
   * waits or plays, or one the current presentation does not admit. The start checks the presentation again.
   */
  #momentRefused(moment: MomentPlayRequest): ErrorBody | undefined {
    const monitor = this.#monitor;
    if (monitor === undefined) return errorBody('invalid-state', {detail: 'the Pixoo has no presentation'});
    if (this.#store?.momentSeen(moment.momentId) === true) return errorBody('invalid-state', {detail: 'this moment was already accepted'});
    if (this.#context.clock.now() > moment.startAtMs + moment.toleranceMs) return errorBody('invalid-state', {detail: 'the moment missed its start window'});
    const noticeRefused = rainNoticeRefusal(moment.notice, moment, this.#context.clock.now());
    if (noticeRefused !== undefined) return noticeRefused;
    if (monitor.momentBusy()) return errorBody('capacity', {detail: 'another moment waits or plays'});
    if ((this.#store?.pending() ?? []).some(command => command.family === 'device-mode-set')) return errorBody('invalid-state', {detail: 'a mode change is pending'});
    const block = monitor.momentBlock(moment.coversStatus);
    return block === null ? undefined : errorBody('invalid-state', {detail: block});
  }

  /** Runs an accepted moment with its retained exact art, or mood content drawn by the render worker. */
  #playMoment(moment: MomentPlayRequest, art?: ArtLease): Promise<Completion> {
    const control = this.#control;
    if (control === undefined) return Promise.resolve(errorCompletion(new Error('no control')));
    const {momentId, coversStatus, durationMs, startAtMs, toleranceMs} = moment;
    if (moment.art !== undefined && art === undefined) return Promise.resolve({result: Outcome.failed, evidence: Outcome.none, error: errorBody('not-found').error});
    return control.moment({momentId, coversStatus, durationMs, startAtMs, toleranceMs, ...(moment.notice === undefined ? {} : {notice: moment.notice}),
      ...(art === undefined ? {frames: () => this.#render({kind: 'moment', content: momentContent(moment)})}
        : {frames: async () => moment.notice === undefined ? art.frames() : this.#render({kind: 'moment', content: {kind: 'art-notice', frames: await art.frames(), notice: moment.notice}}), delayMs: art.delayMs})});
  }

  /**
   * The mode rules a playback command meets at admission, in the admission queue so the check and a mode change cannot
   * race (ADR 0014). A command that carries `requireMode` is refused with `invalid-request`: the Pixoo takes no mode
   * precondition from a caller, and routines check their own against the device record. A start (`media-start`,
   * `pixoo-media-show`, resume or restart-with-changes) is refused with `invalid-state` in Work, or while a
   * `device-mode-set` is accepted and not completed: an accepted change stays pending until its outcome commits, after
   * the presentation applied it, so that record covers the whole window. Nothing is queued or deferred.
   */
  #modeRefused(requireMode: string | undefined, starts: boolean): ErrorBody | undefined {
    if (requireMode !== undefined) return errorBody('invalid-request', {detail: 'the Pixoo takes no mode precondition from a caller'});
    if (!starts) return undefined;
    const monitor = this.#monitor;
    if (monitor === undefined) return errorBody('invalid-state', {detail: 'the Pixoo has no presentation'});
    if ((this.#store?.pending() ?? []).some(command => command.family === 'device-mode-set')) return errorBody('invalid-state', {detail: 'a mode change is pending'});
    return monitor.currentMode() === 'work' ? errorBody('invalid-state', {detail: 'playback is not admitted in Work'}) : undefined;
  }

  /**
   * Admits one command. It refuses, before acting, a command that breaks its schema, uses a request ID again for other
   * content, names a stale configuration or generation, asks for what the device does not offer, or fails its own check.
   * A repeated request is accepted again and changes nothing. Otherwise it stores its record of the work in the
   * transaction that publishes the device's new pending count, replies accepted, and runs the work; its outcome follows
   * through the outbox. Admissions run one at a time, after the publishes before them.
   */
  async #admit(command: Command<object>, family: string, general: DeviceCommand | undefined, work: () => Promise<Completion>, check?: Check, catalog = false, accepted?: () => void): Promise<Reply> {
    const {log, clock} = this.#context;
    const {requestId} = command.data;
    const fields: LogFields = {'bunny.device.id': this.#device, ...requestField(requestId)};
    const refuse = (body: ErrorBody): ErrorBody => {
      recordLog(log, 'command.rejected', {...fields, 'bunny.outcome': Outcome.rejected, 'bunny.code': body.error.code}, command);
      return body;
    };
    if (this.#store === undefined || this.#stopping) return refuse(errorBody('unavailable', {detail: 'the Pixoo is stopping'}));
    const checked = this.#validator.validate(command, {nowMs: clock.now()});
    if (!checked.ok) return refuse(errorBody(checked.error.code, {detail: 'the command does not follow its schema'}));
    const digest = createHash('sha256').update(canonical({family, subject: command.subject ?? null, data: command.data})).digest('hex');
    return this.#serialize(async () => {
      const store = this.#store;
      if (store === undefined || this.#stopping) return refuse(errorBody('unavailable', {detail: 'the Pixoo is stopping'}));
      const earlier = store.request(command.source, requestId);
      if (earlier !== undefined) {
        if (earlier !== digest) return refuse(errorBody('duplicate-conflict', {detail: 'the requestId was used for another command'}));
        recordLog(log, 'command.completed', {...fields, 'bunny.outcome': 'duplicate'}, command);
        return {status: 'accepted'};
      }
      const guards = command.data as {expectedConfigurationRevision?: number; expectedGeneration?: {epoch: string; sequence: number}};
      if (guards.expectedConfigurationRevision !== undefined && guards.expectedConfigurationRevision !== store.configurationRevision) {
        return refuse(errorBody('revision-conflict', {detail: 'the configuration revision has moved on'}));
      }
      const generation = this.#generation();
      if (guards.expectedGeneration !== undefined && (guards.expectedGeneration.epoch !== generation.epoch || guards.expectedGeneration.sequence !== generation.sequence)) {
        return refuse(errorBody('revision-conflict', {detail: 'the device generation has moved on'}));
      }
      if (general !== undefined && !commandSupported(this.#admissionCapabilities(general), general)) {
        return refuse(errorBody('unsupported-capability', {detail: 'the Pixoo does not offer that'}));
      }
      const refusal = check?.();
      if (refusal !== undefined) return refuse(refusal);
      try {
        // The record of the work commits before the reply, in the transaction that publishes the device's new pending count.
        await this.#publishNow({
          parent: command,
          before: () => { store.accept({source: command.source, requestId, digest, family, type: command.type, traceparent: command.traceparent, acceptedAtMs: clock.now()}); accepted?.(); },
        });
      } catch {
        return refuse(errorBody('capacity', {detail: 'the Pixoo could not store the command'}));
      }
      recordLog(log, 'command.executing', fields, command);
      this.#running += 1;
      void this.#run(command, family, work, catalog).finally(() => { this.#running -= 1; });
      return {status: 'accepted'};
    });
  }

  /** The capabilities a device command is checked against: a playlist to start is offered when the library holds it. */
  #admissionCapabilities(command: DeviceCommand): Capabilities {
    if (command.family !== 'media-start') return this.#capabilities();
    const {playlistId} = command.data;
    return this.#capabilities({playlistIds: this.#library?.playlistExists(playlistId) === true ? [playlistId] : []});
  }

  /**
   * Runs an accepted command's work and reports its outcome. A catalog command's change is committed, so its outcome
   * never waits on the read of the catalog after it. A failure to store the outcome leaves it for the next start.
   */
  async #run(command: Command<object>, family: string, work: () => Promise<Completion>, catalog: boolean): Promise<void> {
    const call = this.#context.trace.start('bunny.device.call', {
      parent: command, kind: 'client', attributes: {'bunny.device.id': this.#device, ...requestField(command.data.requestId)},
    });
    let completion: Completion | undefined;
    let acknowledgmentSaved = false;
    let acknowledged: BrightnessReadback | undefined;
    try {
      if (family === 'brightness-set' && command.source === 'bunny/core' && this.#player !== undefined) {
        const data = command.data as BrightnessSetRequest;
        const configurationRevision = data.expectedConfigurationRevision ?? this.#store?.configurationRevision ?? 0;
        const generation = data.expectedGeneration ?? this.#generation();
        const result = await this.#player.setBrightnessWithReadback(data.percent, this.#timing.reachMs, async write => {
          if (this.#stopping) return;
          completion = deviceCompletion(write, 'display');
          acknowledged = {
            requestId: data.requestId, configurationRevision, generation, requestedPercent: data.percent,
            transmittedAtMs: write.timing.completedAtMs, reading: {status: 'pending'},
          };
          await this.#complete(command, family, completion, acknowledged);
          acknowledgmentSaved = true;
        });
        completion = deviceCompletion(result.write, 'display');
        if (acknowledged !== undefined) {
          const {readback} = result;
          acknowledged.reading = readback === undefined ? {status: 'unavailable'}
            : {status: 'known', percent: readback.value, observedAtMs: readback.atMs};
        }
      } else completion = await work();
    } catch (error) {
      completion ??= errorCompletion(error);
    }
    call.end(completion.result === Outcome.succeeded ? 'unset' : 'error');
    if (this.#stopping) return;
    // The runtime aborts a stopping module's workers first, so a moment cut off there reports at the next start, as any other does.
    if (family === 'moment-play' && this.#context.signal.aborted) return;
    if (catalog) await this.#readCatalog('command');
    try {
      const readback = acknowledged;
      if (readback?.reading.status === 'pending') readback.reading = {status: 'unavailable'};
      if (!acknowledgmentSaved) await this.#complete(command, family, completion, readback);
      else if (readback !== undefined) {
        await this.#publish({parent: command, before: () => this.#store?.saveBrightnessReadback(readback, this.#context.clock.now())});
      }
      if (family === FAMILIES.assetChange) {
        const {change} = command.data as AssetChangeRequest;
        if (change.operation === 'import' && 'staged' in change.content) await this.#uploads?.completed(command.source, command.data.requestId, change.content.staged.file);
      }
    } catch (error) {
      this.#failedWrite(error);
    }
  }

  /**
   * Reads the catalog, after the start and again after a library change, one read at a time. The first read is served
   * at once at the current revision, since no copy holds the catalog yet; a later read's changes go out with the next
   * publish, such as the command's completion.
   */
  async #refreshCatalog(): Promise<void> {
    const next = this.#catalogTail.then(async () => {
      const catalog = await this.#loadCatalog();
      if (this.#catalog !== undefined) {
        this.#setCatalog(catalog);
        return;
      }
      await this.#serialize(() => {
        this.#setCatalog(catalog);
        for (const [key, json] of this.#catalogRecords) this.#shown.set(key, {json, revision: this.#servedRevision});
        return Promise.resolve();
      });
    });
    this.#catalogTail = next.catch(() => undefined);
    await next;
  }

  /** Stores a command's outcome with every changed record, publishes them, and logs the completion. */
  async #complete(command: {source: string; type: string; subject?: string; traceparent: string; data: {requestId: string}}, family: string, completion: Completion, readback?: BrightnessReadback): Promise<void> {
    const store = this.#store;
    if (store === undefined) return;
    const {requestId} = command.data;
    const {clock} = this.#context;
    const outcome = {requestId, result: completion.result, evidence: completion.evidence, ...(completion.error === undefined ? {} : {error: completion.error})};
    const {ended} = completion;
    // The outcome commits with the device's new pending count, last outcome and last transmission, and any catalog change.
    // The outbox records its publication, at INFO or, for a failed or uncertain one, WARN, so the module adds no record.
    await this.#publish({
      parent: command as Message<unknown>,
      ...(completion.transmission === undefined ? {} : {transmission: {status: 'known', requestId, ...completion.transmission}}),
      before: () => {
        store.complete(command.source, requestId, clock.now());
        store.saveLastOutcome(outcome);
        if (readback !== undefined) store.saveBrightnessReadback(readback, clock.now());
      },
      add: add => {
        add(`bunny.event.${family}.${this.#device}`, {
          kind: 'outcome', type: command.type.replace(/\.requested$/, '.completed'), subject: this.#device, dataschema: OUTCOME_SCHEMA, data: outcome,
        }, {parent: command});
        if (ended !== undefined) {
          const {momentId} = command.data as {momentId?: string};
          if (momentId !== undefined) {
            add(`bunny.event.moment-ended.${this.#device}`, {
              kind: 'occurrence', type: 'org.bunny.moment.ended', subject: this.#device, dataschema: MOMENT_ENDED_SCHEMA,
              data: {requestId, momentId, ...ended} satisfies MomentEnded,
            }, {parent: command});
          }
        }
      },
    });
  }

  /** Reports each command accepted before this start and never completed: uncertain, since its work may have begun. */
  async #reportUnfinished(): Promise<void> {
    const store = this.#store;
    if (store === undefined) return;
    for (const command of store.pending()) {
      const error: ErrorDetail = errorBody('uncertain-result', {detail: 'the Pixoo restarted before it reported this command'}).error;
      await this.#complete({...command, data: {requestId: command.requestId}}, command.family, {result: Outcome.uncertain, evidence: Outcome.none, error});
    }
  }

  /** One media change. An import's content comes inline, or as a file staged in the module's private folder. */
  async #asset(change: AssetChangeRequest['change']): Promise<Completion> {
    const control = this.#control;
    if (control === undefined) return errorCompletion(new Error('no control'));
    const {signal, files} = this.#context;
    switch (change.operation) {
      case 'import': {
        const bytes = await this.#content(change.content, files());
        if (!(bytes instanceof Uint8Array)) return bytes;
        return control.asset({operation: 'import', name: change.name, bytes}, signal);
      }
      case 'render': return control.asset(change.transform === undefined ? {operation: 'render', assetId: change.assetId} : {operation: 'render', assetId: change.assetId, transform: change.transform}, signal);
      case 'delete': return control.asset({operation: 'delete', assetId: change.assetId}, signal);
    }
  }

  /**
   * An import's bytes. Inline content is base64 of at most `MAX_INLINE_BYTES`. Staged content is a file in the module's
   * `incoming` folder named by its SHA-256, which the uploader put there; its size and hash must match.
   */
  async #content(content: {inline: string} | {staged: {file: string; bytes: number}}, folder: string): Promise<Uint8Array | Completion> {
    const refused = (code: ErrorCode, detail: string): Completion => ({result: Outcome.failed, evidence: Outcome.none, error: errorBody(code, {detail}).error});
    if ('inline' in content) {
      const bytes = Buffer.from(content.inline, 'base64');
      return bytes.length > MAX_INLINE_BYTES ? refused('too-large', 'inline media is limited to 160 KiB') : bytes;
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(join(folder, 'incoming', content.staged.file));
    } catch {
      return refused('not-found', 'no such staged file');
    }
    if (bytes.length !== content.staged.bytes || createHash('sha256').update(bytes).digest('hex') !== content.staged.file) {
      return refused('invalid-request', 'the staged file does not match its size and hash');
    }
    return bytes;
  }

  /**
   * Dismisses a finished turn on the Pixoo only: the module acknowledges the notice for its own consumer ID, `pixoo`,
   * and the core records it for this consumer alone (#918). The core commits before it replies, and the session's state
   * at its new revision is the evidence.
   */
  async #dismiss(command: Command<NoticeDismissRequest>): Promise<Completion> {
    const {session, noticeId} = command.data;
    const result = await this.#context.sdk.request(`bunny.cmd.notice-acknowledge.${session}`, {
      type: 'org.bunny.notice.acknowledge.requested', subject: session, dataschema: NOTICE_ACKNOWLEDGE_SCHEMA, data: {consumerId: CONSUMER, noticeId},
    }, {timeoutMs: ACKNOWLEDGE_MS, parent: command});
    switch (result.status) {
      case 'accepted': return OBSERVED;
      case 'rejected': return {result: Outcome.failed, evidence: Outcome.none, error: errorBody(result.error.error.code, {detail: 'the core refused the acknowledgment'}).error};
      case 'uncertain': return {result: Outcome.uncertain, evidence: Outcome.none, error: errorBody('uncertain-result', {detail: 'the core did not answer the acknowledgment'}).error};
    }
  }
}
