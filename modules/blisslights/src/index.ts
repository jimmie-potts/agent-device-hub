import {changedPower, deadline, elapsed, isTimer, samePower, validPower} from './timers.js';
import {changeLibrary, type Look} from './effects.js';
import {shippedProjector, simulation, simulatedProjector} from './simulation.js';
export {simulatedProjector};
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {errorBody, type ErrorCode} from '@jimmie-potts/event-contracts/v2';
import type {CompletedOutcome, DeviceRecord} from '@jimmie-potts/event-contracts/v2/devices';
import {Outbox, fullDisk, Outcome, recordLog, type BunnyModule, type Cancel, type Command, type Keyed, type ModuleContext,
  type ModuleRegistration, type Reply, type StateDraft} from '@jimmie-potts/sdk';
import {timerControl, timerResult, timerState, timerWork, controlKey, effectControl, effectWork, intended, freshMs, helper, layerState, libraryControl, libraryState, levelControl, levelWork, lightingControl, lightingWork, owner, remember,
  resultKey, rotationOf, sameEffect, schema, settingsResult, settingsState, simulatedResult, simulatedState, target, workKey,
  type Control, type Edit, type Reading, type Report, type State, type Work} from './contract.js';
import {registerFamilies, schemas, validatorForModule} from './families.js';
import {serveWriter} from './link.js';
import {Rotation, type Projector} from './rotation.js';

type Config = {configurationRevision: number};
type Job = Work & {requestId: string; traceparent: string; started: number};
type Snapshot = {state: State; job: Job | null; last: CompletedOutcome | null};
const unknown = {status: 'unknown'} as const;
const unsupported = {supported: false} as const;
const workMs = 20_000;

function drafts({state, last}: Snapshot): StateDraft<Keyed>[] {
  const {id, revision, configurationRevision, generation, available, pending} = state;
  const device: DeviceRecord = {id, revision, configurationRevision, generation, kind: 'blisslights',
    availability: available ? 'available' : 'unavailable', pending: Number(pending),
    pendingKinds: pending ? ['blisslights-control'] : [],
    capabilities: {power: unsupported, brightness: unsupported, modes: unsupported, moments: unsupported,
      media: unsupported, scenes: unsupported, zones: unsupported, preview: unsupported},
    desired: {power: unknown, brightness: unknown, mode: unknown}, observed: unknown, externalControl: unknown,
    lastOutcome: last ? {status: 'known', outcome: last} : unknown, lastTransmission: unknown};
  return [
    {type: 'org.bunny.device.updated', subject: id, dataschema: 'https://bunny.invalid/events/device/2.1', data: device},
    {type: 'org.bunny.blisslights-state.updated', subject: id, dataschema: state.reading?.timers ? timerState : state.effects ? libraryState : state.reading?.powered !== undefined ? simulatedState : state.previous ? layerState : state.reading?.settings ? settingsState : schema('blisslights-state'), data: state},
  ];
}

class Owner {
  readonly #validator = validatorForModule();
  readonly #outbox: Outbox;
  readonly #db: DatabaseSync;
  #snapshot: Snapshot;
  #serial = Promise.resolve();
  #closed = false;
  #deadline?: Cancel;
  #age?: Cancel;

  private readonly simulation: Projector | undefined;
  constructor(private readonly context: ModuleContext<Config>, simulation?: Projector | 'shipped') {
    const db = this.#db = context.database();
    this.simulation = simulation === 'shipped' ? shippedProjector(db, () => context.clock.now()) : simulation;
    db.exec(`CREATE TABLE IF NOT EXISTS current_rotation(slot INTEGER PRIMARY KEY CHECK(slot=1), body TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS lighting_library(simulated INTEGER PRIMARY KEY, body TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY) STRICT`);
    const library = db.prepare('SELECT body FROM lighting_library WHERE simulated=?').get(Number(simulation !== undefined));
    const row = db.prepare('SELECT body FROM current_rotation').get();
    const old: Snapshot | undefined = row ? JSON.parse(String(row.body)) as Snapshot : undefined;
    if (!context.config) throw new Error('Missing Sky Lite configuration');
    const configurationRevision = context.config.configurationRevision;
    this.#snapshot = {job: old?.job ?? null, last: old?.last ?? null, state: {
      ...(library ? {effects: JSON.parse(String(library.body)) as Look[]} : {}),
      id: target, revision: old?.state.revision ?? 0, generation: {epoch: randomUUID(), sequence: 0},
      configurationRevision, observationRevision: 0, simulated: simulation !== undefined, available: false, uncertain: old?.state.uncertain ?? false,
      pending: Boolean(old?.job), reading: old?.state.configurationRevision === configurationRevision &&
        old.state.simulated === (simulation !== undefined) ? old.state.reading : null,
    }};
    this.#outbox = new Outbox({...context, database: db, validator: this.#validator});
  }

  #exclusive<T>(work: () => Promise<T>): Promise<T> {
    const task = this.#serial.then(work);
    this.#serial = task.then(() => {}, () => {
      this.#closed = true;
      recordLog(this.context.log, 'operation.failed', {'bunny.operation': 'storage', 'bunny.code': 'internal'});
    });
    return task;
  }

  async #save(next: Snapshot, parent?: Pick<Job, 'traceparent'>, outcome?: CompletedOutcome, library?: Look[]): Promise<void> {
    next.state.revision++;
    next.state.generation.sequence++;
    const options = parent ? {parent} : {};
    await this.#outbox.transaction(add => {
      if (library && outcome) {
        this.#db.prepare('INSERT INTO requests VALUES(?)').run(outcome.requestId);
        this.#db.prepare('INSERT OR REPLACE INTO lighting_library VALUES(?,?)').run(Number(next.state.simulated), JSON.stringify(library));
      }
      if (next.job && !this.#snapshot.job) this.#db.prepare('INSERT INTO requests VALUES(?)').run(next.job.requestId);
      this.#db.prepare('INSERT OR REPLACE INTO current_rotation VALUES(1,?)').run(JSON.stringify(next));
      for (const draft of drafts(next)) {
        const family = draft.type === 'org.bunny.device.updated' ? 'device' : 'blisslights-state';
        add('bunny.state.' + family + '.' + target, {kind: 'state', ...draft}, options);
      }
      if (outcome) add('bunny.event.blisslights-control.' + target, {kind: 'outcome',
        type: 'org.bunny.blisslights.control.completed', subject: target, dataschema: schema('outcome'), data: outcome}, options);
    });
    this.#snapshot = next;
  }

  async start(): Promise<void> {
    const {sdk, clock} = this.context;
    const interrupted = this.#snapshot.job;
    if (interrupted) await this.#finish(interrupted.requestId, {code: 'uncertain-result'});
    else await this.#save(structuredClone(this.#snapshot));
    await this.#outbox.republish();
    await sdk.serveSync(['device', 'blisslights-state'], request => ({revision: this.#snapshot.state.revision,
      states: drafts(this.#snapshot).filter(draft => request.data.families.includes(
        draft.type === 'org.bunny.device.updated' ? 'device' : 'blisslights-state'))}));
    if (this.simulation) {
      await serveWriter(sdk, new Rotation(this.#db, this.simulation, 'simulation', () => clock.now()), () => clock.now());
    }
    await sdk.subscribe<Report>(resultKey, message => {
      if (message.source !== (this.#snapshot.state.simulated ? owner : helper) ||
          (message.dataschema !== schema('blisslights-result') && message.dataschema !== settingsResult && !(this.simulation && (message.dataschema === simulatedResult || message.dataschema === timerResult))) ||
          !this.#validator.validate(message).ok) return;
      const job = this.#snapshot.job;
      if (!job || job.traceparent.slice(3, 35) !== message.traceparent.slice(3, 35)) return;
      const {requestId, result} = message.data;
      if (!('error' in result) && ((result.settings && rotationOf(result.settings, result.powered) !== result.rotation) ||
          (result.resumable && result.rotation !== 'paused'))) return;
      return this.#finish(requestId, 'error' in result ? result.error : result);
    });
    await sdk.respond<Control>(controlKey, command => this.#exclusive(() => this.#accept(command))
      .catch((error: unknown) => errorBody(fullDisk(error) ? 'capacity' : 'internal')));
  }

  async #accept(command: Command<Control>): Promise<Reply> {
    if (command.source !== 'bunny/core') return errorBody('forbidden');
    if ((command.dataschema !== schema('blisslights-control') && command.dataschema !== lightingControl && command.dataschema !== effectControl && command.dataschema !== levelControl && command.dataschema !== libraryControl && command.dataschema !== timerControl) || !this.#validator.validate(command).ok) return errorBody('invalid-message');
    const {action, requestId, expectedGeneration, expectedConfigurationRevision} = command.data;
    const {state, job} = this.#snapshot;
    const now = this.context.clock.now();
    if (this.#closed || job) return errorBody('unavailable');
    if (!(Date.parse(command.expiresat ?? '') > now)) return errorBody('expired');
    if (this.#db.prepare('SELECT id FROM requests WHERE id=?').get(requestId)) return errorBody('duplicate-conflict');
    if (expectedConfigurationRevision !== state.configurationRevision || expectedGeneration.epoch !== state.generation.epoch ||
        expectedGeneration.sequence !== state.generation.sequence) return errorBody('revision-conflict');
    if (action === 'save-effect' || action === 'replace-effect' || action === 'delete-effect') {
      const effects = changeLibrary(state.effects ?? [], command.data);
      if (!effects) return errorBody('invalid-request');
      const next = structuredClone(this.#snapshot);
      next.state.effects = effects;
      // Storage and its outcome commit together. No device job, new reading or change to last transmission.
      try {
        await this.#save(next, command, {requestId, result: Outcome.succeeded, evidence: Outcome.observed}, effects);
      } catch (error) {
        // Outbox rejects only before commit. A clean rollback leaves the reading and expiry timer intact.
        if (!this.#db.isOpen || this.#db.isTransaction) throw error;
        const code = fullDisk(error) ? 'capacity' : 'internal';
        recordLog(this.context.log, 'operation.failed', {'bunny.operation': 'storage', 'bunny.code': code}, command);
        return errorBody(code);
      }
      recordLog(this.context.log, 'command.completed', {'bunny.device.id': target, 'bunny.request.id': requestId, 'bunny.outcome': Outcome.succeeded}, command);
      return {status: 'accepted'};
    }
    let work: Work;
    if (action !== 'refresh') {
      const {reading} = state;
      if (!state.available || !reading || state.uncertain || now < reading.observedAtMs ||
          now - reading.observedAtMs >= freshMs ||
          (reading.timers && (deadline(reading.timers) ?? Infinity) <= now)) return errorBody('unavailable');
      if (isTimer(command.data)) {
        if (!this.simulation?.simulatedPower || !reading.settings || !validPower(reading) ||
            !changedPower(reading, command.data, now)) return errorBody('invalid-state');
        const {powered, timers} = reading;
        const edit = command.data.action === 'set-limit' ? {action: command.data.action, enabled: command.data.enabled, minutes: command.data.minutes} :
          command.data.action === 'delay-on' ? {action: command.data.action, minutes: command.data.minutes} : {action: command.data.action};
        work = {...edit, expected: reading.settings, observedAtMs: reading.observedAtMs, expectedPower: {powered, timers}, effectiveAtMs: now};
      } else if (action === 'set-power') {
        if (!this.simulation || reading.powered === undefined || reading.powered === command.data.enabled)
          return errorBody('invalid-state');
        if (!reading.settings) return errorBody('invalid-state');
        work = {action, enabled: command.data.enabled, expected: reading.settings, observedAtMs: reading.observedAtMs};
      } else if (reading.powered === false) return errorBody('invalid-state');
      else if (action === 'apply' || action === 'set-breathing' || action === 'set-motor') {
        const edit: Edit = action === 'apply' ? {action, lighting: command.data.lighting} :
          action === 'set-motor' ? {action, motor: command.data.motor} : {action, enabled: command.data.enabled};
        if (!reading.settings || !intended(reading.settings, edit)) return errorBody('invalid-state');
        work = {...edit, expected: reading.settings, observedAtMs: reading.observedAtMs};
      } else if (action === 'pause' || action === 'resume') {
        if (action === 'pause' ? reading.rotation !== 'rotating' : reading.rotation !== 'paused' || !reading.resumable)
          return errorBody('invalid-state');
        work = {action};
      } else return errorBody('invalid-request');
    } else work = {action};
    const next = structuredClone(this.#snapshot);
    const current = next.job = {...work, requestId, started: now, traceparent: command.traceparent};
    next.state.pending = true;
    await this.#save(next, current);
    this.#age?.();
    void this.#send(current, work, Date.parse(command.expiresat ?? ''));
    return {status: 'accepted'};
  }

  async #send(job: Job, work: Work, admission: number): Promise<void> {
    const {clock, sdk, scheduler} = this.context;
    const {requestId} = job;
    const timeoutMs = job.started + workMs - clock.now();
    if (this.#closed || admission <= clock.now() || timeoutMs <= 0) {
      await this.#finish(requestId, {code: 'expired'});
      return;
    }
    this.#deadline = scheduler.after(timeoutMs, () => {void this.#finish(requestId, {code: 'uncertain-result'});});
    try {
      const reply = await sdk.request(workKey, {subject: target, type: 'org.bunny.blisslights.work.requested',
        dataschema: isTimer(work) ? timerWork : work.action === 'set-motor' || work.action === 'set-power' ? levelWork : work.action === 'set-breathing' ? effectWork : work.action === 'apply' ? lightingWork : schema('blisslights-work'), data: work}, {requestId, timeoutMs, parent: job});
      if (reply.status !== 'accepted') await this.#finish(requestId, {code: reply.status === 'uncertain' ? 'uncertain-result' : reply.error.error.code});
    } catch {await this.#finish(requestId, {code: 'uncertain-result'});}
  }

  #finish(requestId: string, result: Reading | {code: ErrorCode}): Promise<void> {
    return this.#exclusive(async () => {
      const {job} = this.#snapshot;
      if (this.#closed || job?.requestId !== requestId) return;
      this.#deadline?.();
      const now = this.context.clock.now();
      if ('expected' in job && !('code' in result)) {
        const expected = intended(job.expected, job);
        if ((job.action === 'set-power' && result.powered !== job.enabled) ||
            !expected || !result.settings || !sameEffect(result.settings, expected)) result = {code: 'uncertain-result'};
      }
      if (this.simulation?.simulatedPower && !('code' in result) &&
          (!validPower(result) || elapsed(result, now) !== result ||
           ('expectedPower' in job ? !samePower(result, changedPower(job.expectedPower, job, job.effectiveAtMs)) :
             job.action !== 'refresh' && job.action !== 'set-power' && !result.powered)))
        result = {code: 'uncertain-result'};
      if (now >= job.started + workMs || (!('code' in result) && (result.observedAtMs < job.started ||
          result.observedAtMs > now || (job.action === 'pause' && (result.rotation !== 'paused' || !result.resumable)) ||
          (job.action === 'resume' && result.rotation !== 'rotating')))) result = {code: 'uncertain-result'};
      const next = structuredClone(this.#snapshot);
      next.job = null;
      next.state.pending = false;
      next.state.available = !('code' in result);
      let outcome: CompletedOutcome;
      if ('code' in result) {
        delete next.state.previous;
        const possible = result.code === 'uncertain-result' && job.action !== 'refresh';
        next.state.uncertain ||= possible;
        const code = !possible && result.code === 'uncertain-result' ? 'unavailable' : result.code;
        outcome = {requestId, result: possible ? Outcome.uncertain : Outcome.failed, evidence: Outcome.none, error: errorBody(code).error};
      } else {
        const before = next.state.reading?.settings;
        if (job.action === 'apply') {
          next.state.previous = remember(job.expected, next.state.previous);
        } else if (!before || !result.settings || !sameEffect(
          job.action === 'refresh' ? before : {...before, motor: result.settings.motor}, result.settings)) {
          delete next.state.previous;
        }
        next.state.uncertain = false;
        next.state.reading = result;
        next.state.observationRevision = next.state.revision + 1;
        outcome = {requestId, result: Outcome.succeeded, evidence: Outcome.observed};
      }
      next.last = outcome;
      await this.#save(next, job, outcome);
      recordLog(this.context.log, 'command.completed', {'bunny.device.id': target, 'bunny.request.id': requestId, 'bunny.outcome': outcome.result}, job);
      if (next.state.available && next.state.reading) {
        const {timers, observedAtMs} = next.state.reading;
        const due = timers && deadline(timers);
        const remaining = Math.min(observedAtMs + freshMs, due ?? Infinity) - this.context.clock.now();
        this.#age = this.context.scheduler.after(Math.max(0, remaining), () => {
          void this.#exclusive(async () => {
            const snapshot = this.#snapshot;
            if (this.#closed || snapshot.job || snapshot.state.observationRevision !== next.state.observationRevision) return;
            const stale = structuredClone(snapshot);
            stale.state.available = false;
            await this.#save(stale);
          });
        });
      }
    });
  }

  async stop(): Promise<void> {
    this.#closed = true;
    await this.#serial;
    this.#age?.();
    this.#deadline?.();
  }
}

export function createModule(simulation?: Projector | 'shipped'): BunnyModule<Config> {
  let instance: Owner;
  return {manifest: {name: 'blisslights', apiVersion: '1.3', configure(section) {
    if (typeof section !== 'object' || section === null || Object.keys(section).length !== 1 ||
        !('configurationRevision' in section) || typeof section.configurationRevision !== 'number' ||
        !Number.isSafeInteger(section.configurationRevision) || section.configurationRevision < 0) return errorBody('invalid-request');
    return {config: {configurationRevision: section.configurationRevision}, devices: [target]};
  }, deviceCommandAvailability: {'blisslights-control': 'owner-admission'},
  pages: [{id: 'controls', title: 'Sky Lite controls', presentation: 'react'}]},
  async start(context) {instance = new Owner(context, simulation); await instance.start();},
  stop: () => instance?.stop()};
}

export const registration: ModuleRegistration = {name: 'blisslights', order: 661, shipped: true, simulation: simulation(createModule), schemas, registerFamilies,
  create: () => createModule(), simulate: () => createModule('shipped'), simulatedSection: {config: {configurationRevision: 1}}};
