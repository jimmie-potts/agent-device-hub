// The Tidbyt module (Hub #930, ADR 0012). It replaces the Tidbyt runner inside the old local controller host at the
// cutover (#840): it shows automatic agent status, from its synced copy of the core's sessions, and what plays, from its
// synced copy of the playback module's `playback` record, as two background installations in the Tidbyt's rotation.
// It is the one writer for the device, behind its lease and its queue, through the one backend its section selects: the
// official cloud or a Tronbyt server (Hub #23), never both and with no failover. Each tile pushes only when what it shows
// changes, at most once every 15 seconds, and pushes an unchanged frame again after 10 minutes. Frames render in a worker
// thread. The module publishes the Tidbyt's `device/2.0` record. On the cloud every control is unsupported and every
// general command is refused with `unsupported-capability`, as the old controller did; a Tronbyt server takes brightness
// the display's mode and bounded moments (see `control.ts`).
//
// Under policy A (ADR 0012, "Failure isolation"), start opens only local resources: the database, the private folder
// with the lease, the API key's secret file and the bus. The module reaches the cloud afterwards, and the cloud's
// errors and timeouts become device state and records, never a module failure. A tile's write is not a command, so it
// has no outcome to report: a write that failed is not sent again, and a later write is a fresh one for the current
// state. A server's commands report theirs in `control.ts`.
import {join} from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {SCHEMA_BASE, errorBody, type ErrorCode, type Message} from '@jimmie-potts/event-contracts/v2';
import type {Capabilities, DeviceRecord} from '@jimmie-potts/event-contracts/v2/devices';
import type {MomentPlayRequest, PlaybackState} from '@jimmie-potts/event-contracts/v2/families';
import {readSession, type SessionView} from '@jimmie-potts/event-contracts/v2/session';
import {artCommandRefusal} from '@jimmie-potts/event-contracts/v2/art';
import {recordLog, DeviceAvailability, fullDisk, Outbox, SdkError, errorType, type AddMessage, type BunnyModule, type Cancel, type LogFields, type ModuleContext,
  type ModuleContent, type StateDraft, type SyncChange, type SyncedCopy, type TraceContext, Outcome} from '@jimmie-potts/sdk';
import type {ErrorBody} from '@jimmie-potts/event-contracts/v2';
import {TidbytArt, type HeldArt} from './art.js';
import type {RainNotice} from '@jimmie-potts/event-contracts/v2/art-notice';
import {ART_INSTALLATION} from './art-profile.js';
import {TidbytCloudConnection, type CloudFetch, type ListResult, type TidbytConnection, type WriteResult} from './cloud.js';
import {API_KEY_SECRET, configureTidbyt, type TidbytConfig} from './configuration.js';
import {ControlStore, DEFAULT_MODE, DisplayControl, isControlFamily, settleRequests, type TileName} from './control.js';
import {acquireLease, type Lease, type LeaseRefusal} from './lease.js';
import {momentView, type MomentPicture} from './moment-card.js';
import {PLAYBACK_LOST_MS, nowPlayingView} from './nowplaying.js';
import {SIMULATED_DEVICE} from './simulated.js';
import {SimulatedTidbyt} from './simulated-backend.js';
import {statusView} from './status.js';
import type {TileRequest, TileReply} from './tiles.js';
import {TronbytConnection} from './tronbyt.js';
import {CloudQueue, TileWriter, type NotSent, type TileCall, type TileMemory, type TileTarget} from './writer.js';

export const TIDBYT_MODULE = 'tidbyt';
export const DEVICE_SCHEMA = `${SCHEMA_BASE}device/2.0`;
/** The least time between two writes of one tile. */
export const MIN_INTERVAL_MS = 15_000;
/** An unchanged frame is pushed again after this long. */
export const REFRESH_MS = 600_000;
/** How often each tile looks at its copy when nothing changed, as the runner read its feeds. */
export const STATUS_POLL_MS = 30_000;
export const NOW_PLAYING_POLL_MS = 5000;
/** How long one cloud call may take before the module stops waiting for its answer. */
export const CALL_TIMEOUT_MS = 10_000;
/** How long one render may take in its worker thread. */
export const RENDER_TIMEOUT_MS = 5000;
/**
 * How long after its start each tile waits for what it shows to be known: for its copy's first sync, and, for the card,
 * for the playback module's first read, which follows the `unavailable` record that module publishes at each start.
 */
export const START_WINDOW_MS = PLAYBACK_LOST_MS;
/** How long one sync of a copy may take, and the waits before the module syncs again after a failure. */
export const SYNC_TIMEOUT_MS = 5000;
export const RESYNC_FIRST_MS = 1000;
export const RESYNC_MAX_MS = 60_000;
/** The general device commands (#918). The cloud backend refuses each; a Tronbyt server takes `brightness-set`, `device-mode-set` and `moment-play`. */
export const COMMAND_FAMILIES = [
  'power-set', 'brightness-set', 'scene-activate', 'zone-power-set', 'media-start', 'media-control', 'device-mode-set', 'moment-play',
] as const;
const RENDER_WORKER = new URL('./render-worker.js', import.meta.url);
const CORE = 'bunny/core';
const PLAYBACK = 'bunny/modules/playback';

const UNSUPPORTED = {supported: false} as const;
const UNKNOWN = {status: 'unknown'} as const;
/** Every capability unsupported, as the old controller declared every controller v1 capability. */
export const NO_CONTROLS: Capabilities = {
  power: UNSUPPORTED, brightness: UNSUPPORTED, modes: UNSUPPORTED, moments: UNSUPPORTED, media: UNSUPPORTED, scenes: UNSUPPORTED, zones: UNSUPPORTED,
  preview: UNSUPPORTED,
};
/** How a refused lease shows in the start's record. */
const LEASE_REASONS: Readonly<Record<LeaseRefusal, 'busy' | 'unauthorized' | 'unavailable'>> = {busy: 'busy', 'not-private': 'unauthorized', failed: 'unavailable'};
/**
 * A database refusal's registry code: `capacity` for a full disk, `internal` for any other. No other writer can hold the
 * module's database, which it keeps to itself (Hub #972).
 */
function storageCode(error: unknown): ErrorCode {
  if (error instanceof SdkError) return error.body.error.code;
  return fullDisk(error) ? 'capacity' : 'internal';
}

export type TidbytTiming = {minIntervalMs: number; refreshMs: number; statusPollMs: number; nowPlayingPollMs: number};
export type TidbytModuleOptions = {
  /** How the module reaches its backend: `fetch` for a real one, a `SimulatedCloud`'s or `SimulatedTronbyt`'s in tests and disposable runs. */
  transport: CloudFetch;
  /** How long one cloud call may take. Defaults to `CALL_TIMEOUT_MS`. */
  callTimeoutMs?: number;
  /** The render worker's file. A test passes one that never answers, or one that fails. */
  renderWorker?: URL;
  /** How long one render may take. Defaults to `RENDER_TIMEOUT_MS`. */
  renderTimeoutMs?: number;
  /** What a moment shows, as an encoded frame. Defaults to its mood card, drawn in the render worker. Exact art plugs in here (#679, #681). */
  momentPicture?: MomentPicture;
  /** The gate, the refresh and the polls. Defaults to the runner's: 15 s, 10 minutes, 30 s and 5 s. */
  timing?: Partial<TidbytTiming>;
};

/** The routing key of the Tidbyt's device record. */
export const deviceKey = (id: string): string => `bunny.state.device.${id}`;

/** Creates the Tidbyt module with `transport`; its device, cloud device and installations come from its section (#919). */
export function createTidbytModule(options: TidbytModuleOptions): BunnyModule<TidbytConfig> {
  let run: TidbytRun | undefined;
  return {
    manifest: {name: TIDBYT_MODULE, apiVersion: '1.3', configure: configureTidbyt, content: ref => run?.content(ref),
      pages: [{id: 'display', title: 'Tidbyt display', presentation: 'react'}]},
    async start(context) {
      // The runtime starts a module with `configure` only with what `configure` accepted.
      if (context.config === undefined) throw new Error('the Tidbyt module started without its configuration');
      run = new TidbytRun(context, context.config, options);
      await run.open();
    },
    async stop() {
      await run?.stop();
    },
  };
}

/** A copy of another owner's family, the module's view of it, and its recovery. */
type Copy = {
  /** The current copy, or the last one, which keeps its last records after it stopped following. */
  copy: SyncedCopy<object> | undefined;
  /** Whether the copy follows its owner now. */
  following: boolean;
  /** Whether the copy ever synced. */
  everSynced: boolean;
  /** Since when the copy has not followed its owner: the module's start before its first sync. */
  lostSinceMs: number;
  /** Whether a run of failed syncs has been logged. */
  down: boolean;
  resync: Cancel | undefined;
  resyncDelayMs: number;
};

/** One tile: its writer, its evaluation loop and what it last decided to show. */
type Tile = {
  readonly name: TileName | 'art';
  /** The diagnostic contract's `bunny.operation` for the tile's records and spans. */
  readonly operation: 'status' | 'playback' | 'media';
  readonly installation: string;
  readonly writer: TileWriter;
  readonly poll: number;
  /** The message that asked for the next evaluation, which its records and spans continue. */
  trigger: TraceContext | undefined;
  requested: boolean;
  running: Promise<void> | undefined;
  timer: Cancel | undefined;
  /** The code logged for the current run of failed writes, or undefined outside one. */
  failing: ErrorCode | undefined;
  /** Whether a run of the module's own faults in this tile's evaluation has been logged. */
  faulting: boolean;
  targetIdentity: string;
  association: string;
  artworkFailing: ErrorCode | undefined;
};

/** One start of the module, from `start` to `stop`. */
class TidbytRun {
  readonly #context: ModuleContext<TidbytConfig>;
  readonly #config: TidbytConfig;
  readonly #options: TidbytModuleOptions;
  readonly #timing: TidbytTiming;
  readonly #availability: DeviceAvailability;
  /** Work the module started on its own, which its stop waits for. */
  readonly #work = new Set<Promise<void>>();
  readonly #tiles: Tile[] = [];
  readonly #sessions: Copy;
  /** Each session message's view, or null for one the shared read function does not accept, read once per message. */
  readonly #views = new WeakMap<object, SessionView | null>();
  readonly #playback: Copy;
  /** The device's generation epoch for this start. No command replaces the writer, so its generation never moves. */
  readonly #epoch = randomUUID();
  #queue: CloudQueue | undefined;
  #lease: Lease | undefined;
  /** The device record as last committed, which sync serves; undefined until the first commit. */
  #committed: DeviceRecord | undefined;
  /** What the record should say now, which the next commit stores. */
  #wanted: {availability: DeviceRecord['availability']; lastTransmission: DeviceRecord['lastTransmission']} = {availability: 'unknown', lastTransmission: UNKNOWN};
  /** The revision the next commit takes: one above the last committed, kept when a commit fails. */
  #nextRevision = 1;
  /** Commits run one after another, so revisions rise. */
  #committing: Promise<unknown> = Promise.resolve();
  /** Whether the last commit of the device record failed, so the next evaluation publishes it. */
  #dirty = false;
  /** When this start began, on the runtime's clock: the start of each tile's start window. */
  #startedAtMs: number;
  /** Whether a run of faults that escaped the module's own work has been logged. */
  #escaped = false;
  #closing = false;
  #storageDown: ErrorCode | undefined;
  #saveTile: ((installation: string, memory: TileMemory) => void) | undefined;
  /** The Tronbyt display's controls; undefined on the cloud backend. */
  #control: DisplayControl | undefined;
  #art: TidbytArt | undefined;
  #server: TronbytConnection | undefined;
  #ambientUnpinned = false;

  constructor(context: ModuleContext<TidbytConfig>, config: TidbytConfig, options: TidbytModuleOptions) {
    this.#context = context;
    this.#config = config;
    this.#options = options;
    this.#timing = {
      minIntervalMs: config.tronbyt?.minIntervalMs ?? MIN_INTERVAL_MS, refreshMs: config.tronbyt?.refreshMs ?? REFRESH_MS, statusPollMs: STATUS_POLL_MS,
      nowPlayingPollMs: NOW_PLAYING_POLL_MS, ...options.timing,
    };
    this.#availability = new DeviceAvailability({log: context.log, clock: context.clock});
    const now = context.clock.now();
    const copy = (): Copy => ({
      copy: undefined, following: false, everSynced: false, lostSinceMs: now, down: false, resync: undefined, resyncDelayMs: RESYNC_FIRST_MS,
    });
    this.#sessions = copy();
    this.#playback = copy();
    this.#startedAtMs = now;
  }

  async open(): Promise<void> {
    const {sdk, log, clock, trace, database, files, secrets, signal} = this.#context;
    const {id} = this.#config;
    const db = database();
    db.exec(`CREATE TABLE IF NOT EXISTS tidbyt_records (id TEXT PRIMARY KEY, revision INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS tidbyt_tiles (
        installation TEXT PRIMARY KEY, frame_key TEXT, sent_at_ms INTEGER, last_write_at_ms INTEGER, presence TEXT NOT NULL) STRICT`);
    const outbox = new Outbox({sdk, database: db, clock, log, trace});
    const saveRevision = db.prepare('INSERT INTO tidbyt_records (id, revision) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET revision = excluded.revision');
    this.#publishRecord = (record, parent, extra): Promise<boolean> => outbox.transaction(add => {
      saveRevision.run(id, record.revision);
      add(deviceKey(id), {kind: 'state', ...deviceState(record)}, parent === undefined ? undefined : {parent});
      extra?.(add);
    }).then(() => true);
    const saveTile = db.prepare(`INSERT INTO tidbyt_tiles (installation, frame_key, sent_at_ms, last_write_at_ms, presence) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (installation) DO UPDATE SET frame_key = excluded.frame_key, sent_at_ms = excluded.sent_at_ms,
      last_write_at_ms = excluded.last_write_at_ms, presence = excluded.presence`);
    this.#saveTile = (installation, memory): void => {
      saveTile.run(installation, memory.key ?? null, memory.sentAtMs ?? null, memory.lastWriteAtMs ?? null, memory.presence);
    };
    signal.addEventListener('abort', () => { this.#close(); }, {once: true});

    recordLog(log, 'outbox.republished', {'bunny.outbox.republished_count': await outbox.republish()});
    // The record as last committed. Each start publishes a new revision: unknown until the cloud answers.
    const stored = db.prepare('SELECT revision FROM tidbyt_records WHERE id = ?').get(id) as {revision: number} | undefined;
    const {tronbyt} = this.#config;
    // Each backend's device has its own lease, and a handoff happens only under the new one, with the old writer stopped:
    // a runtime stops this module, ending any call in flight, before it starts it with another section.
    const taken = acquireLease(join(files(), 'leases'), tronbyt === undefined ? this.#config.cloudDeviceId : `tronbyt/${tronbyt.deviceId}`);
    if (taken.status === 'held') this.#lease = taken.lease;
    else recordLog(log, 'operation.failed', {...this.#deviceField(), 'bunny.operation': 'startup', 'bunny.reason': LEASE_REASONS[taken.reason]});
    const store = new ControlStore(db);
    if (this.#lease !== undefined) await this.#selectConnection(db, store, outbox);
    if (tronbyt !== undefined) {
      this.#art = new TidbytArt({db, now: () => clock.now(), available: () => this.#lease !== undefined && !this.#closing && !signal.aborted,
        prepare: stage => this.#context.workers.call<TileReply>(this.#options.renderWorker ?? RENDER_WORKER, {tile: 'art', stage}, {
          timeoutMs: this.#options.renderTimeoutMs ?? RENDER_TIMEOUT_MS, signal,
        }),
        commit: (command, extra) => this.#commitWanted(command, extra),
        changed: command => {
          if (this.#queue === undefined) return;
          let tile = this.#tiles.find(entry => entry.name === 'art');
          if (tile === undefined) {tile = this.#tile('art', ART_INSTALLATION, ART_INSTALLATION, this.#timing.nowPlayingPollMs, undefined); this.#tiles.push(tile);}
          this.#update(tile, command);
        },
      });
      this.#control = new DisplayControl({
        context: this.#context, device: id, store, nowPlaying: this.#config.nowPlaying !== undefined,
        installationOf: tile => tile === 'status' ? undefined : this.#config.nowPlaying?.installation,
        presence: tile => this.#tiles.find(entry => entry.name === tile)?.writer.presence ?? 'absent',
        commit: (parent, extra) => this.#commitWanted(parent, extra),
        reached: (result, operationId, parent, requestId) => { this.#reached(result, operationId, parent, requestId); },
        changed: parent => { for (const tile of this.#tiles) this.#update(tile, parent); },
        stopping: () => this.#closing || signal.aborted,
        track: work => { this.#track(work); },
        storageFailed: error => { this.#storageFailed(storageCode(error)); },
        presentation: () => this.#presentation(),
        picture: this.#options.momentPicture ?? ((moment, signal) => this.#momentCard(moment, signal)),
        noticePicture: (art, notice, signal) => this.#noticeCard(art, notice, signal),
        art: compositionId => this.#art?.reference(compositionId) ?? errorBody('unavailable'),
      });
    }
    // The API key is read once, at start; a key replaced on disk takes effect at the next start.
    const key = await secrets.read(API_KEY_SECRET);
    this.#nextRevision = (stored?.revision ?? 0) + 1;
    await this.#change(this.#lease === undefined ? 'unavailable' : 'unknown', UNKNOWN, undefined);

    // A reader can join after the outbox published a revision but before
    // its commit finished updating the in-memory snapshot. Wait for writes
    // already in flight. A refused write leaves the previous snapshot intact.
    await sdk.serveSync(['device'], async () => {
      await this.#committing;
      if (this.#closing) return errorBody('unavailable', {detail: 'the Tidbyt module is stopping'});
      const committed = this.#committed;
      if (committed === undefined) return errorBody('unavailable', {detail: 'the Tidbyt module has not stored its device record yet'});
      return {revision: committed.revision, states: [deviceState(committed)]};
    });
    for (const family of COMMAND_FAMILIES) {
      await sdk.respond(`bunny.cmd.${family}.${id}`, command => {
        if (command.subject !== id) return errorBody('invalid-request', {detail: 'the command\'s subject is not the Tidbyt its key names'});
        if (family === 'moment-play' && command.data.art !== undefined) {const refused = artCommandRefusal(command.source); if (refused !== undefined) return refused;}
        if (this.#control !== undefined && isControlFamily(family)) return this.#control.handle(family, command, this.#epoch);
        return errorBody('unsupported-capability', {detail: this.#control === undefined ? 'the Tidbyt offers no controls: it shows agent status and what plays' : 'the Tidbyt does not offer this operation'});
      });
    }
    for (const family of ['art-stage', 'art-ambient-set'] as const) {
      await sdk.respond(`bunny.cmd.${family}.${id}`, command => {
        const refused = artCommandRefusal(command.source);
        if (refused !== undefined) return refused;
        if (command.subject !== id) return errorBody('invalid-request', {detail: 'the command names another device'});
        return this.#art?.handle(family, command) ?? errorBody('unsupported-capability', {detail: 'this backend does not offer exact art'});
      });
    }
    // Without the lease another writer may hold the cloud device, so the module writes nothing (one writer per device).
    if (this.#lease === undefined) return;

    const {cloudDeviceId, statusInstallation, nowPlaying} = this.#config;
    const installations = {
      apiKey: key, installationId: statusInstallation, additionalInstallationIds: [...(nowPlaying === undefined ? [] : [nowPlaying.installation]), ...(tronbyt === undefined ? [] : [ART_INSTALLATION])], fetch: this.#options.transport,
    };
    const server = tronbyt === undefined ? undefined : new TronbytConnection({url: tronbyt.url, deviceId: tronbyt.deviceId, ...installations, now: () => clock.now()});
    this.#server = server;
    // Exactly one connection exists in a run. Nothing here can reach the other backend.
    const connection: TidbytConnection = server ?? new TidbytCloudConnection({deviceId: cloudDeviceId ?? '', ...installations});
    this.#queue = new CloudQueue({connection, scheduler: this.#context.scheduler, now: () => clock.now(), timeoutMs: this.#options.callTimeoutMs ?? CALL_TIMEOUT_MS});
    if (server !== undefined) this.#control?.attach(server, this.#queue);
    const remembered = new Map((db.prepare('SELECT installation, frame_key, sent_at_ms, last_write_at_ms, presence FROM tidbyt_tiles').all() as {
      installation: string; frame_key: string | null; sent_at_ms: number | null; last_write_at_ms: number | null; presence: string;
    }[]).map(row => [row.installation, {
      ...(row.frame_key === null ? {} : {key: row.frame_key}), ...(row.sent_at_ms === null ? {} : {sentAtMs: row.sent_at_ms}),
      ...(row.last_write_at_ms === null ? {} : {lastWriteAtMs: row.last_write_at_ms}),
      presence: row.presence === 'present' || row.presence === Outcome.absent ? row.presence : 'unknown',
    } satisfies TileMemory]));
    this.#tiles.push(this.#tile('status', statusInstallation, undefined, this.#timing.statusPollMs, remembered.get(statusInstallation)));
    if (nowPlaying !== undefined) {
      this.#tiles.push(this.#tile('now-playing', nowPlaying.installation, nowPlaying.installation, this.#timing.nowPlayingPollMs, remembered.get(nowPlaying.installation)));
    }
    if (server !== undefined && (this.#art?.selected() !== null || remembered.has(ART_INSTALLATION))) this.#tiles.push(this.#tile('art', ART_INSTALLATION, ART_INSTALLATION, this.#timing.nowPlayingPollMs, remembered.get(ART_INSTALLATION)));
    // Both copies sync at once; each tile writes nothing until its copy first syncs, for at most the start window.
    await Promise.all([this.#follow('session'), ...(nowPlaying === undefined ? [] : [this.#follow('playback')])]);
    for (const tile of this.#tiles) this.#update(tile, undefined);
  }

  async stop(): Promise<void> {
    this.#close();
    while (this.#work.size > 0) await Promise.allSettled([...this.#work]);
    this.#lease?.release();
    this.#lease = undefined;
  }

  content(ref: string): ModuleContent | ErrorBody | undefined {
    if (this.#closing) return errorBody('unavailable');
    try {
      if (ref === 'art-status' && this.#art !== undefined) {
        const tile = this.#tiles.find(entry => entry.name === 'art');
        const sent = tile?.writer.transmitted;
        return {type: 'application/json', bytes: Buffer.from(JSON.stringify({selected: this.#art.selected(), presence: tile?.writer.presence ?? 'unknown',
          transmitted: sent === undefined ? null : {compositionId: sent.key.split(':')[0], sha256: sent.key.split(':')[1], atMs: sent.atMs},
          suppressed: this.#presentation() === 'attention' || this.#presentation() === 'unknown', held: !this.#ambientUnpinned || this.#control?.holdsAmbient() === true, visible: 'unverified'}))};
      }
      return this.#art?.content(ref);
    } catch {
      return errorBody('unavailable', {detail: 'the private art state could not be read'});
    }
  }

  /** Stops writing: the queue ends the call in flight and sends nothing more, and no tile evaluates again. */
  #close(): void {
    if (this.#closing) return;
    this.#closing = true;
    this.#queue?.close();
    this.#control?.close();
    for (const copy of [this.#sessions, this.#playback]) this.#cancel(copy.resync);
    for (const tile of this.#tiles) this.#cancel(tile.timer);
  }

  #cancel(cancel: Cancel | undefined): void {
    try {
      cancel?.();
    } catch {
      // A timer the runtime already cancelled.
    }
  }

  /**
   * Records which backend the stored tiles belong to, and hands off when the section selected another (Hub #23). What a
   * tile sent says nothing about the new backend, so its memory is dropped and every tile starts from `unknown`, which
   * reads the installation before trusting it. No frame is stored, so none can be replayed; a write the old writer left
   * uncertain is reported once and never sent again. Commands left without an outcome are settled first, on the backend
   * they went to. A database from before this record held only the cloud's tiles.
   */
  async #selectConnection(db: DatabaseSync, store: ControlStore, outbox: Outbox): Promise<void> {
    const {id, tronbyt, cloudDeviceId} = this.#config;
    const {log} = this.#context;
    db.exec('CREATE TABLE IF NOT EXISTS tidbyt_connection (id TEXT PRIMARY KEY, identity TEXT NOT NULL) STRICT');
    const identity = createHash('sha256').update(JSON.stringify(tronbyt === undefined ? ['cloud', cloudDeviceId] : ['tronbyt', tronbyt.url, tronbyt.deviceId])).digest('hex');
    // One row, whatever the device's routing ID: renaming the device changes no backend.
    const stored = db.prepare('SELECT identity FROM tidbyt_connection WHERE id = \'selected\'').get() as {identity: string} | undefined;
    const changing = stored === undefined ? tronbyt !== undefined : stored.identity !== identity;
    try {
      if (store.unfinished().length > 0) await outbox.transaction(add => { settleRequests(store, id, add); });
      if (stored?.identity === identity) return;
      if (changing) {
        const uncertain = db.prepare('SELECT COUNT(*) AS count FROM tidbyt_tiles WHERE presence = \'unknown\' AND last_write_at_ms IS NOT NULL').get() as {count: number};
        if (uncertain.count > 0) recordLog(log, 'operation.failed', {...this.#deviceField(), 'bunny.operation': 'setup', 'bunny.code': 'uncertain-result'});
        db.exec('DELETE FROM tidbyt_tiles');
        store.clearDisplay();
        // The module owns the pin, and the server may already hold one: the same server under a new address, or one left
        // from an earlier run on it. The next evaluation writes the pin for the default mode.
        if (tronbyt !== undefined) store.setDisplay({mode: DEFAULT_MODE, brightness: undefined, pin: 'dirty', configurationRevision: 0});
        recordLog(log, 'operation.completed', {...this.#deviceField(), 'bunny.operation': 'setup', 'bunny.outcome': Outcome.succeeded});
      }
      db.prepare('INSERT INTO tidbyt_connection (id, identity) VALUES (\'selected\', ?) ON CONFLICT (id) DO UPDATE SET identity = excluded.identity').run(identity);
    } catch (error) {
      const code = storageCode(error);
      this.#storageFailed(code);
      if (!changing) return;
      // The tiles' memory may still be the old backend's, so this run writes nothing: a later start hands off again.
      recordLog(log, 'operation.failed', {...this.#deviceField(), 'bunny.operation': 'setup', 'bunny.code': code});
      this.#lease?.release();
      this.#lease = undefined;
    }
  }

  // The device record

  #deviceField(): LogFields {
    return {'bunny.device.id': this.#config.id};
  }

  #deviceRecord(revision: number, availability: DeviceRecord['availability'], lastTransmission: DeviceRecord['lastTransmission']): DeviceRecord {
    return {
      id: this.#config.id, revision, kind: 'tidbyt', availability, configurationRevision: 0, generation: {epoch: this.#epoch, sequence: 0},
      capabilities: NO_CONTROLS, desired: {power: UNKNOWN, brightness: UNKNOWN, mode: UNKNOWN}, observed: UNKNOWN, pending: 0, pendingKinds: [],
      lastOutcome: UNKNOWN, lastTransmission, externalControl: UNKNOWN, ...this.#control?.snapshot(),
    };
  }

  #publishRecord: (record: DeviceRecord, parent: TraceContext | undefined, extra?: (add: AddMessage) => void) => Promise<boolean> = () => Promise.resolve(false);

  /**
   * Sets what the record should say, and commits and publishes a new revision when that differs from the record last
   * committed. A refusal never escapes: the record stays as committed, and the next evaluation tries again.
   */
  #change(availability: DeviceRecord['availability'], lastTransmission: DeviceRecord['lastTransmission'], parent: TraceContext | undefined): Promise<void> {
    this.#wanted = {availability, lastTransmission};
    return this.#commitWanted(parent).then(() => undefined);
  }

  /** Commits the wanted record when it changed, or always with `extra`, which runs in the same transaction. Answers whether it stored. */
  #commitWanted(parent: TraceContext | undefined, extra?: (add: AddMessage) => void): Promise<boolean> {
    const next = this.#committing.then(async () => {
      if (this.#context.signal.aborted) return false;
      const {availability, lastTransmission} = this.#wanted;
      const committed = this.#committed;
      const record = this.#deviceRecord(this.#nextRevision, availability, lastTransmission);
      if (extra === undefined && committed !== undefined && JSON.stringify({...record, revision: 0}) === JSON.stringify({...committed, revision: 0})) {
        this.#dirty = false;
        return true;
      }
      try {
        await this.#publishRecord(record, parent, extra);
      } catch (error) {
        if (this.#context.signal.aborted) return false;
        this.#dirty = true;
        this.#storageFailed(storageCode(error));
        return false;
      }
      this.#committed = record;
      this.#nextRevision = record.revision + 1;
      this.#dirty = false;
      this.#storageWorked();
      return true;
    });
    this.#committing = next.catch(() => false);
    return next;
  }

  /** One record per run of database refusals, not one per attempt. */
  #storageFailed(code: ErrorCode): void {
    if (this.#storageDown !== undefined) return;
    this.#storageDown = code;
    recordLog(this.#context.log, 'operation.failed', {'bunny.operation': 'storage', 'bunny.outcome': Outcome.failed, 'bunny.code': code});
  }

  #storageWorked(): void {
    if (this.#storageDown === undefined) return;
    this.#storageDown = undefined;
    recordLog(this.#context.log, 'operation.completed', {'bunny.operation': 'storage', 'bunny.outcome': Outcome.succeeded});
  }

  #remember(installation: string, memory: TileMemory): void {
    if (this.#context.signal.aborted) return;
    try {
      this.#saveTile?.(installation, memory);
      this.#storageWorked();
    } catch (error) {
      // What the tile sent stays in memory; a restart without it writes the current frame once more.
      this.#storageFailed(storageCode(error));
    }
  }

  // Copies of the sessions and the playback record

  async #follow(family: 'session' | 'playback'): Promise<void> {
    if (this.#closing) return;
    const copy = family === 'session' ? this.#sessions : this.#playback;
    copy.resync = undefined;
    // The first synced notification precedes the new handle. Never mark a retained, failed handle current.
    let installed = false;
    let fresh = false;
    const onRestarted = (): void => {
      fresh = false;
      if (this.#closing || !copy.following) return;
      copy.lostSinceMs = this.#context.clock.now();
      copy.following = false;
      this.#updateFor(family, undefined);
    };
    let result;
    try {
      result = await this.#context.sdk.sync<object>([family], change => {
        if (change.type === 'synced') fresh = true;
        if (installed) this.#changed(family, change);
      }, {timeoutMs: SYNC_TIMEOUT_MS, onRestarted});
    } catch {
      // The module is stopping, and its participant refuses use.
      return;
    }
    if (this.#closing) return;
    if (result.status === Outcome.rejected) {
      this.#lost(family, result.error.error.code);
      this.#updateFor(family, undefined);
      return;
    }
    const previous = copy.copy;
    copy.copy = result.copy;
    if (previous !== undefined && previous !== copy.copy) this.#track(previous.close());
    installed = true;
    copy.following = fresh;
    copy.everSynced = true;
    copy.resyncDelayMs = RESYNC_FIRST_MS;
    if (copy.down) {
      copy.down = false;
      recordLog(this.#context.log, 'operation.completed', {'bunny.operation': 'feed', 'bunny.participant': family === 'session' ? CORE : PLAYBACK, 'bunny.outcome': Outcome.succeeded});
    }
    this.#updateFor(family, result.message);
  }

  #changed(family: 'session' | 'playback', change: SyncChange<object>): void {
    const copy = family === 'session' ? this.#sessions : this.#playback;
    switch (change.type) {
      case 'synced':
        copy.following = true;
        this.#updateFor(family, change.message);
        return;
      case 'updated':
      case 'removed':
        if (copy.following) this.#updateFor(family, change.message);
        return;
      case Outcome.failed:
        // The copy stopped following its owner and keeps its last records: the tile shows them as uncertain.
        this.#lost(family, change.error.error.code);
        this.#updateFor(family, undefined);
        return;
    }
  }

  #lost(family: 'session' | 'playback', code: ErrorCode): void {
    const copy = family === 'session' ? this.#sessions : this.#playback;
    if (copy.following) copy.lostSinceMs = this.#context.clock.now();
    copy.following = false;
    if (!copy.down) {
      copy.down = true;
      recordLog(this.#context.log, 'operation.failed', {'bunny.operation': 'feed', 'bunny.participant': family === 'session' ? CORE : PLAYBACK, 'bunny.code': code});
    }
    if (this.#closing || copy.resync !== undefined) return;
    const delayMs = copy.resyncDelayMs;
    copy.resyncDelayMs = Math.min(RESYNC_MAX_MS, delayMs * 2);
    try {
      copy.resync = this.#context.scheduler.after(delayMs, () => { this.#track(this.#follow(family)); });
    } catch {
      // The module is stopping.
    }
  }

  #updateFor(family: 'session' | 'playback', parent: TraceContext | undefined): void {
    this.#control?.checkMoment();
    const name: TileName = family === 'session' ? 'status' : 'now-playing';
    const tile = this.#tiles.find(entry => entry.name === name);
    if (tile !== undefined) this.#update(tile, parent);
    if (family === 'session') {const art = this.#tiles.find(entry => entry.name === 'art'); if (art !== undefined) this.#update(art, parent);}
  }

  // Tiles

  #tile(name: Tile['name'], installation: string, target: string | undefined, poll: number, restored: TileMemory | undefined): Tile {
    const queue = this.#queue;
    if (queue === undefined) throw new Error('the Tidbyt queue is not open');
    const {clock, signal} = this.#context;
    const tile: Tile = {
      name, operation: name === 'status' ? 'status' : name === 'art' ? 'media' : 'playback', installation, poll, trigger: undefined, requested: false, running: undefined, timer: undefined,
      failing: undefined, faulting: false, targetIdentity: '', association: randomUUID(), artworkFailing: undefined,
      writer: new TileWriter({
        queue, installation: target, minIntervalMs: this.#timing.minIntervalMs, refreshMs: this.#timing.refreshMs, pollMs: poll, now: () => clock.now(),
        stopped: () => this.#closing || signal.aborted, current: target => !this.#closing && !signal.aborted && target.association === tile.association && target.association === this.#captureTarget(tile).association,
        immediate: () => name !== 'art' && (this.#control?.immediate() ?? false),
        render: request => this.#render(request, tile), report: call => { this.#report(tile, call); },
        begin: call => this.#begin(tile, call),
        remember: memory => { this.#remember(installation, memory); }, ...(restored === undefined ? {} : {restored}),
      }),
    };
    return tile;
  }

  /** What the tile should show now, from its copy. */
  #target(tile: Tile): TileTarget {
    if (tile.name === 'art') {
      if (!this.#ambientUnpinned || this.#control?.holdsAmbient() === true) return {kind: 'hold'};
      const selected = this.#art?.selected();
      if (selected === undefined || selected === null || this.#presentation() === 'attention' || this.#presentation() === 'unknown') return {kind: 'remove'};
      const held = this.#art?.reference(selected.compositionId);
      if (held === undefined || 'error' in held || held.sha256 !== selected.sha256) return {kind: 'remove'};
      return {kind: 'show', key: `${held.compositionId}:${held.sha256}`, request: {tile: 'art-copy', compositionId: held.compositionId, sha256: held.sha256}};
    }
    if (this.#control?.hides(tile.name) === true) return {kind: 'remove'};
    const now = this.#context.clock.now();
    // Times in the future, after the wall clock was set back, count as now.
    if (this.#startedAtMs > now) this.#startedAtMs = now;
    for (const copy of [this.#sessions, this.#playback]) if (copy.lostSinceMs > now) copy.lostSinceMs = now;
    // A start or a restart writes nothing before what the tile shows is known: until its copy first syncs, for at most
    // `START_WINDOW_MS`, so an owner that serves a moment after this module starts never makes it replace or remove a tile.
    const starting = now - this.#startedAtMs < START_WINDOW_MS;
    if (tile.name === 'status') {
      const copy = this.#sessions;
      if (!copy.everSynced && starting) return {kind: 'hold'};
      const view = statusView({synced: copy.following, sessions: this.#sessionViews()});
      return view.idle ? {kind: 'remove'} : {kind: 'show', key: JSON.stringify(view), request: {tile: 'status', view}};
    }
    const copy = this.#playback;
    const lostForMs = copy.following ? 0 : Math.max(0, now - copy.lostSinceMs);
    if (!copy.everSynced && starting) return {kind: 'hold'};
    const wanted = this.#config.nowPlaying?.playback;
    const record = (copy.copy?.states() ?? []).map(message => message.data as PlaybackState).find(entry => entry.id === wanted);
    // The playback module publishes `unavailable`, with unknown playback, from each start until every speaker's first read
    // settles: the card waits for those reads, for at most the start window, and is never removed for want of them. Any
    // other record is followed, inside the window too.
    if (starting && (record === undefined || record.availability === 'unavailable')) return {kind: 'hold'};
    const view = nowPlayingView({record, following: copy.following, lostForMs});
    if (!view.card) return {kind: 'remove'};
    const artwork = record?.artwork;
    const imageKey = artwork?.status === 'ready' ? ':' + createHash('sha256').update(JSON.stringify([artwork.mediaType, artwork.width, artwork.height, artwork.base64])).digest('hex') : '';
    const observation = JSON.stringify([PLAYBACK, record?.id, artwork?.generation ?? record?.revision]);
    return {kind: 'show', key: JSON.stringify(view) + imageKey, observation, request: {tile: 'now-playing', view, ...(artwork === undefined ? {} : {artwork})}};
  }

  /** Capture a private association at every input, including changes that arrive while a write waits. */
  #captureTarget(tile: Tile): TileTarget {
    const target = this.#target(tile);
    const identity = JSON.stringify([target.kind, target.kind === 'show' ? target.key : null, target.observation ?? null]);
    if (identity !== tile.targetIdentity) {tile.targetIdentity = identity; tile.association = randomUUID();}
    return {...target, association: tile.association};
  }

  /** Asks for an evaluation of the tile. Requests made while one runs coalesce into one more. */
  #update(tile: Tile, parent: TraceContext | undefined): void {
    if (this.#closing) return;
    // A state message is structurally a TraceContext; retain only its declared tracing field.
    if (parent !== undefined) tile.trigger = {traceparent: parent.traceparent};
    // Invalidate waiting work even when evaluating this input fails. The loop owns fault reporting and retry.
    try {this.#captureTarget(tile);} catch {tile.targetIdentity = 'fault'; tile.association = randomUUID();}
    tile.requested = true;
    if (tile.running !== undefined) return;
    const running = this.#loop(tile).finally(() => {
      tile.running = undefined;
      // A request can arrive after the loop's last check but before this cleanup runs.
      if (tile.requested && !this.#closing) this.#update(tile, undefined);
    });
    tile.running = running;
    this.#track(running);
  }

  async #loop(tile: Tile): Promise<void> {
    while (tile.requested && !this.#closing) {
      tile.requested = false;
      let wakeMs = tile.poll;
      try {
        if (this.#dirty) await this.#commitWanted(undefined);
        if (tile.name === 'art') {
          // The pin read shares the writer's holds and serialization. Unknown pin state holds every ambient mutation.
          this.#ambientUnpinned = false;
          const server = this.#server;
          if (server !== undefined && this.#control?.holdsAmbient() !== true) {
            await this.#queue?.control(async signal => {
              const pin = await server.serverPin(signal);
              if ('outcome' in pin) return pin;
              this.#ambientUnpinned = !pin.pinned;
              return {outcome: 'sent'};
            });
          }
        }
        wakeMs = await tile.writer.write(this.#captureTarget(tile));
        await this.#control?.reconcile();
        this.#healthy(tile);
      } catch (error) {
        // A fault of the module's own, never the cloud's: logged once per run, by type, and the tile tries again at its
        // next poll (ADR 0012, "Repetition").
        if (!tile.faulting) {
          tile.faulting = true;
          recordLog(this.#context.log, 'operation.failed', {...this.#deviceField(), 'bunny.operation': tile.operation, 'bunny.code': 'internal', 'error.type': errorType(error)});
        }
      }
      if (this.#closing) return;
      this.#cancel(tile.timer);
      try {
        tile.timer = this.#context.scheduler.after(Math.max(1, Math.ceil(wakeMs)), () => {
          tile.timer = undefined;
          this.#update(tile, undefined);
        });
      } catch {
        // The module is stopping, and its timers refuse use.
        return;
      }
    }
  }

  /** Draws and encodes a frame in a worker thread, which the module's stop ends. */
  async #render(request: TileRequest, tile: Tile): Promise<Uint8Array> {
    if (request.tile === 'art-copy') {
      const held = this.#art?.reference(request.compositionId);
      if (held === undefined || 'error' in held || held.sha256 !== request.sha256) throw new SdkError(errorBody('not-found', {detail: 'the ambient art copy is no longer current'}));
      return held.webp;
    }
    const association = this.#captureTarget(tile).association;
    const parent = tile.trigger;
    const reply = await this.#context.workers.call<TileReply>(this.#options.renderWorker ?? RENDER_WORKER, request, {
      timeoutMs: this.#options.renderTimeoutMs ?? RENDER_TIMEOUT_MS, signal: this.#context.signal,
    });
    if (typeof reply !== 'object' || reply === null || !reply.ok || !(reply.webp instanceof Uint8Array)) {
      throw new SdkError(errorBody('internal', {detail: 'the render worker answered without a frame'}));
    }
    if (request.tile === 'now-playing' && association === tile.association && association === this.#captureTarget(tile).association) {
      const fields = {...this.#deviceField(), 'bunny.operation': 'playback'};
      if (reply.artworkCode !== undefined && reply.artworkCode !== tile.artworkFailing) {
        tile.artworkFailing = reply.artworkCode;
        recordLog(this.#context.log, 'operation.failed', {...fields, 'bunny.code': reply.artworkCode}, parent);
      } else if (reply.artworkCode === undefined && request.artwork?.status === 'ready' && tile.artworkFailing !== undefined) {
        tile.artworkFailing = undefined;
        recordLog(this.#context.log, 'operation.completed', {...fields, 'bunny.outcome': Outcome.succeeded}, parent);
      }
    }
    return reply.webp;
  }

  /** What a moment must yield to, from the sessions' copy. Missing evidence is never read as nothing needing attention. */
  #presentation(): 'attention' | 'status' | 'idle' | 'unknown' {
    const copy = this.#sessions;
    if (!copy.following) return 'unknown';
    const sessions = this.#sessionViews();
    if (sessions.some(session => session.attention.items.length > 0)) return 'attention';
    return statusView({synced: true, sessions}).idle ? 'idle' : 'status';
  }

  /**
   * The views of the sessions' copy, each message read once through the shared session read function; a message it does
   * not accept is not a session the tile shows.
   */
  #sessionViews(): SessionView[] {
    const views: SessionView[] = [];
    for (const message of this.#sessions.copy?.states() ?? []) {
      let view = this.#views.get(message);
      if (view === undefined) {
        view = readSession(message) ?? null;
        this.#views.set(message, view);
      }
      if (view !== null) views.push(view);
    }
    return views;
  }

  /** Draws and encodes a moment's mood card in a worker thread, which the module's stop ends. */
  async #momentCard(moment: MomentPlayRequest, signal: AbortSignal): Promise<Uint8Array> {
    const request: TileRequest = {tile: 'moment', view: momentView(moment)};
    const reply = await this.#context.workers.call<TileReply>(this.#options.renderWorker ?? RENDER_WORKER, request, {
      timeoutMs: this.#options.renderTimeoutMs ?? RENDER_TIMEOUT_MS, signal: AbortSignal.any([this.#context.signal, signal]),
    });
    if (typeof reply !== 'object' || reply === null || !reply.ok || !(reply.webp instanceof Uint8Array)) {
      throw new SdkError(errorBody('internal', {detail: 'the render worker answered without a frame'}));
    }
    return reply.webp;
  }

  async #noticeCard(art: HeldArt, notice: RainNotice, signal: AbortSignal): Promise<Uint8Array> {
    const reply = await this.#context.workers.call<TileReply>(this.#options.renderWorker ?? RENDER_WORKER,
      {tile: 'art-notice', webp: art.webp, delays: art.delays, notice} satisfies TileRequest,
      {timeoutMs: this.#options.renderTimeoutMs ?? RENDER_TIMEOUT_MS, signal: AbortSignal.any([this.#context.signal, signal])});
    if (!reply.ok || !(reply.webp instanceof Uint8Array)) throw new SdkError(errorBody(reply.ok ? 'internal' : reply.code ?? 'internal'));
    return reply.webp;
  }

  /** Starts a cloud call's span, the trigger's child, and answers its end. The cloud never gets the trace context. */
  #begin(tile: Tile, call: 'push' | 'remove' | 'list'): (succeeded: boolean) => void {
    const span = this.#context.trace.start('bunny.device.call', {
      parent: tile.trigger, kind: 'client', attributes: {...this.#deviceField(), 'bunny.operation': tile.operation, 'bunny.operation.id': call},
    });
    return succeeded => { span.end(succeeded ? 'unset' : 'error'); };
  }

  /**
   * Turns one call's result into the device's availability, its last transmission, and the tile's records. An answer
   * from the cloud, a refusal included, means it was reached; no answer means it was not, and makes the Tidbyt
   * `unavailable`, logged once per outage (ADR 0012, "Repetition").
   */
  #report(tile: Tile, call: TileCall): void {
    if (this.#context.signal.aborted) return;
    const {log, clock} = this.#context;
    const parent = tile.trigger;
    const fields: LogFields = {...this.#deviceField(), 'bunny.operation': tile.operation, 'bunny.operation.id': call.call};
    if (call.call === 'render') {
      this.#failed(tile, fields, call.code, parent);
      return;
    }
    const {result} = call;
    // A hold refused it without a request, and the hold's start was logged; or the module stopped.
    if (isNotSent(result)) return;
    const answered = answeredOf(result);
    const device = this.#config.id;
    if (answered) this.#availability.reached(device, parent);
    else this.#availability.unreachable(device, 'outcome' in result && result.outcome === Outcome.uncertain ? 'uncertain-result' : 'unavailable', parent);
    let lastTransmission = this.#wanted.lastTransmission;
    if ('outcome' in result && result.outcome === 'sent') {
      lastTransmission = {status: 'known', transmittedAtMs: clock.now(), operationIds: [call.call]};
      tile.failing = undefined;
      recordLog(log, 'operation.completed', {...fields, 'bunny.outcome': Outcome.succeeded}, parent);
      tile.trigger = undefined;
    } else if (answered && !('ok' in result && result.ok)) {
      this.#failed(tile, fields, codeOfResult(result), parent);
    }
    this.#track(this.#change(availabilityAfter(result, answered), lastTransmission, parent));
  }

  /** One write of the display's controls: the device's availability and last transmission, as for a tile's call. */
  #reached(result: WriteResult | NotSent, operationId: string, parent: TraceContext | undefined, requestId?: string): void {
    if (this.#context.signal.aborted || isNotSent(result)) return;
    const answered = answeredOf(result);
    const device = this.#config.id;
    if (answered) this.#availability.reached(device, parent);
    else this.#availability.unreachable(device, result.outcome === Outcome.uncertain ? 'uncertain-result' : 'unavailable', parent);
    const lastTransmission: DeviceRecord['lastTransmission'] = result.outcome === 'sent' ?
      {status: 'known', ...(requestId === undefined ? {} : {requestId}), transmittedAtMs: this.#context.clock.now(), operationIds: [operationId]} : this.#wanted.lastTransmission;
    this.#track(this.#change(availabilityAfter(result, answered), lastTransmission, parent));
  }

  /**
   * A write the cloud refused, or a render that failed: logged once per run of failures of the tile, and again when the
   * cloud refuses the key or the device inside that run, which holds every later call.
   */
  #failed(tile: Tile, fields: LogFields, code: ErrorCode, parent: TraceContext | undefined): void {
    const holding = code === 'unauthenticated' || code === 'forbidden';
    if (tile.failing !== undefined && !(holding && tile.failing !== code)) return;
    tile.failing = code;
    recordLog(this.#context.log, 'operation.failed', {...fields, 'bunny.outcome': Outcome.failed, 'bunny.code': code}, parent);
  }

  /** An evaluation of the tile finished: a run of the module's own faults, if any, has ended. */
  #healthy(tile: Tile): void {
    if (!tile.faulting && !this.#escaped) return;
    tile.faulting = false;
    this.#escaped = false;
    recordLog(this.#context.log, 'operation.completed', {...this.#deviceField(), 'bunny.operation': tile.operation, 'bunny.outcome': Outcome.succeeded});
  }

  /** Work the module runs on its own. An error that escapes it is the module's fault: it is logged once per run, by type. */
  #track(work: Promise<void>): void {
    const tracked = work.catch((error: unknown) => {
      if (this.#escaped) return;
      this.#escaped = true;
      recordLog(this.#context.log, 'operation.failed', {'bunny.code': 'internal', 'error.type': errorType(error)});
    });
    this.#work.add(tracked);
    void tracked.finally(() => { this.#work.delete(tracked); });
  }
}

const isNotSent = (result: WriteResult | ListResult | NotSent): result is NotSent =>
  'outcome' in result && (result.outcome === 'held' || result.outcome === 'cancelled');

/** Whether the cloud answered: a success, a refusal, or a server error. A lost answer or a refused connection is none. */
function answeredOf(result: WriteResult | ListResult): boolean {
  if ('ok' in result) return result.ok || result.answered;
  switch (result.outcome) {
    case 'sent':
      return true;
    case Outcome.failed:
      return result.failure !== 'transport-failure';
    case Outcome.uncertain:
      return result.answered;
  }
}

/** The registry code of a call the cloud answered without success. */
function codeOfResult(result: WriteResult | ListResult): ErrorCode {
  const failure = 'ok' in result ? (result.ok ? undefined : result.failure) : result.outcome === Outcome.failed ? result.failure : Outcome.uncertain;
  switch (failure) {
    case 'unauthenticated':
    case 'forbidden':
    case 'invalid-request':
    case 'capacity':
      return failure;
    case 'unknown-device':
      return 'not-found';
    case 'transport-failure':
      return 'unavailable';
    case Outcome.uncertain:
      return 'uncertain-result';
    case undefined:
      return 'internal';
  }
}

/**
 * The Tidbyt's availability after one call, as the old controller's service health was: `available` once the cloud
 * accepted a write or listed the installations; `unavailable` when it cannot be reached or refuses the key or the
 * device; `degraded` when it is rate limited, refuses a request, or answers with a server error.
 */
function availabilityAfter(result: WriteResult | ListResult, answered: boolean): DeviceRecord['availability'] {
  if (!answered) return 'unavailable';
  if ('ok' in result) {
    if (result.ok) return 'available';
    return result.failure === 'capacity' || result.failure === 'transport-failure' || result.failure === 'invalid-request' ? 'degraded' : 'unavailable';
  }
  switch (result.outcome) {
    case 'sent':
      return 'available';
    case Outcome.uncertain:
      return 'degraded';
    case Outcome.failed:
      return result.failure === 'capacity' || result.failure === 'invalid-request' ? 'degraded' : 'unavailable';
  }
}

/** The state message that carries the Tidbyt's device record. */
export const deviceState = (record: DeviceRecord): StateDraft<DeviceRecord> =>
  ({type: 'org.bunny.device.updated', subject: record.id, dataschema: record.capabilities.moments.supported && record.capabilities.moments.art !== undefined ? `${SCHEMA_BASE}device/2.3` : DEVICE_SCHEMA, data: structuredClone(record)});

/** Whether a message is a Tidbyt device record that reports it unavailable, for the module test kit's policy A check. */
export const reportsUnavailable = (message: Message): boolean =>
  (message.dataschema === DEVICE_SCHEMA || message.dataschema === `${SCHEMA_BASE}device/2.2` || message.dataschema === `${SCHEMA_BASE}device/2.3`) && message.source === `bunny/modules/${TIDBYT_MODULE}` &&
  (message.data as Partial<DeviceRecord>).availability === 'unavailable';

/**
 * A section that configures the module for the simulated cloud: the device `tidbyt`, the simulated cloud device, both
 * installations, and the now-playing tile following the playback module's simulated record, `living-room`. Its secret
 * file holds the synthetic token, which the simulated cloud takes as its key. Tests, the scenario catalog and disposable
 * runs of the shipped list use it.
 */
export const SIMULATED_SECTION = Object.freeze({
  id: 'tidbyt', cloudDeviceId: SIMULATED_DEVICE, statusInstallation: 'agentdevicehub', nowPlaying: Object.freeze({playback: 'living-room', installation: 'nowplaying'}),
});

/**
 * The shipped list's factory: the real cloud over `fetch`, or the simulated one under `--simulate`, with the section that
 * configures the simulated build and the one secret it names. It has the shape of the runtime's `ModuleFactory` without
 * importing the runtime, which a module may not do.
 */
export const tidbytFactory: {
  readonly name: string; readonly create: () => BunnyModule; readonly simulate: () => BunnyModule;
  readonly simulatedSection: {readonly config: Readonly<Record<string, unknown>>; readonly secrets: readonly string[]};
} = {
  name: TIDBYT_MODULE,
  create: () => createTidbytModule({transport: (url, init) => fetch(url, init)}),
  simulate: () => createTidbytModule({transport: new SimulatedTidbyt().fetch}),
  simulatedSection: {config: SIMULATED_SECTION, secrets: [API_KEY_SECRET]},
};
