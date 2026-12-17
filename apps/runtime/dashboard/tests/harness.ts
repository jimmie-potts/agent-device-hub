import {waitForObservation} from '@jimmie-potts/sdk/testing';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import {syntheticApartment} from '../../dist/tests/fixtures/apartment.js';
import {registration as skyLite, createModule as createSkyLite, simulatedProjector} from '@jimmie-potts/blisslights';
import {createArtModule, registration as artRegistration, type ArtProvider} from '@jimmie-potts/art';
import {createWeatherModule, weatherSchemas} from '@jimmie-potts/weather';
import {createPresenceModule,presenceSchemas} from '@jimmie-potts/presence-pro';
import {SimulatedPresence,SYNTHETIC_SECTION as PRESENCE_SECTION} from '@jimmie-potts/presence-pro/testing';
import {SYNTHETIC_SECTION as WEATHER_SECTION, pointsBody, hourlyBody, alertsBody, json as weatherJson} from '../../../../modules/weather/dist/src/simulated.js';
import {SimulatedArt, simulatedProviders} from '../../../../modules/art/dist/src/simulated.js';
import {createMicroDuckModule,SimulatedMicroDuck,MICRODUCK_SIMULATED_SECTION,microduckSchemas,type MicroDuckTransport} from '@jimmie-potts/microduck';
import {createReachyModule,SimulatedReachy,REACHY_SIMULATED_SECTION,reachySchemas,type ReachyTransport} from '@jimmie-potts/reachy-mini';
import {createWemoModule,SimulatedWemo,WEMO_SIMULATED_SECTION,wemoSchemas} from '@jimmie-potts/wemo';
import {createCompanionsModule} from '@jimmie-potts/companions';
import {createRoborockModule,SimulatedRoborock,roborockSchemas,type RoborockModule,type SimulationAction,type VacuumStatus} from '@jimmie-potts/roborock';
import {createVolcanoModule, SimulatedVolcano, VOLCANO_SIMULATED_SECTION, volcanoSchemas, type SimulationAction as VolcanoAction} from '@jimmie-potts/volcano';
import {Gadget, gadgetSchemas, setGadget} from '../../dist/tests/fixtures/gadget.js';
// The runtime dashboard's browser suites' world (Hub #922): the built runtime in this process with the core and its
// gateway on a free loopback port, a private state directory under the system temporary directory, which lies outside
// every checkout, and a synthetic hook part that publishes lifecycle observations through the SDK edge, as an agent's
// hook would. Nothing reaches an installed service, a device or personal state. Run `npm run build` first.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {chmod, mkdir, mkdtemp, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MUSIC_PLAYBACK_SOURCE} from '@jimmie-potts/event-contracts/v2/music-playback';
import type {Identity, LifecycleEvent, Session30Record} from '@jimmie-potts/event-contracts/v2/families';
import {createLifxModule, LIFX_SIMULATED_SECTION, PACKET, SimulatedLifx, lifxSchemas} from '@jimmie-potts/lifx';
import {createNanoleafModule, SIMULATED_SECTION as NANOLEAF_SECTION, SYNTHETIC_TOKEN as NANOLEAF_TOKEN,
  LINES_ADDRESS, PANELS_ADDRESS, SimulatedNanoleaf, nanoleafSchemas, type SimulatedState} from '@jimmie-potts/nanoleaf';
import {SIGN_SECTION, SYNTHETIC_TOKEN, SimulatedSigns, createSignModule, signSchemas} from '../../dist/tests/fixtures/sign.js';
import {connectRemote, type BunnyModule, type RemoteParticipant, type Sdk, type Clock, type Scheduler, type WorkerCallOptions} from '@jimmie-potts/sdk';
import type {Page} from 'playwright';
import {CONFIG_SCHEMA, CREDENTIALS_SCHEMA, createCoreModule, historyRules, registrations, startRuntime, tokenDigest, type LogRecord, type Runtime} from '../../dist/src/index.js';
import {IDENTITY, observation, type ObservationOptions} from '../../dist/tests/fixtures/agents.js';
import {CLAUDE_RECEIPT_FEED, receiptSource} from '../../dist/src/read-receipts/qualification.js';
import {ModeDevice} from '../../dist/tests/fixtures/mode-devices.js';
import {createPixooModule, SimulatedPixoo, SIMULATED_SECTION as PIXOO_SECTION, pixooOwnSchemas, type PlaylistRecord, type SimulatedPixooState} from '@jimmie-potts/pixoo';
import {createPlaybackModule, playbackFactory, type PlaybackModuleOptions, type SimulatedSpeakers} from '@jimmie-potts/playback';
import {createTidbytModule, SimulatedCloud, TRONBYT_SIMULATED_SECTION, type SimulatedTronbyt, SIMULATED_SECTION as TIDBYT_SECTION, SIMULATED_API_KEY as TIDBYT_KEY} from '@jimmie-potts/tidbyt';

type ArtworkFetch = NonNullable<NonNullable<PlaybackModuleOptions['artwork']>['fetch']>;
import {createWisprModule} from '@jimmie-potts/wispr';
import {prepareWisprFixture} from '../../dist/tests/fixtures/wispr.js';
import {editorFixture} from './editor-fixture.ts';
import {waitForCopies, waitForFeed} from './feed-wait.ts';
import {cardFaultsReported, failOnCardFaults, watchCards} from './card-watch.ts';
export {expectCardFaults} from './card-watch.ts';
import {INSTALLED_PORTS, PortAllocationError, startWorldRuntime, worldDeadline} from './world-runtime.ts';
export {INSTALLED_PORTS} from './world-runtime.ts';

/** The synthetic marker of the hook's token: no record, answer or page may carry it (Hub #835). */
export const TOKEN_MARKER = 'tok_SYNTHETIC835';
const HOOK_SOURCE = 'bunny/parts/hook';

export type WorldOptions = {
  /** Two fictional stock-report sources through the real Presence Pro owner. */
  presence?:boolean;
  /** Synthetic art provider through the real catalog and ledger; no credentials or device routes. */
  art?: boolean;
  artImages?: ArtProvider;
  /**
   * One clock for the whole world (Hub #1708): the runtime's clock and scheduler, the core's and Playback's monotonic
   * clocks, and the times the harness stamps. Time moves only when the test advances it. `working`, when given, takes
   * each module worker call, so the test can hold time while one runs (`worldClock` in world-clock.ts).
   */
  clock?: {clock: Clock; scheduler: Scheduler; working?: (call: Promise<unknown>) => void};
  /** Deterministic core schedule over a real weather owner with invented responses and no network fallback. */
  artSchedule?: {choice: () => number};
  /** A numeric-only fake Music producer may use the existing endpoint role; no native helper. */
  musicCapture?: boolean;
  /** Explicit fake for Music light show authoring through the disposable owner. */
  musicShowAuthoring?: NonNullable<Parameters<typeof createNanoleafModule>[0]['authoringProvider']>;
  /** A synthetic playback observation producer over the disposable gateway and real Playback owner. */
  musicPlayback?: boolean;
  /** A dedicated synthetic Claude terminal receipt producer for the real helper. */
  readReceipts?: boolean;
  /** The real read-only Tidbyt module over its synthetic cloud. */
  tidbyt?: boolean;
  tronbyt?: SimulatedTronbyt;
  /** Synthetic HTTPS forwarder for the home-Wi-Fi browser journey. */
  wifiProxy?: {origin: string; tokenDigest: string};
  privateProxy?: {origin: string; tokenDigest: string};
  companions?: boolean;
  activity?: boolean;
  assistantProvider?: NonNullable<Parameters<typeof createCompanionsModule>[0]>['provider'];
  assistantAlternateProvider?: NonNullable<Parameters<typeof createCompanionsModule>[0]>['alternateProvider'];
  assistantLights?: boolean;
  assistantWemo?: boolean;
  wemoReadback?: (plugId: string, observed: boolean) => Promise<boolean | undefined>;
  assistantCatalog?: readonly string[];
  artRecentLimit?: number;
  /** A coding-worker credential and the delegation tool, so a journey can connect a fake worker through the real gateway (Hub #502). */
  coding?: boolean;
  /** Synthetic browser qualification only; never a real voice or installed receipt. */
  speech?: boolean;
  blisslights?: true | 'lost-reply' | 'dark' | ReturnType<typeof simulatedProjector>;
  microduck?:boolean;
  microduckVendor?:boolean;
  microduckTransport?:MicroDuckTransport;
  microduckSection?:{id:string;fixtureRoot:string;configurationRevision:number};
  reachy?: boolean;
  reachyTransport?: ReachyTransport;
  wemo?:boolean;
  roborock?: boolean;
  /** The real Volcano module and its store over a synthetic feed: no radio. */
  volcano?: boolean;
  /**
   * The actual file reader on explicitly selected private synthetic collector files. `wholeDay` reports them in a zone
   * whose day has just begun, so their Today window cannot close during a journey (#2063).
   */
  wispr?: {exposeToDashboard?: boolean; shareTextAggregates?: boolean; wholeDay?: boolean};
  /** The real Pixoo module with a fresh library and an in-memory device. */
  pixooPages?: boolean;
  pixooReadback?: {label: string; reading: () => Promise<number | undefined>};
  /** Real playback owner and decoder over caller-owned synthetic speakers/bytes; no live fetch fallback. */
  playbackArtwork?: {speakers: SimulatedSpeakers; fetch: ArtworkFetch};
  /** A synthetic module principal for Desktop metadata; reads no provider files. */
  desktopMetadata?: boolean;
  /** Qualified scripted Nanoleaf/Pixoo native responders; Nanoleaf fails and Pixoo succeeds independently. */
  modeDevices?: boolean;
  /** Adds only simulated bulbs and the configured sign for the controls journey. */
  devices?: boolean;
  /** Three qualified synthetic lamps and an unsupported Beam for reusable lighting acceptance. */
  lighting?: boolean;
  qualifiedBeam?: boolean;
  /** Adds the real Nanoleaf module over synthetic Lines for module editor and Automation journeys. */
  nanoleaf?: boolean;
  /** With `nanoleaf`, also a synthetic NL22 Light Panels controller as the light `nl22` (#1272). */
  nanoleafPanels?: boolean;
  inbox?: boolean;
  /** Lets a trusted loopback page sign a browser in without a code (Hub #276). On by default. */
  trusted?: boolean;
  /** Serves the launcher's socket in the state directory. Off by default. */
  launcher?: boolean;
  /** The edge's place links (Hub #495). */
  placeLinks?: Record<string, string>;
};

export type World = {
  presence:SimulatedPresence;
  art: SimulatedArt;
  presentArt(artworkId: string, compositionId: string): Promise<void>;
  readonly readProducer?: string;
  microduck:SimulatedMicroDuck;
  microduckAdopt(fixtureRoot:string):Promise<void>;
  reachy:SimulatedReachy;
  reachyLoseReply():void;
  reachyMcp(name:string,args:object):Promise<unknown>;
  credentialAction(family:string,target:string,data:object):Promise<{status:number;body:unknown}>;
  credentialInboxResend(id:string,revision:number):Promise<boolean>;
  wemo:SimulatedWemo;
  wemoLoseReply():void;
  readonlyCompanions(): Promise<number>;
  assistantRead(): Promise<{status: number; text: string}>;
  readonlyAssistantUpload(): Promise<number>;
  roborockAction(action:SimulationAction):Promise<void>;
  volcanoAction(action:VolcanoAction,deciC?:number):void;
  volcanoRead(path:string):Promise<{status:number;body:unknown}>;
  volcanoReadAnonymous(path:string):Promise<number>;
  roborockRefresh():Promise<void>;
  roborockCalls():readonly string[];
  roborockStatus():Promise<VacuumStatus>;
  roborockStatusViaMcp():Promise<unknown>;
  readonly url: string;
  readonly readerToken: string;
  /** The coding-worker credential's token when the world was started with `coding`; never written anywhere else. */
  readonly codingToken: string;
  readonly musicCaptureToken: string;
  readonly musicPlaybackToken: string;
  readonly stateDir: string;
  selectActivityZones(): Promise<void>;
  addActivityPage(): Promise<void>;
  /** Every record the runtime wrote, across restarts. */
  readonly logs: LogRecord[];
  runtime(): Runtime;
  lifxState(): ReturnType<SimulatedLifx['state']>;
  offlineLifx(address: string): void;
  pixooState(): SimulatedPixooState;
  pixooMode(mode: SimulatedPixooState['mode']): void;
  pixooPlaylists(): Promise<readonly PlaylistRecord[]>;
  pixooMedia(): Promise<{items: {name: string; renditionId: string}[]; catalogRevision: number}>;
  /** Changes only the disposable module's internal privacy settings, never a product configuration route. */
  wisprPrivacy(expose: boolean, text: boolean): void;
  readonlyWispr(ref: string): Promise<{status: number; text: string}>;
  readonlyUpload(bytes: Uint8Array): Promise<number>;
  createPlaylist(name: string): Promise<void>;
  readonlyPlaylistCommand(data: object): Promise<number>;
  /** Publishes one hook observation of `event` now, and resolves once the edge took it. */
  observe(event: LifecycleEvent, options?: ObservationOptions): Promise<void>;
  /** Publishes a synthetic title from the trusted Desktop module's SDK. */
  desktopTitle(identity: Identity, title: string): Promise<void>;
  /** How many browser sessions the runtime holds. */
  browserSessions(): number;
  /** A synthetic Nanoleaf consumer acknowledges its notice through the real core command. */
  acknowledge(session: string): Promise<void>;
  /** Ends the dashboard's streams, as a lost connection would; its browser session stays. */
  dropDashboardStreams(): void;
  /** Stops the runtime cleanly and starts it again on the same state directory and port; every browser session ends. */
  restart(): Promise<void>;
  holdDeviceWrites(hold: boolean): void;
  loseDeviceReply(): void;
  restoreDeviceReply(): void;
  failCommand(): Promise<void>;
  modeResult(result: 'succeeded' | 'failed' | 'none'): void;
  completeMode(result: 'succeeded' | 'failed'): Promise<void>;
  inboxViaMcp(): Promise<unknown[]>;
  /** Actual synthetic controller writes and selections, including across runtime restarts. */
  nanoleafState(): SimulatedState;
  /** Changes only the simulated controller, as its physical switch would. */
  nanoleafPower(on: boolean): void;
  readonlyNanoleafEdit(data: object): Promise<number>;
  /** The light's `nanoleaf-wall` record: the Lines' (`wall`) unless another light is named. */
  nanoleafWall(id?: string): Promise<{id: string; configurationRevision: number; settings: {rotation: number; flipX: number; flipY: number; style: string};
    tasks: {id: string; title: string; codexUrl?: string}[]; elements: {id: string; number: number; signature: number; project: string | null}[]}>;
  close(): Promise<void>;
};

/**
 * Refuses the page's SDK stream reconnects until the returned release is called; later reconnects go through. The
 * route stays installed after the release. Removing it with `page.unroute` while a reconnect is being intercepted can
 * leave that request paused with no answer (#1893). The SDK client then waits out its 45 s idle limit before it tries
 * again, and the feed stays `reconnecting` past any test deadline.
 */
export async function holdDashboardStream(page: Page): Promise<() => void> {
  let held = true;
  await page.route('**/api/sdk/v1/stream', route => held ? route.abort() : route.fallback());
  return () => { held = false; };
}

/** `module`, handing each worker call it makes to `working` (as the in-memory scenario tier's `holding` does). */
function holdingWorkers(module: BunnyModule, working: (call: Promise<unknown>) => void): BunnyModule {
  const start = (context: Parameters<BunnyModule['start']>[0]): ReturnType<BunnyModule['start']> => module.start({...context, workers: {...context.workers,
    call: <Reply>(file: URL, request: unknown, options: WorkerCallOptions): Promise<Reply> => {
      const call = context.workers.call<Reply>(file, request, options);
      working(call);
      // A promise of its own, so a rejection the module leaves unhandled stays unhandled, as it would in the runtime.
      return call.then(reply => reply);
    }}});
  // The module's own members stay bound to it, so a class's private fields still resolve.
  return new Proxy(module, {get: (target, key) => {
    if (key === 'start') return start;
    const value: unknown = Reflect.get(target, key, target);
    if (typeof value !== 'function') return value;
    const bound: unknown = value.bind(target);
    return bound;
  }});
}

async function writePrivate(file: string, text: string): Promise<void> {
  await writeFile(file, text, {mode: 0o600});
  await chmod(file, 0o600);
}

/** The runtime, the core, its gateway and the hook, in a private directory. */
export async function startWorld(options: WorldOptions = {}, currentStep?: () => string): Promise<World> {
  assert.equal(options.nanoleaf === true && options.modeDevices === true, false, 'one Nanoleaf writer per world');
  // The runner knows its current step. Other callers are identified by their file and line.
  const deadline = worldDeadline(currentStep ?? /([^/\\\s(]+\.ts):(\d+)/.exec(new Error().stack?.split('\n')[2] ?? '')?.slice(1, 3).join(':') ?? 'a journey');
  const withDevices = options.devices === true || options.lighting === true;
  const now = (): number => options.clock?.clock.now() ?? Date.now();
  const root = await realpath(await mkdtemp(join(tmpdir(), 'bunny-dash-')));
  const stateDir = join(root, 's');
  if (options.activity === true) {
    const folder = join(stateDir, 'modules/core/apartment');
    await mkdir(folder, {recursive: true, mode: 0o700});
    await writeFile(join(folder, 'active.json'), JSON.stringify(syntheticApartment()), {mode: 0o600});
  }
  const configDir = join(root, 'c');
  await mkdir(configDir, {mode: 0o700});
  await chmod(root, 0o700);
  const token = `${TOKEN_MARKER}_${randomBytes(24).toString('base64url')}`;
  const consumerToken = `${TOKEN_MARKER}_${randomBytes(24).toString('base64url')}`;
  const readerToken = `${TOKEN_MARKER}_${randomBytes(24).toString('base64url')}`;
  const codingToken = `${TOKEN_MARKER}_${randomBytes(24).toString('base64url')}`;
  const musicCaptureToken = `${TOKEN_MARKER}_${randomBytes(24).toString('base64url')}`;
  const musicPlaybackToken = `${TOKEN_MARKER}_${randomBytes(24).toString('base64url')}`;
  const receiptToken = randomBytes(32).toString('base64url');
  const receipt = receiptSource(IDENTITY);
  const credentials = join(configDir, 'edge-credentials.json');
  await writePrivate(credentials, JSON.stringify({schema: CREDENTIALS_SCHEMA, credentials: [{id: 'hook', source: HOOK_SOURCE, digest: tokenDigest(token), scopes: ['ingest']},
    {id: 'nanoleaf', source: 'bunny/parts/nanoleaf', digest: tokenDigest(consumerToken), scopes: ['read', 'control']},
    {id: 'reader', source: 'bunny/parts/reader', digest: tokenDigest(readerToken), scopes: ['read']},
    ...(options.readReceipts === true ? [{id: receipt.slice('bunny/parts/'.length), source: receipt, digest: tokenDigest(receiptToken), scopes: ['read', 'ingest']}] : []),
    ...(options.coding === true ? [{id: 'coding-worker', source: 'bunny/parts/coding-worker', digest: tokenDigest(codingToken), scopes: [], role: 'coding-worker'}] : []),
    ...(options.musicCapture === true ? [{id: 'music-producer', source: 'bunny/parts/music-producer', digest: tokenDigest(musicCaptureToken), scopes: [], role: 'music-producer'}] : []),
    ...(options.musicPlayback === true ? [{id: 'music-playback', source: MUSIC_PLAYBACK_SOURCE, digest: tokenDigest(musicPlaybackToken), scopes: [], role: 'music-playback-producer'}] : []),
  ]}));
  const art = new SimulatedArt();
  const providers = simulatedProviders(art.call.bind(art));
  const artProviders = options.artImages === undefined ? providers : {...providers, openai: options.artImages};
  const roborock=new SimulatedRoborock();
  const volcano=new SimulatedVolcano();
  const presence=new SimulatedPresence();
  let roborockModule:RoborockModule|undefined;
  const refreshRoborock=async():Promise<void>=>{assert.equal(options.roborock,true);const refresh=roborockModule?.refreshForTest;assert.ok(refresh!==undefined);await refresh();};
  // On a world clock the simulator observes on it too, so the module's freshness and hold timers measure virtual time
  // and a stall of the process in real time cannot age an observation (#1946).
  const worldTime=options.clock;
  const microduck=new SimulatedMicroDuck(worldTime===undefined?undefined:{now:()=>worldTime.clock.now(),scheduler:worldTime.scheduler});
  const reachy = new SimulatedReachy();let loseReachyReply=false;
  const reachyTransport:ReachyTransport=options.reachyTransport??{connect:(...a)=>reachy.connect(...a),cancel:(...a)=>reachy.cancel(...a),move:async(...a)=>{const id=await reachy.move(...a);if(loseReachyReply){loseReachyReply=false;throw new Error('synthetic missing UUID');}return id;}};
  const wemo=new SimulatedWemo();let loseWemoReply=false;
  const bulbs = new SimulatedLifx();
  const lines = new SimulatedNanoleaf(options.nanoleafPanels === true ? {devices: {[LINES_ADDRESS]: 'lines', [PANELS_ADDRESS]: 'panels'}} : {});
  const gadget = new Gadget();
  let releaseWrite: (() => void) | undefined;
  let heldWrite: Promise<void> | undefined;
  let loseWriteReplies = false;
  const network = {connect: (address: string) => ({
    exchange: async (packet: number, payload: Uint8Array, expected: number, signal: AbortSignal): Promise<Buffer> => {
      if (packet !== PACKET.lightGet && packet !== PACKET.getZones && heldWrite !== undefined) await heldWrite;
      if (packet !== PACKET.lightGet && packet !== PACKET.getZones && loseWriteReplies) bulbs.loseNextAcknowledgment(address);
      return bulbs.exchange(address, packet, payload, expected, signal);
    }, close: () => {},
  })};
  const signToken = join(configDir, 'sign-token');
  if (withDevices) await writePrivate(signToken, SYNTHETIC_TOKEN);
  const nanoleafToken = join(configDir, 'nanoleaf-token');
  if (options.nanoleaf === true) await writePrivate(nanoleafToken, NANOLEAF_TOKEN);
  const wisprConfig = options.wispr === undefined ? undefined : await prepareWisprFixture(configDir, now(), {
    observation: 'fresh', exposeToDashboard: options.wispr.exposeToDashboard ?? false, language: true, wholeDay: options.wispr.wholeDay ?? false,
  });
  const moduleConfig = {
    ...(options.art === true ? {art: options.artRecentLimit === undefined ? {} : {recentLimit: options.artRecentLimit}} : {}),
    ...(options.artSchedule === undefined ? {} : {weather: WEATHER_SECTION}),
    ...(options.tidbyt === true ? {tidbyt: {...(options.tronbyt === undefined ? TIDBYT_SECTION : TRONBYT_SIMULATED_SECTION), secrets: {token: join(configDir, 'tidbyt-token')}}} : {}),
    ...(options.wemo===true?{wemo:WEMO_SIMULATED_SECTION}:{}),
    ...(options.companions === true ? {companions: {
      ...(options.activity === true ? {activity: {areas: [{area: 'desk', zoneId: 'work'}, {area: 'kitchen', zoneId: 'counter'}]}} : {}),
      assistant: {tools: ['read_sessions', 'set_mode', ...(options.coding === true ? ['delegate_coding'] : []), ...(options.assistantLights === true ? ['read_lifx', 'set_lifx_power', 'set_lifx_brightness'] : []), ...(options.assistantWemo === true ? ['read_wemo', 'set_wemo_power'] : []), ...(options.assistantCatalog ?? [])]}}} : {}),
    ...(options.blisslights !== undefined ? {blisslights: {configurationRevision: 1}} : {}),
    ...(options.microduck===true?{microduck:options.microduckSection??MICRODUCK_SIMULATED_SECTION}:{}),
    ...(options.reachy === true ? {'reachy-mini':REACHY_SIMULATED_SECTION} : {}),
    ...options.roborock===true?{roborock:{id:'vacuum'}}:{},
    ...options.volcano===true?{volcano:VOLCANO_SIMULATED_SECTION}:{},
    ...options.presence===true?{'presence-pro':{sensors:PRESENCE_SECTION.sensors.map((sensor,index)=>({...sensor,roomId:'studio',zones:sensor.zones.map(zone=>({...zone,roomId:'reading'})),calibration:{...sensor.calibration,tx:index===0?2:4}}))}}:{},
    ...(wisprConfig === undefined ? {} : {wispr: {...wisprConfig, shareTextAggregates: options.wispr?.shareTextAggregates ?? false}}),
    ...withDevices ? {lifx: options.lighting === true ? {bulbs: [...['a', 'b', 'c'].map((suffix, index) => ({...LIFX_SIMULATED_SECTION.bulbs[0], id: `lamp-${suffix}`, address: `192.0.2.${42 + index}`})), options.qualifiedBeam === true
      ? {...LIFX_SIMULATED_SECTION.bulbs[1], firmwareMajor: 2, firmwareMinor: 90}
      : LIFX_SIMULATED_SECTION.bulbs[1]]} : LIFX_SIMULATED_SECTION, sign: {...SIGN_SECTION, secrets: {token: signToken}}} : {},
    ...options.nanoleaf === true ? {nanoleaf: {...NANOLEAF_SECTION, devices: [...NANOLEAF_SECTION.devices,
      ...options.nanoleafPanels === true ? [{id: 'nl22', kind: 'panels', address: PANELS_ADDRESS, secret: 'token'}] : []],
      qualifiedSources: [...NANOLEAF_SECTION.qualifiedSources,
      {provider: 'codex', client: 'desktop', hostId: 'host-sim', sourceId: 'desktop'}], secrets: {token: nanoleafToken}}} : {},
    ...options.pixooPages === true ? {pixoo: options.pixooReadback === undefined ? PIXOO_SECTION.config
      : {device: {...PIXOO_SECTION.config.device, label: options.pixooReadback.label}}} : {},
    ...(options.pixooPages === true || options.playbackArtwork !== undefined) ? {playback: playbackFactory.simulatedSection.config} : {},
    ...(options.musicPlayback === true ? {playback: {id: 'playback', sources: [{kind: 'music'}]}} : {}),
    ...options.modeDevices === true ? {nanoleaf: {}, pixoo: {}} : {}};
  const config = join(configDir, 'runtime-config.json');
  if (options.tidbyt === true) await writePrivate(join(configDir, 'tidbyt-token'), TIDBYT_KEY);
  await writePrivate(config, JSON.stringify({schema: CONFIG_SCHEMA, modules: moduleConfig, edge: {
    credentials, mcp: options.microduck===true || options.reachy === true || options.inbox === true || options.roborock===true, launcher: options.launcher === true, ...(options.trusted === false ? {} : {browserAccess: 'trusted-loopback'}),
    ...(options.placeLinks === undefined ? {} : {placeLinks: options.placeLinks}),
    ...(options.wifiProxy === undefined ? {} : {wifiProxy: options.wifiProxy}),
    ...(options.privateProxy === undefined ? {} : {privateProxy: options.privateProxy}),
  }}));
  const logs: LogRecord[] = [];
  // History keeps by the registrations' rules, as the shipped list's core does (#1772).
  const coreOptions = {history: historyRules(registrations), ...(options.artSchedule === undefined ? {} : {artScheduleChoice: options.artSchedule.choice}), ...(options.clock === undefined ? {} : {monotonic: now})};
  let core = createCoreModule(coreOptions);
  let wispr = createWisprModule();
  const nano = new ModeDevice('nanoleaf', 'wall'); nano.result = 'failed';
  const pixoo = new ModeDevice('pixoo', 'pixoo-1');
  const panel = new SimulatedPixoo();
  const readback = options.pixooReadback;
  const panelTransport = readback === undefined ? panel : {simulated: true, async open(config: Parameters<typeof panel.open>[0]) {
    const opened = await panel.open(config);
    const probe = opened.adapter.probe.bind(opened.adapter);
    let lastWrite = 0;
    opened.adapter.probe = async options => {
      const result = await probe(options);
      const writes = panel.state().writes;
      if (!result.ok || writes === lastWrite) return result;
      lastWrite = writes;
      const brightness = await readback.reading();
      return {...result, timing: {...result.timing, completedAtMs: config.clock.now()},
        value: {mode: 'device', connected: true, available: true, channel: 1, ...(brightness === undefined ? {} : {brightness})}};
    };
    return opened;
  }};
  const editor = options.pixooPages === true ? await editorFixture() : undefined;
  let desktopSdk: Sdk | undefined;
  const desktopMetadata: BunnyModule = {
    manifest: {name: 'codex-desktop', apiVersion: '1.3'},
    start: context => { desktopSdk = context.sdk; },
    stop: () => { desktopSdk = undefined; },
  };
  const companionModule = (): BunnyModule => {
    const module = createCompanionsModule({
      ...(options.assistantProvider === undefined ? {} : {provider: options.assistantProvider}),
      ...(options.assistantAlternateProvider === undefined ? {} : {alternateProvider: options.assistantAlternateProvider}),
    });
    if (options.speech === true) {
      const start = module.start.bind(module);
      module.start = async context => {
        await writePrivate(join(context.files(), 'speech-qualification.json'), JSON.stringify({schema: 'browser-speech-qualification/1.0', browserVersion: '150.0.0.1', platform: 'macos',
          qualifiedAt: '2026-10-24T12:00:00.000Z', voice: {name: 'Synthetic local English', lang: 'en-US', voiceURI: 'synthetic-local'}}));
        await start(context);
      };
    }
    return module;
  };
  const start = (port: number): Promise<Runtime> => startRuntime({
    modules: [
      ...(options.presence===true?[createPresenceModule({native:presence.native})]:[]),
      core = createCoreModule(coreOptions), ...(options.artSchedule === undefined ? [] : [createWeatherModule({fetch: clock => url => Promise.resolve(
        url.includes('/points/') ? weatherJson(pointsBody()) : url.includes('/alerts/') ? weatherJson(alertsBody())
          : weatherJson(hourlyBody(clock.now(), [{shortForecast: 'Sunny', precipitation: 0}, {shortForecast: 'Chance Rain Showers', precipitation: 40}], clock.now() - 1000)))})]), ...(options.art === true ? [createArtModule({providers: artProviders})] : []), ...(options.blisslights !== undefined ? [createSkyLite(typeof options.blisslights === 'object' ? options.blisslights : simulatedProjector(options.blisslights === 'lost-reply', options.blisslights === 'dark'))] : []), ...(options.microduck===true?[options.microduckVendor===true?createMicroDuckModule():createMicroDuckModule({transport:options.microduckTransport??microduck})]:[]), ...(options.reachy===true?[createReachyModule({transport:reachyTransport})]:[]), ...(options.tidbyt === true ? [createTidbytModule({transport: options.tronbyt?.fetch ?? new SimulatedCloud().fetch})] : []), ...(options.wemo === true ? [createWemoModule({transport: plug => {
        const transport = wemo.transport(plug.id);
        let awaitingRead = false;
        return {
          async read(signal) {
            const result = await transport.read(signal);
            if (!awaitingRead || result === undefined || options.wemoReadback === undefined) return result;
            awaitingRead = false;
            const power = await options.wemoReadback(plug.id, result.power);
            return power === undefined ? undefined : {...result, power};
          },
          async setPower(on, signal, before) {
            const answer = await transport.setPower(on, signal, before);
            if (loseWemoReply && answer.result === 'succeeded') {
              loseWemoReply = false;
              return {result: 'uncertain', evidence: 'none', code: 'uncertain-result', connection: 'available'};
            }
            awaitingRead = answer.result === 'succeeded';
            return answer;
          },
        };
      }})] : []), ...(options.companions === true ? [companionModule()] : []), ...(options.roborock===true?[roborockModule=createRoborockModule({transport:roborock})]:[]),...(options.volcano===true?[createVolcanoModule({feed:volcano})]:[]), ...(options.wispr === undefined ? [] : [wispr = createWisprModule()]), ...(options.inbox === true ? [gadget.module()] : []), ...(withDevices ? [createLifxModule({transport: network}), createSignModule({transport: new SimulatedSigns({online: true})})] : []), ...(options.modeDevices === true ? [nano.module(), pixoo.module()] : []),
      ...(options.playbackArtwork !== undefined ? [createPlaybackModule({transport: options.playbackArtwork.speakers, artwork: {fetch: options.playbackArtwork.fetch}, ...(options.clock === undefined ? {} : {monotonic: now})})]
        : options.pixooPages === true || options.musicPlayback === true ? [playbackFactory.simulate()] : []),
      ...(options.pixooPages === true ? [createPixooModule({transport: panelTransport})] : []), ...(editor === undefined ? [] : [editor]),
      ...(options.desktopMetadata === true ? [desktopMetadata] : []), ...(options.nanoleaf === true ? [createNanoleafModule({transport: lines.request, datagram: lines.datagram,
        ...(options.musicShowAuthoring === undefined ? {} : {authoringProvider: options.musicShowAuthoring})})] : [])]
      .map(module => options.clock?.working === undefined ? module : holdingWorkers(module, options.clock.working)),
    ...(options.clock === undefined ? {} : {clock: options.clock.clock, scheduler: options.clock.scheduler}),
    port, stateDir, configFile: config, edge: {schemas: {...(options.artSchedule === undefined ? {} : weatherSchemas),...(options.art === true ? artRegistration.schemas : {}),...(options.blisslights !== undefined ? skyLite.schemas : {}), ...(options.microduck===true?microduckSchemas:{}),...(options.reachy===true?reachySchemas:{}),...(options.wemo===true?wemoSchemas:{}),...options.roborock===true?roborockSchemas:{}, ...options.volcano===true?volcanoSchemas:{}, ...options.presence===true?presenceSchemas:{}, ...options.inbox === true ? gadgetSchemas : {}, ...withDevices ? {...lifxSchemas, ...signSchemas} : {}, ...options.pixooPages === true ? pixooOwnSchemas : {}, ...options.nanoleaf === true ? nanoleafSchemas : {}}}, log: record => { logs.push(record); }, environment: 'test',
  });
  let runtime: Runtime;
  try {
    runtime = await startWorldRuntime(() => start(0));
  } catch (error) {
    if (error instanceof PortAllocationError) await rm(root, {recursive: true, force: true});
    deadline.clear();
    throw error;
  }
  const port = Number(new URL(runtime.url).port);
  assert.equal(INSTALLED_PORTS.includes(port), false, 'never an installed service\'s port');
  const readProducer = join(configDir, 'read-producer.json');
  if (options.readReceipts === true) {
    const {provider, client, hostId, sourceId} = IDENTITY;
    await writePrivate(readProducer, JSON.stringify({enabled: true, qualified: true,
      endpoint: `${runtime.url}/api/monitor/v1/events`, token: receiptToken,
      source: {provider, client, hostId, sourceId, feed: CLAUDE_RECEIPT_FEED}}));
  }
  let hook: RemoteParticipant | undefined;
  const connected = async (): Promise<RemoteParticipant> => hook ??= await connectRemote({url: runtime.url, source: HOOK_SOURCE, token, reconnectDelayMs: 50});
  deadline.phase('running');
  return {
    presence,
    art,
    presentArt: async (artworkId, compositionId) => {
      assert.equal(options.art, true);assert.ok(core.automation.art !== undefined);
      const at = now();
      const result = await core.automation.art.present({id: randomUUID(), artworkId, startAtMs: at, prepareUntilMs: at,
        toleranceMs: 5000, mood: 'celebrate', priorityClass: 'event', coversStatus: false, displays: [], browser: {compositionId}}, () => undefined);
      assert.ok(!('error' in result));assert.equal(result.browser?.status, 'tracked');
    },
    ...(options.readReceipts === true ? {readProducer} : {}),
    readerToken, codingToken, musicCaptureToken, musicPlaybackToken,
    credentialAction:async(family,target,data)=>{
      const response=await fetch(`${runtime.url}/api/v2/commands/${family}`,{method:'POST',headers:{authorization:`Bearer ${consumerToken}`,'content-type':'application/json'},body:JSON.stringify({target,data,requestId:randomUUID()})});
      return {status:response.status,body:await response.json()};
    },
    credentialInboxResend:async(id,revision)=>{
      const client=await connectRemote({url:runtime.url,source:'bunny/parts/nanoleaf',token:consumerToken});
      try {
        const result=await client.request(`bunny.cmd.inbox-handle.${id}`,{type:'org.bunny.inbox.handle.requested',subject:id,dataschema:'https://bunny.invalid/events/inbox-handle/2.0',data:{action:'send-again',expectedRevision:revision}},{requestId:randomUUID(),timeoutMs:3000});
        return 'error'in result&&result.error.error.code==='forbidden';
      }finally{await client.close();}
    },
    roborockRefresh:refreshRoborock,
    volcanoAction:(action,deciC)=>{assert.equal(options.volcano,true);volcano.act(action,deciC);},
    volcanoRead:async path=>{const response=await fetch(`${runtime.url}/modules/volcano/content/${path}`,{headers:{authorization:`Bearer ${readerToken}`}});return {status:response.status,body:await response.json()};},
    volcanoReadAnonymous:async path=>(await fetch(`${runtime.url}/modules/volcano/content/${path}`)).status,
    roborockAction:async action=>{assert.equal(options.roborock,true);await roborock.action(action);},
    roborockCalls:()=>[...roborock.calls],
    roborockStatus:async()=>{const response=await fetch(`${runtime.url}/modules/roborock/content/status`,{headers:{authorization:`Bearer ${readerToken}`}});assert.equal(response.status,200);return await response.json()as VacuumStatus;},
    roborockStatusViaMcp:async()=>{
      const headers:Record<string,string>={authorization:`Bearer ${readerToken}`,'content-type':'application/json',accept:'application/json, text/event-stream'};
      const call=(body:object):Promise<Response>=>fetch(`${runtime.url}/mcp`,{method:'POST',headers,body:JSON.stringify(body)});
      const initialized=await call({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'roborock-browser-synthetic',version:'1'}}});assert.equal(initialized.status,200);await initialized.arrayBuffer();const session=initialized.headers.get('mcp-session-id');assert.ok(session!==null);headers['mcp-session-id']=session;headers['mcp-protocol-version']='2025-11-25';
      try{const ready=await call({jsonrpc:'2.0',method:'notifications/initialized'});await ready.arrayBuffer();const response=await call({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'roborock_status',arguments:{}}});assert.equal(response.status,200);const body:unknown=await response.json();assert.ok(typeof body==='object'&&body!==null&&'result'in body);const result:unknown=body.result;assert.ok(typeof result==='object'&&result!==null&&'structuredContent'in result);const content:unknown=result.structuredContent;assert.ok(typeof content==='object'&&content!==null&&'data'in content);const data:unknown=content.data;assert.ok(typeof data==='object'&&data!==null&&'result'in data);return data.result;}finally{const ended=await fetch(`${runtime.url}/mcp`,{method:'DELETE',headers});await ended.arrayBuffer();}
    },
    url: runtime.url, stateDir, logs, runtime: () => runtime,
    reachyMcp:async(name,args)=>{
      const headers:Record<string,string>={authorization:`Bearer ${consumerToken}`,'content-type':'application/json',accept:'application/json, text/event-stream'};
      const call=(body:object):Promise<Response>=>fetch(`${runtime.url}/mcp`,{method:'POST',headers,body:JSON.stringify(body)});
      const init=await call({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'reachy-test',version:'1'}}});await init.arrayBuffer();const session=init.headers.get('mcp-session-id');assert.ok(session!==null);headers['mcp-session-id']=session;headers['mcp-protocol-version']='2025-11-25';
      try {const ready=await call({jsonrpc:'2.0',method:'notifications/initialized'});await ready.arrayBuffer();const answer=await call({jsonrpc:'2.0',id:2,method:'tools/call',params:{name,arguments:args}});const body:unknown=await answer.json();return body;}
      finally{const ended=await fetch(`${runtime.url}/mcp`,{method:'DELETE',headers});await ended.arrayBuffer();}
    },
    microduck,
    microduckAdopt:async(fixtureRoot)=>{
      assert.equal(options.microduckVendor,true);const current=moduleConfig.microduck;assert.ok(current);
      await hook?.close();hook=undefined;await runtime.stop();
      moduleConfig.microduck={...current,fixtureRoot,configurationRevision:current.configurationRevision+1};
      const prior:unknown=JSON.parse(await (await import('node:fs/promises')).readFile(config,'utf8'));
      assert.ok(typeof prior==='object'&&prior!==null);
      await writePrivate(config,JSON.stringify({...prior,modules:moduleConfig}));runtime=await start(port);
    },reachy,reachyLoseReply:()=>{loseReachyReply=true;},wemo,wemoLoseReply:()=>{loseWemoReply=true;},
    assistantRead: async () => {const response = await fetch(`${runtime.url}/modules/companions/content/conversation?profile=bunny`, {headers: {authorization: `Bearer ${readerToken}`}}); return {status: response.status, text: await response.text()};},
    readonlyAssistantUpload: async () => {const query = new URLSearchParams({family: 'assistant-input', target: 'assistant', requestId: 'readonly-assistant', name: 'input.json'});
      const response = await fetch(`${runtime.url}/api/v2/modules/companions/upload?${query}`, {method: 'POST', headers: {authorization: `Bearer ${readerToken}`, 'content-type': 'application/octet-stream'}, body: '{}'});
      await response.arrayBuffer(); return response.status;},
    readonlyCompanions: async () => {const result = await fetch(`${runtime.url}/api/v2/commands/companion-fixture-run`, {method: 'POST', headers: {authorization: `Bearer ${readerToken}`, 'content-type': 'application/json'}, body: JSON.stringify({target: 'reachy', data: {scenario: 'arrival', busy: false, media: false}, requestId: 'readonly-companions'})}); await result.arrayBuffer(); return result.status;},
    nanoleafState: () => lines.state(),
    nanoleafPower: on => { lines.setPower(LINES_ADDRESS, on); },
    nanoleafWall: async (id = 'wall') => {
      const reader = await connectRemote({url: runtime.url, source: 'bunny/parts/reader', token: readerToken});
      try {
        const answer = await reader.sync<Awaited<ReturnType<World['nanoleafWall']>>>(['nanoleaf-wall'], () => {}, {owner: 'bunny/modules/nanoleaf', timeoutMs: 5000});
        assert.equal(answer.status, 'synced');
        const wall = answer.copy.states().find(message => message.data.id === id)?.data;
        assert.ok(wall !== undefined); return wall;
      } finally { await reader.close(); }
    },
    readonlyNanoleafEdit: async data => {
      const response = await fetch(`${runtime.url}/api/v2/commands/nanoleaf-wall-edit`, {
        method: 'POST', headers: {authorization: `Bearer ${readerToken}`, 'content-type': 'application/json'},
        body: JSON.stringify({target: 'wall', data, requestId: 'readonly-nanoleaf-denied'}),
      });
      await response.arrayBuffer(); return response.status;
    },
    lifxState: () => bulbs.state(),
    offlineLifx: address => { bulbs.offline(address); },
    pixooState: () => panel.state(),
    pixooMode: mode => {panel.set(mode);},
    wisprPrivacy: (expose, text) => { wispr.privacy(expose, text); },
    readonlyWispr: async ref => {
      const response = await fetch(`${runtime.url}/modules/wispr/content/${ref}`, {headers: {authorization: `Bearer ${readerToken}`}});
      return {status: response.status, text: await response.text()};
    },
    pixooPlaylists: async () => {
      const reader = await connectRemote({url: runtime.url, source: 'bunny/parts/reader', token: readerToken});
      try {
        const result = await reader.sync<PlaylistRecord>(['pixoo-playlist'], () => {}, {owner: 'bunny/modules/pixoo', timeoutMs: 5000});
        assert.equal(result.status, 'synced');
        return result.copy.states().map(message => message.data);
      } finally {await reader.close();}
    },
    addActivityPage: async () => {
      assert.equal(options.activity, true);
      const headers = {authorization: 'Bearer ' + consumerToken, 'content-type': 'application/octet-stream'};
      const response = await fetch(runtime.url + '/modules/companions/content/activity-labels', {headers});
      assert.equal(response.status, 200);
      const {selection} = await response.json() as {selection: object};
      for (let i = 0; i < 51; i++) {
        const requestId = randomUUID(), fromAtMs = Date.UTC(2026, 0, 3) + i * 2000;
        const params = new URLSearchParams({family: 'assistant-input', target: 'activity', requestId, name: 'activity.json'});
        const result = await fetch(runtime.url + '/api/v2/modules/companions/upload?' + params.toString(), {
          method: 'POST', headers, body: JSON.stringify({action: 'label', id: randomUUID(), expectedRevision: 0,
            selection, zoneId: 'work', fromAtMs, toAtMs: fromAtMs + 1000, posture: 'standing', association: 'anonymous',
            activity: 'stationary', purpose: 'evaluation', uncertaintyMs: 0}),
        });
        assert.equal(result.status, 200, await result.text());
      }
    },
    selectActivityZones: async () => {
      assert.equal(options.activity, true);
      const reader = await connectRemote({url: runtime.url, source: 'bunny/parts/reader', token: readerToken});
      try {
        const synced = await reader.sync<ApartmentZonesRecord>(['apartment-zones'], () => {}, {owner: 'bunny/core', timeoutMs: 5000});
        assert.equal(synced.status, 'synced');
        const map = synced.copy.states()[0]?.data; assert.ok(map);
        const reply = await core.operatorActions.dispatch({key: 'bunny.cmd.apartment-zones-set.apartment',
          requestId: 'select-activity-zones-' + String(map.revision), requestedBy: 'bunny/parts/operator',
          draft: {type: 'org.bunny.apartment-zones.set.requested', subject: 'apartment',
            dataschema: 'https://bunny.invalid/events/apartment-zones-set/2.0', data: {planId: map.planId, floorId: map.floorId,
              expectedRevision: map.revision, zones: [{id: 'work', roomId: 'studio', name: 'Desk', start: [1, 1], end: [2, 2.5]},
                {id: 'counter', roomId: 'studio', name: 'Kitchen counter ' + String(map.revision), start: [2.5, 1], end: [3.5, 2.5]}]}}});
        assert.ok(!('error' in reply));
        await waitForObservation(() => synced.copy.states()[0]?.data.revision, revision => revision !== undefined && revision > map.revision,
          'current activity zones', {timeoutMs: 5000, intervalMs: 5});
      } finally {await reader.close();}
    },
    createPlaylist: async name => {
      const answer = await core.actions.dispatch({key: `bunny.cmd.pixoo-playlist-change.${PIXOO_SECTION.config.device.id}`,
        draft: {type: 'org.bunny.pixoo-playlist.change.requested', subject: PIXOO_SECTION.config.device.id,
          dataschema: 'https://bunny.invalid/events/pixoo-playlist-change/2.0', data: {change: {operation: 'create', name}}},
        requestId: `setup-${randomBytes(8).toString('hex')}`, requestedBy: 'bunny/parts/operator'});
      assert.equal('status' in answer ? answer.status : 'rejected', 'accepted');
    },
    pixooMedia: async () => {
      const response = await fetch(`${runtime.url}/modules/pixoo/content/catalog-media`, {headers: {authorization: `Bearer ${readerToken}`}});
      assert.equal(response.status, 200);
      return await response.json() as {items: {name: string; renditionId: string}[]; catalogRevision: number};
    },
    readonlyUpload: async bytes => {
      const query = new URLSearchParams({family: 'pixoo-asset-change', target: PIXOO_SECTION.config.device.id, requestId: 'readonly-upload', name: 'Denied'});
      const response = await fetch(`${runtime.url}/api/v2/modules/pixoo/upload?${query}`, {
        method: 'POST', headers: {authorization: `Bearer ${readerToken}`, 'content-type': 'application/octet-stream'}, body: Buffer.from(bytes),
      });
      await response.arrayBuffer(); return response.status;
    },
    readonlyPlaylistCommand: async data => {
      const response = await fetch(`${runtime.url}/api/v2/commands/pixoo-playlist-change`, {
        method: 'POST', headers: {authorization: `Bearer ${readerToken}`, 'content-type': 'application/json'},
        body: JSON.stringify({target: PIXOO_SECTION.config.device.id, data, requestId: 'readonly-denied'}),
      });
      await response.arrayBuffer();
      return response.status;
    },
    observe: async (event, observed = {}) => {
      const {key, draft} = observation(event, now(), observed);
      await (await connected()).publish(key, draft);
    },
    desktopTitle: async (identity, title) => {
      assert.ok(desktopSdk, 'the synthetic Desktop module is running');
      const {key, draft} = observation({kind: 'metadata-observed'}, now(), {identity, turn: null, title: {value: title, source: 'provider'}});
      await desktopSdk.publish(key, draft);
    },
    acknowledge: async session => {
      const consumer = await connectRemote({url: runtime.url, source: 'bunny/parts/nanoleaf', token: consumerToken});
      try {
        const synced = await consumer.sync<Session30Record>(['session'], () => {}, {timeoutMs: 5000});
        assert.equal(synced.status, 'synced');
        if (synced.status !== 'synced') return;
        const record = synced.copy.states().map(message => message.data).find(item => item.id === session);
        const notice = record?.outcome.notices.find(item => item.acknowledgedBy.length === 0);
        assert.ok(notice, 'an unread notice for the synthetic device');
        const result = await consumer.request(`bunny.cmd.notice-acknowledge.${session}`, {
          type: 'org.bunny.notice.acknowledge.requested', subject: session,
          dataschema: 'https://bunny.invalid/events/notice-acknowledge/2.0', data: {consumerId: 'nanoleaf', noticeId: notice.id},
        }, {timeoutMs: 5000});
        assert.equal(result.status, 'accepted');
        await synced.copy.close();
      } finally {
        await consumer.close();
      }
    },
    holdDeviceWrites: hold => {
      if (hold) heldWrite = new Promise(resolve => { releaseWrite = resolve; });
      else { releaseWrite?.(); releaseWrite = undefined; heldWrite = undefined; }
    },
    loseDeviceReply: () => { loseWriteReplies = true; },
    restoreDeviceReply: () => { loseWriteReplies = false; },
    modeResult: result => {nano.result = result;},
    completeMode: result => nano.finish(result),
    failCommand: async () => {
      gadget.script({outcome: {result: 'failed', evidence: 'none', error: {code: 'unavailable', retryable: true}}});
      await core.actions.dispatch({...setGadget(42), requestedBy: 'bunny/parts/operator'});
    },
    inboxViaMcp: async () => {
      const headers: Record<string, string> = {authorization: `Bearer ${consumerToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream'};
      const call = async (body: object) => fetch(`${runtime.url}/mcp`, {method: 'POST', headers, body: JSON.stringify(body)});
      const init = await call({jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name: 'inbox-browser-test', version: '1.0.0'}}});
      headers['mcp-session-id'] = init.headers.get('mcp-session-id') ?? ''; headers['mcp-protocol-version'] = '2025-11-25';
      await call({jsonrpc: '2.0', method: 'notifications/initialized'});
      const answer = await (await call({jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'core_inbox', arguments: {}}})).json() as {result: {structuredContent: {data: {result: {items: unknown[]}}}}};
      await fetch(`${runtime.url}/mcp`, {method: 'DELETE', headers});
      return answer.result.structuredContent.data.result.items;
    },
    browserSessions: () => runtime.gateway()?.access.counts().sessions ?? 0,
    dropDashboardStreams: () => { runtime.gateway()?.edge.disconnect('bunny/parts/dashboard'); },
    restart: async () => {
      await hook?.close();
      hook = undefined;
      await runtime.stop();
      runtime = await start(port);
    },
    close: async () => {
      deadline.phase('closing');
      releaseWrite?.();
      await hook?.close();
      await runtime.stop();
      deadline.clear();
      await rm(root, {recursive: true, force: true});
      assert.equal(JSON.stringify(logs).includes(TOKEN_MARKER), false, 'no record holds the hook\'s token');
      // A card that failed after the journey's last health check fails the run here (card-watch.ts).
      failOnCardFaults();
    },
  };
}

/** The page's own calls that could change something, SDK requests and the action and command routes, kept in `sent`. */
export function changes(page: Page, sent: string[] = []): string[] {
  page.on('request', request => {
    const {pathname} = new URL(request.url());
    if (request.method() === 'POST' && (pathname === '/api/sdk/v1/request' || pathname.startsWith('/api/v2/commands/')
      || /^\/api\/v2\/modules\/[^/]+\/upload$/.test(pathname))) sent.push(pathname);
  });
  return sent;
}

/**
 * Waits for the dashboard's main region to show `feed`, within the page's default timeout. An expired wait says which
 * `data-feed` values the page showed, its `data-copies` and `data-syncs`, and how its latest SDK streams stood (#2068).
 */
export async function feed(page: Page, value: string, expect: {failedCards?: readonly string[]} = {}): Promise<void> {
  await watchCards(page);
  await waitForFeed(page, value);
  await noFailedCards(page, expect.failedCards);
}

/**
 * A contained card fault (Hub #2139) leaves the page mounted, so a journey would not see it as a blank page: a failed
 * card carries `data-card-failed` with its identity, and this fails the journey on any card it did not expect to fail.
 * `feed()` checks it at each health point; a card that fails after the last one fails the run at the world's `close()`
 * (card-watch.ts), unless the journey expects it with `expectCardFaults`.
 */
export async function noFailedCards(page: Page, expected: readonly string[] = []): Promise<void> {
  const found = await page.locator('[data-card-failed]').evaluateAll(all => all.map(node => ({card: node.getAttribute('data-card-failed') ?? '', type: node.getAttribute('data-error-type') ?? 'unknown'})));
  cardFaultsReported(page, found.map(({card}) => card));
  const unexpected = found.filter(({card}) => !expected.includes(card)).map(({card, type}) => `${card} (${type})`);
  if (unexpected.length > 0) throw new Error(`a card failed: ${unexpected.join(', ')}. The page contained the error, so this journey would otherwise pass over a broken card.`);
}

/**
 * Waits until the page holds a current copy of every owner's records it follows, within the page's default timeout. A
 * page that has just loaded sends those syncs after its feed connects, so a check that no sync is sent starts after
 * this (#1919). An expired wait says the main region's `data-feed`, `data-copies` and `data-syncs` and how the page's
 * latest SDK requests stood (#2123).
 */
export async function copiesSynced(page: Page): Promise<void> {
  await watchCards(page);
  await waitForCopies(page);
  await noFailedCards(page);
}

/**
 * Waits for the feed to connect and then for the page's copies. Use it after a load or reload when the next check
 * reads something a card builds from records, such as a Home card's controls: the feed connects first and the copies
 * follow, so `feed(page, 'connected')` alone is early for those (#2123). A check of the unsynced state keeps `feed`.
 */
export async function recordsLoaded(page: Page): Promise<void> {
  await feed(page, 'connected');
  await copiesSynced(page);
}
