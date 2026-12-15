// The dashboard's link to the runtime (Hub #922, ADR 0012 "Consumers and recovery"): one remote participant, acting as
// the browser's session (`bunny/parts/dashboard`), that keeps a synced copy of the core's `session` family and follows
// its live changes. There is no polling and no replay: a lost stream reconnects, the copy syncs again and shows the
// core's current state, and nothing the page missed is played back. Any answer that says the runtime no longer takes
// this browser's session, `unauthenticated` or `forbidden`, ends the page's link, which then offers one sign-in.
import {errorBody, isErrorCode, type ErrorCode} from '@jimmie-potts/event-contracts/v2/errors';
import type {FrontendApi} from '@jimmie-potts/sdk/frontend';
import type {SessionView} from '@jimmie-potts/event-contracts/v2/session-view';
import type {SpeechOutput} from '@jimmie-potts/event-contracts/v2/companions';
import {
  SdkError, childOf, connectRemote, type Diagnostic, type RemoteEndpoint, type RemoteOptions, type RemoteParticipant, type Scheduler, type Subscription, type SyncChange,
  type SyncCompleted, type SyncedCopy, type SyncResult,
} from '@jimmie-potts/sdk/remote';
import type {Message} from '@jimmie-potts/event-contracts/v2';
import {RuntimeFeeds, type RuntimeData} from './runtime-feeds.ts';
import {moduleOwner} from './modules.ts';
import {sendAction, sendUpload} from './actions.ts';
import {MusicCaptureFeed} from './music-capture-feed.ts';
import {MusicLightingFeed, type PresetFollower, type ShowFollower} from './music-lighting-feed.ts';

/** The source every browser session acts as, which the runtime's gateway gives the dashboard (Hub #835). */
export const DASHBOARD_SOURCE = 'bunny/parts/dashboard';
const SYNC_TIMEOUT_MS = 5000;
/** A refused connect or sync is tried again after a second, doubling to half a minute: one retry loop, capped. */
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;

/**
 * The page's link: connecting, connected, reconnecting after a lost stream, or ended because the runtime no longer
 * takes this browser's session (signed out, evicted, expired, or the runtime restarted).
 */
export type Feed = 'connecting' | 'connected' | 'reconnecting' | 'ended';

/** The page's copy of the core's sessions. */
export type SessionsCopy = {
  /** true while the copy follows the core; false after a gap or failure until a replacement sync succeeds. */
  synced: boolean;
  /**
   * The core's current `session/3.0` records, in the copy's order, the last ones it had while it is not synced. Each is
   * its session's view (Hub #1865, design decision 10), which every dashboard reader reads: the core validated each
   * record when it published it.
   */
  views: readonly SessionView[];
  /** The core's revision at the copy's last sync, and the highest record revision since. */
  revision: number | undefined;
  /** How many times the copy has synced, the first sync included. */
  syncs: number;
  /** When the copy last changed, on the page's clock. */
  changedAtMs: number | undefined;
  /** The code of the last sync that was refused, until a sync succeeds. */
  refused: ErrorCode | undefined;
};

export type DashboardState = {feed: Feed; sessions: SessionsCopy; runtime: RuntimeData};
export type ModuleScope = {readonly api: FrontendApi; close(): Promise<void>};

export type ConnectionOptions = {
  /** The page's own origin. */
  url: string;
  now?: () => number;
  /** Runs the retry delays. Defaults to the browser's `setTimeout`. */
  scheduler?: Scheduler;
  /** Connects the participant; the SDK's `connectRemote` by default. */
  connect?: (options: RemoteOptions) => Promise<RemoteParticipant>;
};

const timers: Scheduler = {after: (delayMs, callback) => {
  const timer = setTimeout(callback, delayMs);
  return () => { clearTimeout(timer); };
}};

const codeOf = (error: unknown): ErrorCode | undefined => error instanceof SdkError ? error.body.error.code : undefined;
const ended = (code: ErrorCode | undefined): boolean => code === 'unauthenticated' || code === 'forbidden';

export class DashboardConnection {
  readonly #options: ConnectionOptions;
  readonly #now: () => number;
  readonly #scheduler: Scheduler;
  readonly #listeners = new Set<() => void>();
  #state: DashboardState = {runtime: {modules: undefined, control: false, copies: [], catalogFailed: false}, feed: 'connecting', sessions: {synced: false, views: [], revision: undefined, syncs: 0, changedAtMs: undefined, refused: undefined}};
  #participant: RemoteParticipant | undefined;
  readonly #runtime: RuntimeFeeds;
  readonly #moduleScopes = new Set<ModuleScope>();
  readonly #musicScopes = new Set<MusicCaptureFeed | MusicLightingFeed>();
  readonly #speechChecks = new Set<() => void>();
  #copy: SyncedCopy<SessionView> | undefined;
  #closed = false;
  /** The `sync.completed` last counted. */
  #lastSync: string | undefined;
  #retryMs = FIRST_RETRY_MS;
  #cancelRetry: () => void = () => {};

  constructor(options: ConnectionOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => Date.now());
    this.#scheduler = options.scheduler ?? timers;
    this.#runtime = new RuntimeFeeds(this.#scheduler, runtime => { this.#update({runtime}); }, () => { this.#end(); });
  }

  /** For React's `useSyncExternalStore`: the listener hears every change of the state. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  };

  readonly getState = (): DashboardState => this.#state;

  /** Connects, then syncs the core's sessions. A connect the runtime refuses for this session ends the feed. */
  async start(): Promise<void> {
    if (this.#closed || this.#participant !== undefined) return;
    try {
      this.#participant = await (this.#options.connect ?? connectRemote)({
        url: this.#options.url, source: DASHBOARD_SOURCE, browser: true,
        onDiagnostic: diagnostic => { this.#heard(diagnostic); },
        // The page has no console to report to; a handler error stays in memory, and the copy stays as it was.
        onError: () => {},
      });
    } catch (error) {
      if (ended(codeOf(error))) {
        this.#update({feed: 'ended'});
        return;
      }
      this.#update({feed: 'reconnecting'});
      this.#later(() => this.start());
      return;
    }
    if (this.#closed) {
      await this.#participant.close();
      return;
    }
    this.#retryMs = FIRST_RETRY_MS;
    this.#update({feed: 'connected'});
    await this.#follow();
    if (!this.#closed && this.#participant !== undefined) void this.#runtime.start(this.#participant);
  }

  /** Stops following and ends the stream; a page that signs out or unmounts calls it. */
  async close(): Promise<void> {
    this.#closed = true;
    this.#cancelRetry();
    this.#runtime.close();
    const scopes = [...this.#moduleScopes, ...this.#musicScopes].map(scope => scope.close());
    const participant = this.#participant;
    this.#participant = undefined;
    this.#copy = undefined;
    await Promise.all([...scopes, participant?.close()]);
  }

  readonly refreshDevices = async (): Promise<void> => { await this.#runtime.refresh(); };
  readonly refreshPowerLimits = async (): Promise<boolean> => this.#runtime.refresh([{owner: 'bunny/core', family: 'power-limit'}]);
  readonly refreshArtSchedule = async (): Promise<boolean> => this.#runtime.refresh([{owner: 'bunny/core', family: 'art-schedule'}]);
  readonly refreshApartmentZones = async (): Promise<boolean> => this.#runtime.refresh([{owner: 'bunny/core', family: 'apartment-zones'}]);
  /** Placement recovery requires successful copies from this explicit attempt, not a later automatic retry. */
  readonly refreshPlaybackPlacement = async (): Promise<boolean> => this.#runtime.refresh([
    {owner: 'bunny/core', family: 'lighting-layout'}, {owner: 'bunny/core', family: 'playback-layout'},
  ]);

  /** Audio reads use the shell participant; creating this scope neither starts capture nor opens an endpoint. */
  openMusicCapture(): MusicCaptureFeed {
    const participant = this.#participant;
    if (participant === undefined || this.#closed || this.#state.feed !== 'connected' || this.#state.runtime.catalogFailed ||
      this.#state.runtime.modules?.some(module => module.name === 'core' && module.state === 'running' && module.serves.includes('music-capture-state')) !== true) {
      throw new SdkError(errorBody('unavailable', {detail: 'Music capture status is unavailable.'}));
    }
    const scope = new MusicCaptureFeed({participant, onClosed: () => {this.#musicScopes.delete(scope);}});
    this.#musicScopes.add(scope); return scope;
  }

  /** Audio's Music lighting reads (#722) use the shell participant; opening the scope sends no lighting command. */
  openMusicLighting(follow: PresetFollower, followShows: ShowFollower): MusicLightingFeed {
    const participant = this.#participant;
    if (participant === undefined || this.#closed || this.#state.feed !== 'connected' || this.#state.runtime.catalogFailed ||
      this.#state.runtime.modules?.some(module => module.name === 'core' && module.state === 'running' && module.serves.includes('music-lighting-state')) !== true) {
      throw new SdkError(errorBody('unavailable', {detail: 'Music lighting status is unavailable.'}));
    }
    const scope = new MusicLightingFeed({participant, follow, followShows, onClosed: () => {this.#musicScopes.delete(scope);}});
    this.#musicScopes.add(scope); return scope;
  }

  /** One mounted page owns its reads/copies; all pages use this connection's authenticated participant. */
  openModule(name: string): ModuleScope {
    let closed = false;
    const controller = new AbortController();
    const copies = new Set<Subscription>();
    const active = (): boolean => {
      if (closed || this.#closed || this.#state.feed !== 'connected'
        || this.#state.runtime.modules?.some(module => module.name === name && module.state === 'running') !== true) return false;
      // Creation is inert, so an abandoned React render owns no connection resource. Register on first use.
      this.#moduleScopes.add(scope);
      return true;
    };
    const unavailable = (): SdkError => new SdkError(errorBody('unavailable', {detail: 'the module page is not connected'}));
    const rejected = <T>(): SyncResult<T> => ({status: 'rejected', requestId: 'not-sent', error: unavailable().body});
    const readResponse = async (path: string, image = false): Promise<Response> => {
      if (!active()) throw unavailable();
      const origin = new URL(this.#options.url).origin;
      const url = new URL(path, origin);
      const contentRoute = url.pathname.startsWith(`/modules/${name}/content/`);
      const conversationArt = name === 'companions' && url.search === '' && (image
        ? /^\/modules\/art\/content\/rendition\.[a-f0-9]{64}$/.test(url.pathname)
        : /^\/modules\/art\/content\/conversation\.[A-Za-z0-9_.-]+$/.test(url.pathname));
      if (!path.startsWith('/') || path.startsWith('//') || url.origin !== origin || url.hash !== ''
        || !(contentRoute || conversationArt || (!image && url.pathname.startsWith('/api/v2/')))) {
        throw new SdkError(errorBody('invalid-request', {detail: 'a module read names a permitted runtime route'}));
      }
      let response: Response;
      try {
        response = await fetch(`${url.pathname}${url.search}`, {
          credentials: 'same-origin', redirect: 'error', cache: 'no-store', headers: childOf(undefined), signal: controller.signal,
        });
      } catch { throw unavailable(); }
      if (!active()) throw unavailable();
      if (!response.ok) {
        let body: unknown;
        try { body = await response.json(); } catch { throw unavailable(); }
        if (!active()) throw unavailable();
        const code = typeof body === 'object' && body !== null ? (body as {error?: {code?: unknown}}).error?.code : undefined;
        throw new SdkError(errorBody(isErrorCode(code) ? code : 'unavailable', {detail: 'the module read was refused'}));
      }
      return response;
    };
    const scope: ModuleScope = {
      close: async () => {
        if (closed) return;
        closed = true;
        controller.abort();
        this.#moduleScopes.delete(scope);
        await Promise.all([...copies].map(copy => copy.close()));
        copies.clear();
      },
      api: {
        ...(name === 'companions' ? {speech: {open: async options => {
          const participant = this.#participant;
          if (!active() || participant === undefined) throw unavailable();
          if (!this.#state.runtime.control) throw new SdkError(errorBody('forbidden', {detail: 'the page has read-only access'}));
          let endpoint: RemoteEndpoint | undefined, retired = false, closing: Promise<void> | undefined;
          const live = (): boolean => !retired && active() && this.#state.runtime.control && this.#participant === participant;
          const retire = (): void => {
            if (retired) return;
            retired = true; copies.delete(lease); this.#speechChecks.delete(check);
            try {options.onClosed?.();} catch { /* A page callback cannot preserve output authority. */ }
          };
          const lease: Subscription = {close: () => {
            if (closing !== undefined) return closing;
            retire(); closing = endpoint?.close() ?? Promise.resolve(); return closing;
          }};
          const check = (): void => {if (!live()) void lease.close();};
          copies.add(lease); this.#speechChecks.add(check);
          try {
            const opened = await participant.openEndpoint<SpeechOutput>({family: 'companion-speech-output', onClosed: retire, respond: command => {
              if (!live()) return errorBody('unavailable', {detail: 'the speech page is no longer available'});
              if (command.source !== 'bunny/modules/companions') return errorBody('forbidden', {detail: 'the command is not from the speech owner'});
              return options.respond(command);
            }});
            endpoint = opened;
            if (!live()) {await opened.close(); throw unavailable();}
            return {
              id: opened.id, close: () => lease.close(),
              control: (command, parent) => {
                if (!live()) return Promise.reject(unavailable());
                return opened.request('companion-speech-endpoint', {type: 'org.bunny.companion-speech.endpoint.requested',
                  dataschema: `https://bunny.invalid/events/companion-speech-endpoint/${command.action === 'recover' ? '2.1' : '2.0'}`, data: command},
                {timeoutMs: 5000, requestId: command.requestId, ...(parent === undefined ? {} : {parent})});
              },
              observe: async (playback, parent) => {
                if (!live()) throw unavailable();
                await opened.publish('companion-speech-playback', {kind: 'occurrence', type: 'org.bunny.companion-speech.playback.observed',
                  dataschema: 'https://bunny.invalid/events/companion-speech-playback/2.0', data: playback}, {parent});
              },
            };
          } catch (error) {retire(); throw error;}
        }}} : {}),
        read: async path => {
          const response = await readResponse(path);
          let body: unknown;
          try { body = await response.json(); } catch { throw unavailable(); }
          if (!active()) throw unavailable();
          return body;
        },
        image: async path => {
          const response = await readResponse(path, true);
          if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(response.headers.get('content-type') ?? '')) {
            throw new SdkError(errorBody('invalid-request', {detail: 'the module image has an unsupported media type'}));
          }
          let blob: Blob;
          try { blob = await response.blob(); } catch { throw unavailable(); }
          if (!active()) throw unavailable();
          if (blob.size > 16 * 1024 * 1024) throw new SdkError(errorBody('invalid-request', {detail: 'the module image exceeds the response limit'}));
          return blob;
        },
        command: async action => {
          if (!active()) return unavailable().body;
          if (!this.#state.runtime.control) return errorBody('forbidden', {detail: 'the page has read-only access'});
          return sendAction(action);
        },
        upload: async action => {
          if (!active()) return unavailable().body;
          if (!this.#state.runtime.control) return errorBody('forbidden', {detail: 'the page has read-only access'});
          const owner = name === 'companions' && action.family === 'art-attachment-edit' && action.target === 'art' ? 'art' : name;
          return sendUpload(owner, action);
        },
        sync: async <T extends object>(families: readonly string[], changed: (change: SyncChange<T>) => void | Promise<void>, options?: {onRestarted?: () => void}): Promise<SyncResult<T>> => {
          const participant = this.#participant;
          if (!active() || participant === undefined) return rejected<T>();
          const family = families.length === 1 ? families[0] : undefined;
          const owner = name === 'companions' && family === 'art' ? 'art'
            : name === 'companions' && family === 'art-show-effects' ? 'core' : name;
          const module = this.#state.runtime.modules?.find(candidate => candidate.name === owner);
          if (module === undefined || families.some(family => !module.serves.includes(family))) {
            return {status: 'rejected', requestId: 'not-sent', error: errorBody('invalid-request', {detail: 'the module does not serve these families'})};
          }
          const result = await participant.sync<T>(families, change => { if (!closed) return changed(change); }, {
            owner: moduleOwner(owner), timeoutMs: SYNC_TIMEOUT_MS,
            onRestarted: () => {if (!closed) options?.onRestarted?.();},
          });
          if (result.status === 'rejected') return result;
          if (!active()) { await result.copy.close(); return rejected<T>(); }
          const copy: SyncedCopy<T> = {
            states: () => result.copy.states(), get: entity => result.copy.get(entity),
            close: async () => { if (copies.delete(copy)) await result.copy.close(); },
          };
          copies.add(copy);
          return {...result, copy};
        },
      },
    };
    return scope;
  }

  /** Syncs the core's sessions, and syncs again with the capped backoff while the core refuses or a copy fails. */
  async #follow(): Promise<void> {
    const participant = this.#participant;
    if (participant === undefined || this.#closed) return;
    let synced: SyncResult<SessionView>;
    let replacing = false;
    try {
      synced = await participant.sync<SessionView>(['session'], change => {
        if (change.type === 'synced') replacing = false;
        this.#changed(change);
      }, {timeoutMs: SYNC_TIMEOUT_MS, onRestarted: () => {
        replacing = true;
        this.#update({sessions: {...this.#state.sessions, synced: false}});
      }});
    } catch (error) {
      synced = {status: 'rejected', requestId: 'not-sent', error: errorBody(codeOf(error) ?? 'unavailable', {detail: 'the sync could not be sent'})};
    }
    if (synced.status === 'rejected') {
      const {code} = synced.error.error;
      if (ended(code)) {
        this.#end();
        return;
      }
      this.#update({sessions: {...this.#state.sessions, synced: false, refused: code}});
      this.#later(() => this.#follow());
      return;
    }
    if (this.#closed || participant !== this.#participant) {
      await synced.copy.close();
      return;
    }
    this.#copy = synced.copy;
    this.#retryMs = FIRST_RETRY_MS;
    this.#show(replacing ? undefined : synced.message);
  }

  /** One change of the copy, in order: the copy itself holds the records, so the page shows its states. */
  #changed(change: SyncChange<SessionView>): void {
    switch (change.type) {
      case 'updated':
      case 'removed':
        this.#show(undefined);
        return;
      case 'synced':
        this.#show(change.message);
        return;
      case 'failed': {
        // The copy stopped following the core and keeps its last records; a new sync replaces it.
        const copy = this.#copy;
        this.#copy = undefined;
        void copy?.close();
        const {code} = change.error.error;
        if (ended(code)) {
          this.#end();
          return;
        }
        this.#update({sessions: {...this.#state.sessions, synced: false, refused: code}});
        this.#later(() => this.#follow());
        return;
      }
    }
  }

  /**
   * Shows the copy's current records. A `sync.completed` counts one sync, once: the first sync's may reach the handler as
   * well as the sync's own answer. Before the first sync resolves, the copy is not the page's yet. Applied entity
   * callbacks refresh records while stale; only a current completion restores freshness.
   */
  #show(completed: Message<SyncCompleted> | undefined): void {
    const copy = this.#copy;
    if (copy === undefined) return;
    const counted = completed !== undefined && completed.id !== this.#lastSync;
    if (completed !== undefined) this.#lastSync = completed.id;
    const views = copy.states().map(message => message.data);
    const revision = Math.max(completed?.data.revision ?? 0, this.#state.sessions.revision ?? 0, ...views.map(view => view.revision));
    this.#update({sessions: {
      synced: completed !== undefined || this.#state.sessions.synced, views, revision, syncs: this.#state.sessions.syncs + (counted ? 1 : 0), changedAtMs: this.#now(), refused: undefined,
    }});
  }

  /** Stream recovery restores transport only; the replacement snapshot restores the copy's freshness. */
  #heard(diagnostic: Diagnostic): void {
    this.#runtime.hear(diagnostic);
    const {event, code} = diagnostic;
    if (event === 'remote.disconnected' && this.#state.feed === 'connected') this.#update({feed: 'reconnecting', sessions: {...this.#state.sessions, synced: false}});
    else if (event === 'remote.reconnected' && this.#state.feed === 'reconnecting') this.#update({feed: 'connected'});
    else if (event === 'sync.restarted' && (diagnostic.pattern === undefined || diagnostic.pattern === 'sync session')) this.#update({sessions: {...this.#state.sessions, synced: false}});
    else if (event === 'remote.refused' && ended(code)) this.#end();
  }

  /** The runtime no longer takes this browser's session: the page stops, keeps its last records and offers one sign-in. */
  #end(): void {
    if (this.#closed) return;
    this.#update({feed: 'ended', sessions: {...this.#state.sessions, synced: false}});
    void this.close();
  }

  #later(retry: () => Promise<void>): void {
    if (this.#closed) return;
    const delayMs = this.#retryMs;
    this.#retryMs = Math.min(this.#retryMs * 2, MAX_RETRY_MS);
    this.#cancelRetry = this.#scheduler.after(delayMs, () => { void retry(); });
  }

  #update(change: Partial<DashboardState>): void {
    this.#state = {...this.#state, ...change};
    if (this.#state.feed !== 'connected' || this.#state.runtime.catalogFailed ||
      this.#state.runtime.modules?.some(module => module.name === 'core' && module.state === 'running') !== true) {
      for (const scope of [...this.#musicScopes]) void scope.close();
    }
    for (const check of [...this.#speechChecks]) check();
    for (const listener of this.#listeners) listener();
  }
}
