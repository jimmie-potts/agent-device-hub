// The run adapter of the runtime's scenario catalog (Hub #920, tier 2): the catalog's `Harness` over a disposable run.
// The scenario's parts are remote parts, each with its run-generated grant, connected to the run's SDK edge; the
// simulated devices, the run's controls, its log records and what its bus published come from the run's harness API.
// Time is real, unless the run is on virtual time (Hub #1710): then `now` is the run's virtual time and `wait` advances
// it through the harness API, and the parts run on a manual clock that moves with it. The catalog's reads are
// synchronous, so the adapter keeps a copy of the run's state, refreshed on every wait and after every action, and the
// harness API's flush makes that copy current. `disconnect` has the runtime's edge
// end the part's stream, and the same remote part reconnects on its own, as in the in-memory harness; its timers wait
// until the next wait, as the in-memory harness's wait until virtual time moves, so it stays away for the steps between.
// What it reports goes into a capture's proof, so a failure is named by its registry code, its type or the adapter's own
// fixed text, never by an exception's message (ADR 0012, "Safe errors"; Hub #954).
import {readFile} from 'node:fs/promises';
import {RETRYABLE, isErrorCode, type ErrorBody, type Message} from '@jimmie-potts/event-contracts/v2';
import {connectRemote, statusOf, traceFields, type CommandDraft, type Diagnostic, type Participant, type Scheduler} from '@jimmie-potts/sdk';
import {HEALTH_PATH, type LogRecord, type ModuleHealth, type RuntimeHealth} from '../src/index.js';
import {
  ROLES, StepFailure, bodyOf, failureOf, type DeviceStates, type Outcome, type Overtime, type GatewayAnswer, type GatewayCall, type Generational, type Harness, type HookPayload, type HookRun, type Role, type Seed,
  type Simulation,
} from '../tests/scenarios/framework.js';
import {
  GatewayClient, Reader, actionAnswerOf, actionCall, answerOf, follow, runHookScript, scenarioValidator, sourceOf, type ReaderMark,
} from '../tests/scenarios/parts.js';
import {manualClock} from '../tests/scenarios/virtual-time.js';
import {HARNESS_PATH, type ClockState, type HarnessState, type Publication} from './protocol.js';
import {partTokensOf, producerOf} from './seed.js';

/**
 * Where a run adapter finds the run: its runtime's URL, its harness endpoint and its data directory. `resyncWithinMs`
 * bounds how long a restart waits for the reader to come back (`RESYNC_WITHIN_MS` unless given).
 */
export type RunTarget = {
  url: string;
  harness: string;
  dataDir: string;
  seed: Seed;
  resyncWithinMs?: number;
  /** Overrides the monotonic clock and scheduler for virtual waits on real work, for adapter tests. */
  realWorkClock?: {now: () => number; scheduler: Scheduler};
};
export interface RunHarness extends Harness {
  /** Which clock the run is on (Hub #1710), which a capture's proof records. */
  readonly clock: 'virtual' | 'real';
  /** What went wrong outside the steps: messages that break profile 2.0, and errors a part reported. */
  problems(): readonly string[];
  close(): Promise<void>;
}

/** A failure of the adapter's own, with fixed text from the code that raised it, which a step's detail keeps. */
export class RunFailure extends StepFailure {}

/**
 * How a step names a harness route's refusal: its status, then the registry body's code and detail where it has them.
 * The harness refuses with its own fixed text, such as a control the runtime did not confirm (Hub #1752), so the step's
 * failure names what was refused and why. A body without them, or one that is not JSON, leaves the status alone.
 */
export function harnessRefusal(route: string, status: number, body: unknown): string {
  const error = body !== null && typeof body === 'object' ? (body as {error?: unknown}).error : undefined;
  const fields = error !== null && typeof error === 'object' ? error as Record<string, unknown> : {};
  const named = [fields.code, fields.detail].filter((field): field is string => typeof field === 'string' && field !== '');
  return `${route} answered ${status}${named.length === 0 ? '' : `: ${named.join(' ')}`}`;
}

/**
 * How the adapter names a failure in a step's answer or its problems, which the proof keeps: as a step does, by its own
 * fixed text, an SDK refusal's registry code or the exception's type, never by the exception's text.
 */
export {failureOf};

/** How long a remote part whose stream was lost waits before it reconnects. */
const RECONNECT_MS = 50;
/** How long the supervisor holds the runtime stopped while a hook runs against it (Hub #926). */
const STOPPED_HOLD_MS = 4000;
/**
 * How long a restart waits for the reader to be back in sync (Hub #1697). The reader's reconnect backoff is at most 5 s
 * between attempts, so this leaves room for a slow start and the resync after it.
 */
export const RESYNC_WITHIN_MS = 15_000;
/**
 * How long, in real time, a wait for real work holds before it fails, naming what is missing (Hub #1711): the reader's
 * resync after its stream's return, what the run published reaching the reader, and the real work an expectation's
 * overtime waits for. The same bound as a restart's.
 */
export const REAL_WORK_WITHIN_MS = RESYNC_WITHIN_MS;
/** How often a wait for real work looks again when nothing woke it sooner. */
const RESYNC_POLL_MS = 25;
const sleep = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms); });

/** Real timers, which a remote part's scheduler uses on the real clock. */
const timers: Scheduler = {after: (delayMs, callback) => {
  const timer = setTimeout(callback, delayMs);
  return () => { clearTimeout(timer); };
}};

/**
 * A remote part's scheduler on real timers, or on the parts' manual clock in a run on virtual time, which the adapter
 * can hold: a callback scheduled while it is held, such as the reconnect after a dropped stream, starts its delay only
 * once it is released.
 */
class HeldScheduler implements Scheduler {
  #held = false;
  readonly #waiting = new Set<{delayMs: number; callback: () => void; cancel?: () => void}>();
  readonly #base: Scheduler;

  constructor(base: Scheduler) {
    this.#base = base;
  }

  after(delayMs: number, callback: () => void): () => void {
    if (!this.#held) return this.#base.after(delayMs, callback);
    const entry: {delayMs: number; callback: () => void; cancel?: () => void} = {delayMs, callback};
    this.#waiting.add(entry);
    return () => { if (!this.#waiting.delete(entry)) entry.cancel?.(); };
  }

  hold(): void {
    this.#held = true;
  }

  release(): void {
    this.#held = false;
    for (const entry of [...this.#waiting]) {
      this.#waiting.delete(entry);
      entry.cancel = this.#base.after(entry.delayMs, entry.callback);
    }
  }
}

/** The parts' run-generated tokens, by role, and the agent hooks' producer token (Hub #926). */
export type PartTokens = Record<Role, string> & {producer: string};
/** The parts' run-generated tokens from the run's private token file. They are never printed. */
export async function readPartTokens(dataDir: string): Promise<PartTokens> {
  return JSON.parse(await readFile(partTokensOf(dataDir), 'utf8')) as PartTokens;
}

/** The parts' tokens by source. They are never printed. */
export async function readGrants(dataDir: string): Promise<Map<string, string>> {
  const tokens = await readPartTokens(dataDir);
  return new Map(ROLES.map(role => [sourceOf(role), tokens[role]]));
}

type Part = {role: Role; participant: Participant | undefined; closed: boolean; scheduler: HeldScheduler};

/**
 * A run on virtual time, as the adapter follows it (Hub #1710). The parts' manual clock is the adapter's own time; the
 * run's time trails it by `owed`, which a wait adds while no timer is due and nothing is in flight anywhere, and which is
 * sent to the run before anything else reaches it. `runNext` is when the run's next timer is due, and `quiet` whether
 * the last advance found nothing in flight and changed nothing the adapter can read.
 */
type Virtual = {clock: ReturnType<typeof manualClock>; owed: number; runNext: number | undefined; quiet: boolean; busy: boolean};

type PendingWork = () => readonly string[];
type CompletedAnswer = Readonly<{text: string; traceId: string | undefined}>;
type Answer = {text: string} & (
  {trace: 'sdk'; traceId: string | undefined} | {trace: 'refusal'; traceId: string} | {trace: 'admission' | 'lost' | 'none'}
);
type ActionIdentity = {role: Role; requestId: string; key: string};
type PendingAnswer = ActionIdentity & {
  label: string; admission: 'command.queued' | 'runtime.command.admitted' | undefined;
  logsFrom: number; publishedFrom: number; ambiguous: boolean;
  admittedTrace?: string;
  completed?: CompletedAnswer;
};

/** The tracker's request IDs are global. Check the outgoing generic call without inferring its authority or route. */
function gatewayRequestIds(url: URL, payload: string | Uint8Array | undefined): Set<string> {
  const ids = new Set(url.searchParams.getAll('requestId'));
  if (payload === undefined) return ids;
  const remaining: unknown[] = [];
  try {
    remaining.push(JSON.parse(typeof payload === 'string' ? payload : new TextDecoder().decode(payload)));
  } catch {
    return ids;
  }
  while (remaining.length > 0) {
    const value = remaining.pop();
    if (typeof value !== 'object' || value === null) continue;
    for (const [key, field] of Object.entries(value)) {
      if (key === 'requestId' && typeof field === 'string') ids.add(field);
      else if (typeof field === 'object' && field !== null) remaining.push(field);
    }
  }
  return ids;
}

function dispatchAnswer(response: GatewayAnswer): Answer {
  const text = actionAnswerOf(response);
  if (response.status === 200) return {text, trace: 'admission'};
  const refusal = bodyOf<ErrorBody>(response)?.error;
  if (refusal === undefined || !isErrorCode(refusal.code) || RETRYABLE[refusal.code] !== refusal.retryable
    || statusOf(refusal.code) !== response.status) {
    return {text, trace: 'none'};
  }
  // Gateway and tracker refusals before admission have no trace. A tracked duplicate can return an earlier SDK
  // refusal verbatim, so a trace in the HTTP body must still agree with fresh evidence of this attempt's admission.
  return typeof refusal.traceId !== 'string' ? {text, trace: 'none'} : {text, trace: 'refusal', traceId: refusal.traceId};
}

/** How many event-loop turns the adapter gives the parts' streams after each advance of the run, as the in-memory harness gives real I/O. */
const TURNS = 4;
const turns = async (): Promise<void> => {
  for (let turn = 0; turn < TURNS; turn += 1) await new Promise(resolve => { setImmediate(resolve); });
};
class Run implements RunHarness {
  readonly tier = 'run';
  readonly transport = 'remote';
  readonly reader: Reader;
  readonly #target: RunTarget;
  readonly #grants: Map<string, string>;
  /** The parts, which `open` creates once it knows the run's clock. */
  #parts: ReadonlyMap<Role, Part>;
  readonly #validator = scenarioValidator();
  readonly #answers = new Map<string, string>();
  readonly #problems: string[] = [];
  /** Parts whose stream was dropped; their timers wait until the next wait. */
  readonly #held: Part[] = [];
  /** The runtime's origin: the run's URL names its health page. */
  readonly #origin: string;
  /** The run's state, which `open` reads before any step: until then, the fixture modules' devices only, as they start. */
  #state: HarnessState = {
    generation: 0, devices: {
      lamp: {power: {}, indicator: 'idle', held: false, calls: []}, chime: {rings: []}, sign: {online: false, shown: {}, attempts: 0, refused: 0},
    },
    logs: [], published: [],
  };
  /** Actions run one after another in the order the scenario calls them. */
  #actions: Promise<unknown> = Promise.resolve();
  /** Refreshes run one after another, so two never append the same records. */
  #refreshing: Promise<boolean> = Promise.resolve(false);
  /** The run's virtual time, or undefined on the real clock, which `open` learns from the harness API. */
  #virtual: Virtual | undefined;
  /** Calls and action answers that the scenario cannot read yet, keyed per operation. */
  readonly #calls = new Set<object>();
  readonly #pendingAnswers = new Set<PendingAnswer>();
  readonly #gatewayActions = new Set<Set<string>>();
  readonly #uncertainActionIds = new Set<string>();
  readonly #directRequests = new Set<ActionIdentity>();
  /** On virtual time, the parts whose stream is lost until they reconnect, which they do over real I/O. */
  readonly #away = new Map<Role, object>();
  /**
   * Where the reader stood when its stream was lost, until it is back in sync (Hub #1711): set by `disconnect`, and on
   * virtual time when the remote client reports the loss, as after a crash. A wait does not end between its stream's
   * return and its copies' resync, which is real I/O.
   */
  #readerLost: ReaderMark | undefined;
  /** First unchecked publication. */
  #watchedFrom = 0;
  readonly #realWorkClock: NonNullable<RunTarget['realWorkClock']>;
  /** What waits for real work to change: a call's answer, a part's stream, or anything the reader heard. */
  readonly #wakers = new Set<() => void>();

  readonly #client: GatewayClient;

  constructor(target: RunTarget, tokens: PartTokens) {
    this.#target = target;
    this.#realWorkClock = target.realWorkClock ?? {now: () => performance.now(), scheduler: timers};
    this.#grants = new Map(ROLES.map(role => [sourceOf(role), tokens[role]]));
    this.#origin = new URL(target.url).origin;
    this.#client = new GatewayClient(() => this.#origin, tokens, tokens.producer);
    this.reader = new Reader(target.seed.follows);
    this.reader.onChange = () => { this.#wake(); };
    this.#parts = new Map();
  }

  async open(): Promise<void> {
    const clock = await fetch(new URL(`${HARNESS_PATH}/clock`, this.#target.harness));
    if (clock.status === 200) {
      const state = await clock.json() as ClockState;
      this.#virtual = {clock: manualClock(state.nowMs), owed: 0, runNext: state.nextDueMs ?? undefined, quiet: false, busy: state.busy};
    } else {
      await clock.body?.cancel();
      if (clock.status !== 409) throw new RunFailure(`clock answered ${clock.status}`);
    }
    const base = this.#virtual?.clock.scheduler ?? timers;
    this.#parts = new Map(ROLES.map(role => [role, {role, participant: undefined, closed: false, scheduler: new HeldScheduler(base)}]));
    await this.#refresh();
    for (const part of this.#parts.values()) await this.#connect(part);
    if (this.#virtual !== undefined) await this.#refresh();
  }

  /** Which clock the run is on, which a capture's proof records. */
  get clock(): 'virtual' | 'real' {
    return this.#virtual === undefined ? 'real' : 'virtual';
  }

  now(): number {
    return this.#virtual?.clock.now() ?? Date.now();
  }

  generation(): number {
    return this.#state.generation;
  }

  sdk(role: Role): Participant {
    const participant = this.#connected(role);
    return this.#virtual === undefined ? participant : this.#caughtUp(role, participant);
  }

  #connected(role: Role): Participant {
    const {participant} = this.#part(role);
    if (participant === undefined) throw new RunFailure(`the ${role} is not connected`);
    return participant;
  }

  send(role: Role, label: string, {key, draft}: {key: string; draft: CommandDraft<object>}, options: {timeoutMs: number; requestId: string}): Promise<string> {
    const pending = this.#startAnswer(role, label, options.requestId, key);
    // The request starts in its turn among the actions; its answer may come long after the next action began.
    const started = this.#act(() => Promise.resolve({request: this.#connected(role).request(key, draft, options)}));
    return started.then(({request}) => request).then(result => {
      const traceId = result.status === 'accepted' ? traceFields(result.reply)?.traceId : result.error.error.traceId;
      return this.#finishAnswer(pending, {text: answerOf(result), trace: 'sdk', traceId});
    }, (error: unknown) => this.#finishAnswer(pending, {text: `threw ${failureOf(error)}`, trace: 'none'}));
  }

  dispatch(role: Role, label: string, command: {key: string; draft: CommandDraft<object>}, requestId: string): Promise<string> {
    const call = actionCall(role, command, requestId);
    const admission = command.key.startsWith('bunny.cmd.inbox-handle.') ? 'runtime.command.admitted' : 'command.queued';
    const pending = this.#startAnswer(role, label, requestId, command.key, admission);
    // The action starts in its turn among the actions; its answer may come long after the next action began. An HTTP
    // call whose connection a crash ended is `lost`: its fate is the tracker's to know.
    const started = this.#act(() => Promise.resolve({answer: this.#client.call(call)}));
    return started.then(({answer}) => answer).then(dispatchAnswer, (): Answer => ({text: 'lost', trace: 'lost'}))
      .then(answer => this.#finishAnswer(pending, answer));
  }

  async #finishAnswer(pending: PendingAnswer, answer: Answer): Promise<string> {
    try {
      // Refresh before exposing the answer, and resolve its trace here while this attempt is still pending.
      await this.#refresh();
      const completed: CompletedAnswer = {text: answer.text, traceId: this.#answerTrace(pending, answer)};
      pending.completed = completed;
      this.#answers.set(pending.label, completed.text);
      return completed.text;
    } finally {
      if (pending.admission !== undefined && (answer.trace === 'lost' || pending.completed === undefined)) {
        this.#uncertainActionIds.add(pending.requestId);
      }
      this.#pendingAnswers.delete(pending);
      this.#wake();
    }
  }

  #answerTrace(pending: PendingAnswer, answer: Answer): string | undefined {
    if (answer.trace === 'sdk') return answer.traceId;
    if (answer.trace === 'none') return undefined;
    const admission = pending.admittedTrace ?? this.#admissionTrace(pending);
    return answer.trace === 'refusal' && answer.traceId !== admission ? undefined : admission;
  }

  #startAnswer(role: Role, label: string, requestId: string, key: string, admission?: PendingAnswer['admission']): PendingAnswer {
    this.#answers.set(label, 'pending');
    const pending = {label, role, requestId, key, admission, logsFrom: this.#state.logs.length, publishedFrom: this.#state.published.length,
      ambiguous: this.#uncertainActionIds.has(requestId) || [...this.#gatewayActions].some(ids => ids.has(requestId))};
    for (const answer of this.#pendingAnswers) {
      if (!this.#sharesAdmission(answer, pending)) continue;
      answer.ambiguous = true;
      pending.ambiguous = true;
    }
    if (admission === 'runtime.command.admitted' && [...this.#directRequests].some(request => this.#sharesAdmission(pending, request))) {
      pending.ambiguous = true;
    }
    this.#pendingAnswers.add(pending);
    return pending;
  }

  #sharesAdmission(answer: ActionIdentity, other: ActionIdentity): boolean {
    return answer.role === other.role && answer.requestId === other.requestId && answer.key === other.key;
  }

  answer(label: string): string {
    return this.#answers.get(label) ?? 'unsent';
  }

  devices(): DeviceStates {
    return this.#state.devices;
  }

  simulate(simulation: Simulation): Promise<void> {
    return this.#act(() => this.#post('simulate', simulation));
  }

  async health(): Promise<readonly ModuleHealth[]> {
    await this.#actions;
    await this.#catchUp();
    const response = await fetch(new URL(HEALTH_PATH, this.#origin));
    if (!response.ok) throw new RunFailure(`health answered ${response.status}`);
    return (await response.json() as RuntimeHealth).modules;
  }

  logs(): readonly Generational<{record: LogRecord}>[] {
    return this.#state.logs;
  }

  published(): readonly Generational<{message: Message}>[] {
    return this.#state.published;
  }

  async wait(ms: number): Promise<void> {
    await this.#actions;
    for (const part of this.#held.splice(0)) part.scheduler.release();
    if (this.#virtual !== undefined) await this.#advance(this.#virtual, ms);
    else {
      await sleep(ms);
      await this.#refresh();
    }
    await this.#readerBack();
    await this.#delivered();
  }

  /** The runtime's edge ends the part's stream; the same remote part reconnects once the next wait releases its timers. */
  disconnect(role: Role): Promise<void> {
    return this.#act(async () => {
      await this.#refresh();
      const part = this.#part(role);
      if (role === 'reader' && part.participant !== undefined) {
        this.#readerLost ??= this.reader.mark();
      }
      part.scheduler.hold();
      this.#held.push(part);
      await this.#post('disconnect', {source: sourceOf(role)});
    });
  }

  closePart(role: Role): Promise<void> {
    return this.#act(async () => {
      const part = this.#part(role);
      part.closed = true;
      await this.#retire(part);
    });
  }

  armCrash(): void {
    void this.#act(() => this.#post('arm-crash'));
  }

  loseAcknowledgment(): void {
    void this.#act(() => this.#post('lose-acknowledgment'));
  }

  /**
   * Restarts the runtime and resolves once the reader is back in sync with the new one (Hub #1697): its stream open
   * again, its subscriptions registered again and each copy caught up. Otherwise a next restart could stop the runtime
   * while the reader is still coming back, and a copy whose resync that refuses stops for good.
   */
  async restart(): Promise<void> {
    const mark = await this.#act(async () => {
      const before = this.#readerMark();
      await this.#post('restart');
      return before;
    });
    // The restart ended the browser's session with the runtime that opened it.
    this.#client.forget();
    await this.#refresh();
    await this.#resynced(mark);
  }

  async gateway(call: GatewayCall): Promise<GatewayAnswer> {
    await this.#actions;
    await this.#catchUp();
    let competing: Set<string> | undefined;
    const response = this.#client.call(call, (url, payload) => {
      if (call.method === 'GET') return;
      const ids = gatewayRequestIds(url, payload);
      if (ids.size === 0) return;
      competing = ids;
      this.#gatewayActions.add(ids);
      for (const answer of this.#pendingAnswers) {
        if (ids.has(answer.requestId)) answer.ambiguous = true;
      }
    });
    return this.#tracked(response.then(async answer => {
      // What the call made the runtime log or publish is in the copy before the scenario reads it.
      await this.#refresh();
      return answer;
    }).catch((error: unknown) => {
      for (const id of competing ?? []) this.#uncertainActionIds.add(id);
      throw error;
    }).finally(() => {
      if (competing !== undefined) this.#gatewayActions.delete(competing);
    }));
  }

  /**
   * Runs the hook script against the run's runtime, with the producer file the supervisor wrote. While it runs
   * `stopped`, the supervisor holds the runtime stopped: the adapter asks for a restart that waits before it starts the
   * runtime again, and runs the hook once the runtime's port refuses connections. On virtual time the restart's hold
   * passes at once, so the restart also waits for the adapter's release, which it sends once the hook has run (Hub #1711).
   */
  async hook(payload: HookPayload, {runtime = 'running'}: {runtime?: 'running' | 'stopped'} = {}): Promise<HookRun> {
    await this.#actions;
    await this.#catchUp();
    const producer = producerOf(this.#target.dataDir);
    const v = this.#virtual;
    if (runtime === 'running') {
      const ran = await runHookScript(producer, payload, v?.clock.now());
      await this.#refresh();
      return ran;
    }
    const restarted = this.#post('restart', {holdMs: STOPPED_HOLD_MS, ...(v === undefined ? {} : {untilReleased: true})});
    // Until the restart's answer, the run's refresh would wait on the stopped runtime; a failed restart fails the hook.
    restarted.catch(() => {});
    const deadline = Date.now() + STOPPED_HOLD_MS;
    while (await fetch(new URL(HEALTH_PATH, this.#origin)).then(() => true, () => false)) {
      if (Date.now() > deadline) throw new RunFailure('the runtime did not stop');
      await sleep(25);
    }
    let ran: HookRun;
    try {
      ran = await runHookScript(producer, payload, v?.clock.now());
    } finally {
      if (v !== undefined) await this.#post('release');
    }
    await restarted;
    // On virtual time the hold moved the run's time on; the parts' clock follows it, which fires their timers due by then.
    if (v !== undefined) await this.#followRun(v);
    // The restart ended the browser's session with the runtime that opened it.
    this.#client.forget();
    await this.#refresh();
    return ran;
  }

  /**
   * On virtual time, an expectation past its bound (Hub #1711): the run's time stands still while real work the parts
   * wait on is in flight, which the run's time does not bound, and the check looks again whenever some of it ends. Past
   * `REAL_WORK_WITHIN_MS` of real time it names what is still in flight. On the real clock the bound was real already.
   */
  overtime(): Overtime | undefined {
    const v = this.#virtual;
    if (v === undefined) return undefined;
    return {run: check => this.#overtime(v, check)};
  }

  async #overtime(v: Virtual, check: () => Promise<Outcome>): Promise<Outcome> {
    const deadline = this.#realWorkClock.now() + REAL_WORK_WITHIN_MS;
    let failure: string | undefined, stage = '';
    let pending: readonly PendingWork[] = [];
    const expired = (): string => {
      const names = pending.flatMap(work => work());
      if (stage !== '') names.unshift(stage);
      const detail = names.length === 0 ? '' : `: ${names.join('; ')}`;
      return `${failure === undefined ? '' : `${failure}; `}still in flight after ${REAL_WORK_WITHIN_MS} ms of real time past the bound${detail}`;
    };

    try {
      return await this.#within(deadline, expired, async signal => {
        const settle = async (): Promise<void> => {
          stage = "the run's clock catch-up";
          await this.#catchUp(signal);
          stage = "the run's zero advance";
          await this.#advanceRun(v, 0, signal);
          stage = "the run's state refresh";
          await this.#refresh(signal);
          await this.#refreshReturnedReader(signal);
        };
        // The first bound check needs fresh child evidence even when no virtual wait preceded it.
        await settle();
        pending = this.#pendingWork(v);
        for (;;) {
          signal.throwIfAborted();
          if (this.#realWorkClock.now() >= deadline) return expired();
          stage = 'the expectation check';
          const result = await check();
          signal.throwIfAborted();
          if (this.#realWorkClock.now() >= deadline) return expired();
          if (result === true) return result;
          failure = result;
          if (pending.length === 0) return failure;
          for (;;) {
            await settle();
            stage = '';
            const remaining = pending.filter(work => work().length > 0);
            if (remaining.length < pending.length) {
              // A completion can justify one recheck. Work started by a predicate is never added.
              pending = remaining;
              break;
            }
            await this.#change(signal);
          }
        }
      });
    } catch (error) {
      return `${failure === undefined ? '' : `${failure}; `}the overtime failed: ${failureOf(error)}`;
    }
  }

  /** Races the checks and settles against the one overtime deadline. */
  async #within<T>(deadline: number, expired: () => string, work: (signal: AbortSignal) => Promise<T>): Promise<T | string> {
    const remaining = deadline - this.#realWorkClock.now();
    if (remaining <= 0) return expired();
    const controller = new AbortController();
    let cancel = (): void => {};
    const limit = new Promise<string>(resolve => {
      cancel = this.#realWorkClock.scheduler.after(Math.ceil(remaining), () => {
        resolve(expired());
        controller.abort();
      });
    });
    try {
      return await Promise.race([limit, work(controller.signal)]);
    } finally {
      cancel();
    }
  }

  problems(): readonly string[] {
    return this.#problems;
  }

  async close(): Promise<void> {
    await this.#actions.catch(() => {});
    for (const part of this.#parts.values()) {
      part.closed = true;
      part.scheduler.release();
      await this.#retire(part);
    }
  }

  #act<T>(action: () => Promise<T>): Promise<T> {
    const done = this.#actions.then(async () => {
      await this.#catchUp();
      return action();
    });
    this.#actions = done.catch((error: unknown) => { this.#problems.push(`an action failed: ${failureOf(error)}`); });
    return done;
  }

  async #post(route: string, body: object = {}): Promise<void> {
    const response = await fetch(new URL(`${HARNESS_PATH}/${route}`, this.#target.harness), {
      method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body),
    });
    if (response.ok) return;
    throw new RunFailure(harnessRefusal(route, response.status, await response.json().catch(() => undefined)));
  }

  /**
   * Brings the copy of the run's state up to date: the harness flushes the runtime before it answers. Resolves with
   * whether anything the scenario can read changed.
   */
  #refresh(signal?: AbortSignal): Promise<boolean> {
    const refreshed = this.#refreshing.then(() => this.#fetchState(signal));
    this.#refreshing = refreshed.catch(() => false);
    return refreshed;
  }

  /**
   * Lets `ms` of virtual time pass (Hub #1710), split at the parts' own timers, which fire once the run has reached
   * them. A piece in which no timer of the run or the parts is due, after an advance that found nothing in flight and
   * changed nothing, and with no call waiting for its answer, passes without a call to the run: it is owed, and sent with
   * the next advance or before anything else reaches the run. Every other piece is one advance, then a few turns of the
   * event loop for the parts' streams, then a refresh.
   */
  async #advance(v: Virtual, ms: number, local = true): Promise<void> {
    const target = v.clock.now() + ms;
    while (v.clock.now() < target) {
      if (local) await this.#readerBack();
      // A reconnect can start its resync between any two round trips. Keep pieces small while it is away.
      const until = this.#away.has('reader') && local ? Math.min(target, v.clock.now() + RESYNC_POLL_MS) : target;
      const due = v.clock.next();
      const end = due === undefined || due === Number.POSITIVE_INFINITY ? until : Number.isFinite(due) ? Math.max(v.clock.now(), Math.min(until, due)) : v.clock.now();
      const step = end - v.clock.now();
      const idle = local && v.quiet && this.#calls.size === 0 && this.#pendingAnswers.size === 0 && this.#away.size === 0 && (due === undefined || due > end) && (v.runNext === undefined || end < v.runNext);
      if (idle) {
        v.owed += step;
        v.clock.advance(step);
        continue;
      }
      await this.#advanceRun(v, v.owed + step);
      if (local && this.#readerLost !== undefined) {
        // The stream may have returned while the supervisor was answering this piece.
        await this.#readerBack();
      }
      v.clock.advance(step);
      await turns();
      const changed = await this.#refresh();
      // A part's timer that fired, such as a reconnect, starts work the run's answer could not see.
      v.quiet &&= !changed && (due === undefined || due > end);
    }
  }

  /** Moves the run's virtual time on by `ms` and takes what its answer says. Time the run did not reach stays owed. */
  async #advanceRun(v: Virtual, ms: number, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const before = v.clock.now() - v.owed;
    const response = await fetch(new URL(`${HARNESS_PATH}/clock/advance`, this.#target.harness), {
      method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({ms}), signal: signal ?? null,
    });
    if (!response.ok) throw new RunFailure(`clock/advance answered ${response.status}`);
    const state = await response.json() as ClockState;
    signal?.throwIfAborted();
    const reached = state.nowMs - before;
    v.owed = Math.max(0, v.owed + (ms - v.owed) - reached);
    v.runNext = state.nextDueMs ?? undefined;
    v.busy = state.busy;
    v.quiet = !state.busy && reached === ms;
  }

  /** Moves the parts' clock to the run's time after the run moved without the adapter, as a restart's hold moves it. */
  async #followRun(v: Virtual): Promise<void> {
    const response = await fetch(new URL(`${HARNESS_PATH}/clock`, this.#target.harness));
    if (!response.ok) throw new RunFailure(`clock answered ${response.status}`);
    const state = await response.json() as ClockState;
    const ahead = state.nowMs - (v.clock.now() - v.owed);
    if (ahead > 0) v.clock.advance(ahead);
    v.runNext = state.nextDueMs ?? undefined;
    v.busy = state.busy;
    v.quiet = false;
  }

  /** On virtual time, sends the run the time it is owed, so that what reaches it next happens at the adapter's time. */
  async #catchUp(signal?: AbortSignal): Promise<void> {
    const v = this.#virtual;
    if (v === undefined) return;
    while (v.owed > 0) await this.#advanceRun(v, v.owed, signal);
    // What reaches the run next may change it without a timer.
    v.quiet = false;
  }

  /** Counts `call` as waiting for its answer until it settles, so that no wait passes without the run meanwhile. */
  #tracked<T>(call: Promise<T>): Promise<T> {
    const pending = {};
    this.#calls.add(pending);
    if (this.#virtual !== undefined) this.#virtual.quiet = false;
    return call.finally(() => {
      this.#calls.delete(pending);
      if (this.#virtual !== undefined) this.#virtual.quiet = false;
      this.#wake();
    });
  }

  /** Each part's wrapper, so that on virtual time `sdk` answers the same object for the same part, as on the real clock. */
  readonly #wrapped = new WeakMap<Participant, Participant>();

  /** On virtual time, a part's calls first send the run any time it is owed. */
  #caughtUp(role: Role, participant: Participant): Participant {
    const known = this.#wrapped.get(participant);
    if (known !== undefined) return known;
    const wrapped = new Proxy(participant, {get: (target, property) => {
      const value: unknown = Reflect.get(target, property);
      if (typeof value !== 'function') return value;
      return async (...args: unknown[]): Promise<unknown> => {
        await this.#catchUp();
        const invoke = () => Promise.resolve((value as (...args: unknown[]) => unknown).apply(target, args));
        if (property === 'request' && typeof args[0] === 'string' && args[0].startsWith('bunny.cmd.inbox-handle.')) {
          const requestId = (args[2] as {requestId?: unknown} | undefined)?.requestId;
          if (typeof requestId === 'string') return this.#tracked(this.#directRequest({role, key: args[0], requestId}, invoke));
        }
        return this.#tracked(invoke());
      };
    }});
    this.#wrapped.set(participant, wrapped);
    return wrapped;
  }

  /** A raw inbox command can emit the same SDK admission evidence as the direct inbox gateway route. */
  async #directRequest(request: ActionIdentity, invoke: () => Promise<unknown>): Promise<unknown> {
    this.#directRequests.add(request);
    for (const answer of this.#pendingAnswers) {
      if (answer.admission === 'runtime.command.admitted' && this.#sharesAdmission(answer, request)) answer.ambiguous = true;
    }
    try {
      const answer = await invoke();
      await this.#refresh();
      return answer;
    } catch (error) {
      this.#uncertainActionIds.add(request.requestId);
      throw error;
    } finally {
      this.#directRequests.delete(request);
    }
  }

  async #fetchState(signal?: AbortSignal): Promise<boolean> {
    signal?.throwIfAborted();
    const url = new URL(`${HARNESS_PATH}/state`, this.#target.harness);
    url.searchParams.set('logs', String(this.#state.logs.length));
    url.searchParams.set('published', String(this.#state.published.length));
    const response = await fetch(url, {signal: signal ?? null});
    if (!response.ok) throw new RunFailure(`state answered ${response.status}`);
    const state = await response.json() as HarnessState;
    signal?.throwIfAborted();
    for (const {message} of state.published) this.#check(message, 'a published message');
    // Only the devices of the scenario's own modules count: another simulated device may report a reading of its own,
    // such as a sensor clock, at every refresh.
    const changed = state.logs.length > 0 || state.published.length > 0 || state.generation !== this.#state.generation
      || this.#seeded(state.devices) !== this.#seeded(this.#state.devices);
    this.#state = {...state, logs: [...this.#state.logs, ...state.logs], published: [...this.#state.published, ...state.published]};
    if (changed) this.#wake();
    return changed;
  }

  /** The states of the devices of the scenario's own modules, as one text to compare. */
  #seeded(devices: DeviceStates): string {
    const modules: readonly string[] = this.#target.seed.modules;
    return JSON.stringify(Object.entries(devices).filter(([name]) => modules.includes(name)));
  }

  async #connect(part: Part): Promise<void> {
    if (part.closed) return;
    const source = sourceOf(part.role);
    const token = this.#grants.get(source);
    if (token === undefined) throw new RunFailure(`the run has no grant for ${source}`);
    part.participant = await connectRemote({
      url: this.#origin, source, token, reconnectDelayMs: RECONNECT_MS, scheduler: part.scheduler,
      // On virtual time the parts stamp their messages and judge expiry on the adapter's virtual time.
      ...(this.#virtual === undefined ? {} : {now: this.#virtual.clock.now, onDiagnostic: (diagnostic: Diagnostic) => { this.#heard(part.role, diagnostic); }}),
      onError: (error, scope) => {
        // While a runtime restarts, a remote part's reconnects meet a closed port or an edge still starting.
        if (scope.pattern !== 'stream') this.#problems.push(`${scope.source} on ${scope.pattern}: ${failureOf(error)}`);
      },
    });
    if (part.role === 'reader') {
      await follow(part.participant, this.reader, this.#target.seed.follows, {
        check: (message, where) => { this.#check(message, where); }, problem: text => { this.#problems.push(text); },
      });
    }
  }

  /** On virtual time, follows whether a part's stream is lost, so that no wait passes while it reconnects. */
  #heard(role: Role, {event}: Diagnostic): void {
    if (event === 'remote.disconnected') this.#away.set(role, {});
    if (event === 'remote.disconnected' && role === 'reader') this.#readerLost = this.reader.mark();
    if (event === 'remote.reconnected') this.#away.delete(role);
    if (this.#virtual !== undefined) this.#virtual.quiet = false;
    if (event === 'remote.disconnected' || event === 'remote.reconnected') this.#wake();
  }

  async #retire(part: Part): Promise<void> {
    const {participant} = part;
    part.participant = undefined;
    this.#away.delete(part.role);
    if (part.role === 'reader') {
      this.reader.copies = [];
      this.#readerLost = undefined;
    }
    await participant?.close();
  }

  /**
   * Where the reader stands before a restart, or undefined when a restart has no reader to wait for: one that the
   * scenario disconnected comes back at its next wait, as `disconnect` says, and a closed one never does.
   *
   * Precondition: the reader is in sync when the restart is asked for. A reader still coming back from an earlier loss,
   * such as a crash or a disconnect that a wait released, would hear that loss's gap notice and resync after this mark,
   * and they would end the wait although it lost its stream again. Every scenario checks the reader's resync after such
   * a loss before it restarts, and each restart here waits for its own. Telling the two apart needs the remote client's
   * connection events, a wider change than #1697 needs.
   */
  #readerMark(): ReaderMark | undefined {
    const part = this.#part('reader');
    if (part.closed || part.participant === undefined || this.#held.includes(part)) return undefined;
    return this.reader.mark();
  }

  /**
   * Once the reader's lost stream is back, waits until every copy has synced again, within `RESYNC_WITHIN_MS` of real
   * time: the resync is real I/O, which neither the run's time nor a real sleep of the wait's length bounds (Hub #1711).
   * While its stream is still away it returns at once, since the reconnect may need the parts' time, which the next wait
   * moves. Past the bound it names what did not come back.
   */
  async #readerBack(): Promise<void> {
    const mark = this.#readerLost;
    if (mark === undefined || this.reader.gaps() <= mark.gaps || this.#away.has('reader')) return;
    await this.#until(() => this.#away.has('reader') ? [] : this.reader.behind(mark),
      missing => `the reader did not resync within ${REAL_WORK_WITHIN_MS} ms of its stream's return: ${missing.join('; ')}`);
    await this.#refreshReturnedReader();
  }

  async #refreshReturnedReader(signal?: AbortSignal): Promise<void> {
    const mark = this.#readerLost;
    if (mark === undefined || this.#away.has('reader') || this.reader.behind(mark).length > 0) return;
    // A state response from before subscriptions returned cannot attest to delivery on this stream.
    this.#readerLost = undefined;
    if (this.#virtual !== undefined) await this.#refresh(signal);
  }

  /**
   * On virtual time, the publications eligible for delivery on the reader's current stream. The fixture records
   * eligibility at publication, so a state refresh cannot discard a live frame that is still on its way.
   */
  #undelivered(): string[] {
    const published = this.#state.published;
    if (!this.#watchingReader()) return [];
    const missing = this.#missingDeliveries(published.slice(this.#watchedFrom));
    if (missing.length === 0) this.#watchedFrom = published.length;
    return missing;
  }

  #watchingReader(): boolean {
    const part = this.#part('reader');
    return this.#virtual !== undefined && this.#state.readerStream !== undefined && !part.closed
      && part.participant !== undefined && !this.#away.has('reader') && !this.#held.includes(part);
  }

  #missingDeliveries(publications: readonly Publication[]): string[] {
    if (!this.#watchingReader()) return [];
    const {generation, readerStream} = this.#state;
    const eligible = publications.flatMap(item =>
      item.generation === generation && item.readerStream === readerStream ? [item.message] : []);
    return this.reader.undelivered(eligible);
  }

  /** Waits until the reader has received what the run published, within `REAL_WORK_WITHIN_MS` of real time (Hub #1711). */
  #delivered(): Promise<void> {
    return this.#until(() => this.#undelivered(), missing =>
      `the reader did not receive within ${REAL_WORK_WITHIN_MS} ms what the run published: ${missing.join('; ')}`);
  }

  /** Captures only work already pending before the first check. Each closure checks that operation's own result. */
  #pendingWork(v: Virtual): PendingWork[] {
    const work: PendingWork[] = [];
    if (v.busy) work.push(() => v.busy ? ["the run's own work"] : []);
    for (const call of this.#calls) work.push(() => this.#calls.has(call) ? ['a call waiting for an answer'] : []);
    for (const answer of this.#pendingAnswers) {
      // Preserve admission evidence that was already unique before the predicate can start a duplicate.
      const admittedTrace = this.#admissionTrace(answer);
      if (admittedTrace !== undefined) answer.admittedTrace ??= admittedTrace;
      work.push(() => this.#answerWork(answer));
    }
    for (const [role, stream] of this.#away) {
      if (role !== 'reader' && !this.#held.some(part => part.role === role)) {
        work.push(() => this.#away.get(role) === stream ? [`the ${role}'s stream reconnecting`] : []);
      }
    }
    const mark = this.#readerLost;
    if (mark !== undefined && !this.#held.some(part => part.role === 'reader')) {
      work.push(() => {
        if (this.#part('reader').closed) return [];
        if (this.#away.has('reader')) return ["the reader's stream reconnecting"];
        return this.reader.behind(mark).map(missing => `the reader: ${missing}`);
      });
    }
    const published = this.#state.published.slice(this.#watchedFrom);
    if (this.#missingDeliveries(published).length > 0) work.push(() => this.#missingDeliveries(published));
    return work;
  }

  #answerWork(answer: PendingAnswer): string[] {
    if (this.#pendingAnswers.has(answer)) return [`the answer to ${answer.label}`];
    // The dispatcher's existing request record links its answer to the same trace as the resulting publications.
    // An SDK request can also give the trace in its reply or refusal.
    const trace = answer.completed?.traceId;
    if (trace === undefined) return [];
    return this.#missingDeliveries(this.#state.published.slice(answer.publishedFrom).filter(({message}) =>
      traceFields(message)?.traceId === trace));
  }

  #admissionTrace(answer: PendingAnswer): string | undefined {
    // An HTTP duplicate can share its request ID with the original operation. Only fresh, unambiguous admission
    // evidence can link this answer to new publications. Ordinary waits still check uncorrelated deliveries.
    if (answer.admission === undefined || answer.ambiguous) return undefined;
    const traces = new Set<string>();
    for (const {record} of this.#state.logs.slice(answer.logsFrom)) {
      if (record.event_name === answer.admission
        && record.attributes['bunny.request.id'] === answer.requestId
        && record.attributes['bunny.participant'] === sourceOf(answer.role)
        && record.attributes['bunny.routing.key'] === answer.key
        && record.trace_id !== undefined) traces.add(record.trace_id);
    }
    return traces.size === 1 ? traces.values().next().value : undefined;
  }

  /**
   * Waits until `missing` answers nothing, looking again whenever real work changes, within `REAL_WORK_WITHIN_MS` of real
   * time; past it, fails with `failure`'s fixed text, which names what is missing. Returns at once when nothing is.
   */
  async #until(missing: () => readonly string[], failure: (missing: readonly string[]) => string): Promise<void> {
    let deadline: number | undefined;
    for (;;) {
      const now = missing();
      if (now.length === 0) return;
      deadline ??= this.#realWorkClock.now() + REAL_WORK_WITHIN_MS;
      if (this.#realWorkClock.now() >= deadline) throw new RunFailure(failure(now));
      await this.#change();
    }
  }

  /** Resolves once real work changes, or after `RESYNC_POLL_MS` of real time when nothing said so sooner. */
  #change(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    return new Promise(resolve => {
      const done = (): void => {
        cancel();
        this.#wakers.delete(done);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const cancel = this.#realWorkClock.scheduler.after(RESYNC_POLL_MS, done);
      this.#wakers.add(done);
      signal?.addEventListener('abort', done, {once: true});
    });
  }

  #wake(): void {
    for (const done of [...this.#wakers]) done();
  }

  /** Waits until the reader has resynced since `mark`, within the run's bound; past it, names what did not come back. */
  async #resynced(mark: ReaderMark | undefined): Promise<void> {
    if (mark === undefined) return;
    const withinMs = this.#target.resyncWithinMs ?? RESYNC_WITHIN_MS;
    // On virtual time the reader's reconnect backoff runs on the parts' clock, so the run advances for up to the bound;
    // its reconnect is also real I/O, so the wait ends only once the bound has passed in real time too (Hub #1711).
    const v = this.#virtual;
    const deadline = this.now() + withinMs, realDeadline = Date.now() + withinMs;
    for (;;) {
      const missing = this.reader.behind(mark);
      if (missing.length === 0) return;
      // Once its stream is back, the reader's resync is real I/O whose deadlines run on the parts' clock, which moving
      // the run's time would run out under it: the run's time stands still until the resync or the real bound (Hub #1711).
      const still = this.now() >= deadline || this.reader.gapNotices > mark.gaps;
      if (still && Date.now() >= realDeadline) throw new RunFailure(`the reader did not resync within ${withinMs} ms of the restart: ${missing.join('; ')}`);
      if (v === undefined || still) await this.#change();
      // While the reader's stream is away, every piece reaches the run, so its reconnect over real I/O gets real time.
      else await this.#advance(v, RESYNC_POLL_MS, false);
    }
  }

  #part(role: Role): Part {
    const part = this.#parts.get(role);
    if (part === undefined) throw new RunFailure(`no part ${role}`);
    return part;
  }

  #check(message: unknown, where: string): void {
    const result = this.#validator.validate(message);
    if (!result.ok) this.#problems.push(`${where}: ${result.error.code} ${result.error.detail ?? ''}`);
  }
}

/** Connects the scenario's parts to a run, each with its grant, and syncs the reader's copies. */
export async function connectRun(target: RunTarget): Promise<RunHarness> {
  const run = new Run(target, await readPartTokens(target.dataDir));
  try {
    await run.open();
  } catch (error) {
    await run.close();
    throw error;
  }
  return run;
}
