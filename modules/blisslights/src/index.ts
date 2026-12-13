import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import type {CompletedOutcome, DeviceRecord} from '@jimmie-potts/event-contracts/v2/devices';
import {Outbox, fullDisk, Outcome, recordLog, type BunnyModule, type Cancel, type Command, type Keyed, type ModuleContext,
  type ModuleRegistration, type Reply, type StateDraft} from '@jimmie-potts/sdk';
import {controlKey, freshMs, helper, owner, resultKey, schema, target, workKey,
  type Action, type Control, type Report, type Result, type State} from './contract.js';
import {registerFamilies, schemas, validatorForModule} from './families.js';
import {serveWriter} from './link.js';
import {Rotation, type Projector} from './rotation.js';

type Config = {configurationRevision: number};
type Job = {requestId: string; traceparent: string; action: Action; started: number};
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
    {type: 'org.bunny.blisslights-state.updated', subject: id, dataschema: schema('blisslights-state'), data: state},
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

  constructor(private readonly context: ModuleContext<Config>, private readonly simulation?: Projector) {
    const db = this.#db = context.database();
    db.exec(`CREATE TABLE IF NOT EXISTS current_rotation(slot INTEGER PRIMARY KEY CHECK(slot=1), body TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY) STRICT`);
    const row = db.prepare('SELECT body FROM current_rotation').get();
    const old: Snapshot | undefined = row ? JSON.parse(String(row.body)) as Snapshot : undefined;
    if (!context.config) throw new Error('Missing Sky Lite configuration');
    const configurationRevision = context.config.configurationRevision;
    this.#snapshot = {job: old?.job ?? null, last: old?.last ?? null, state: {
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

  async #save(next: Snapshot, parent?: Job, outcome?: CompletedOutcome): Promise<void> {
    next.state.revision++;
    next.state.generation.sequence++;
    const options = parent ? {parent} : {};
    await this.#outbox.transaction(add => {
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
          message.dataschema !== schema('blisslights-result') || !this.#validator.validate(message).ok) return;
      const job = this.#snapshot.job;
      if (!job || job.traceparent.slice(3, 35) !== message.traceparent.slice(3, 35)) return;
      const {requestId, result} = message.data;
      return this.#finish(requestId, 'error' in result ? result.error : result);
    });
    await sdk.respond<Control>(controlKey, command => this.#exclusive(() => this.#accept(command))
      .catch((error: unknown) => errorBody(fullDisk(error) ? 'capacity' : 'internal')));
  }

  async #accept(command: Command<Control>): Promise<Reply> {
    if (command.source !== 'bunny/core') return errorBody('forbidden');
    if (command.dataschema !== schema('blisslights-control') || !this.#validator.validate(command).ok) return errorBody('invalid-message');
    const {action, requestId, expectedGeneration, expectedConfigurationRevision} = command.data;
    const {state, job} = this.#snapshot;
    const now = this.context.clock.now();
    if (this.#closed || job) return errorBody('unavailable');
    if (!(Date.parse(command.expiresat ?? '') > now)) return errorBody('expired');
    if (this.#db.prepare('SELECT id FROM requests WHERE id=?').get(requestId)) return errorBody('duplicate-conflict');
    if (expectedConfigurationRevision !== state.configurationRevision || expectedGeneration.epoch !== state.generation.epoch ||
        expectedGeneration.sequence !== state.generation.sequence) return errorBody('revision-conflict');
    if (action !== 'refresh') {
      const {reading} = state;
      if (!state.available || !reading || state.uncertain || now < reading.observedAtMs ||
          now - reading.observedAtMs >= freshMs) return errorBody('unavailable');
      if (action === 'pause' ? reading.rotation !== 'rotating' : reading.rotation !== 'paused' || !reading.resumable)
        return errorBody('invalid-state');
    }
    const next = structuredClone(this.#snapshot);
    const current = next.job = {action, requestId, started: now, traceparent: command.traceparent};
    next.state.pending = true;
    await this.#save(next, current);
    this.#age?.();
    void this.#send(current, Date.parse(command.expiresat ?? ''));
    return {status: 'accepted'};
  }

  async #send(job: Job, admission: number): Promise<void> {
    const {clock, sdk, scheduler} = this.context;
    const {requestId, action} = job;
    const timeoutMs = job.started + workMs - clock.now();
    if (this.#closed || admission <= clock.now() || timeoutMs <= 0) {
      await this.#finish(requestId, {code: 'expired'});
      return;
    }
    this.#deadline = scheduler.after(timeoutMs, () => {void this.#finish(requestId, {code: 'uncertain-result'});});
    try {
      const reply = await sdk.request(workKey, {subject: target, type: 'org.bunny.blisslights.work.requested',
        dataschema: schema('blisslights-work'), data: {action}}, {requestId, timeoutMs, parent: job});
      if (reply.status !== 'accepted') await this.#finish(requestId, {code: reply.status === 'uncertain' ? 'uncertain-result' : 'unavailable'});
    } catch {await this.#finish(requestId, {code: 'uncertain-result'});}
  }

  #finish(requestId: string, result: Result): Promise<void> {
    return this.#exclusive(async () => {
      const {job} = this.#snapshot;
      if (this.#closed || job?.requestId !== requestId) return;
      this.#deadline?.();
      const now = this.context.clock.now();
      if (now >= job.started + workMs || (!('code' in result) && (result.observedAtMs < job.started ||
          result.observedAtMs > now || (job.action === 'pause' && (result.rotation !== 'paused' || !result.resumable)) ||
          (job.action === 'resume' && result.rotation !== 'rotating')))) result = {code: 'uncertain-result'};
      const next = structuredClone(this.#snapshot);
      next.job = null;
      next.state.pending = false;
      next.state.available = !('code' in result);
      let outcome: CompletedOutcome;
      if ('code' in result) {
        const possible = result.code === 'uncertain-result' && job.action !== 'refresh';
        next.state.uncertain ||= possible;
        const code = !possible && result.code === 'uncertain-result' ? 'unavailable' : result.code;
        outcome = {requestId, result: possible ? Outcome.uncertain : Outcome.failed, evidence: Outcome.none, error: errorBody(code).error};
      } else {
        next.state.uncertain = false;
        next.state.reading = result;
        next.state.observationRevision = next.state.revision + 1;
        outcome = {requestId, result: Outcome.succeeded, evidence: Outcome.observed};
      }
      next.last = outcome;
      await this.#save(next, job, outcome);
      recordLog(this.context.log, 'command.completed', {'bunny.device.id': target, 'bunny.request.id': requestId, 'bunny.outcome': outcome.result}, job);
      if (next.state.available && next.state.reading) {
        const remaining = next.state.reading.observedAtMs + freshMs - this.context.clock.now();
        this.#age = this.context.scheduler.after(Math.max(0, remaining), () => {
          void this.#exclusive(async () => {
            if (this.#closed || this.#snapshot !== next) return;
            const stale = structuredClone(next);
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

export function simulatedProjector(loseFirstReadback = false): Projector {
  let effect = [44, 20, 0, 7, 135, 33, 0];
  let written = false;
  return {connect() {
    return Promise.resolve({
      identify: () => Promise.resolve({type: 104, firmware: 'v001.13'}),
      read() {
        if (written && loseFirstReadback) {
          loseFirstReadback = false;
          return Promise.reject(new Error('Synthetic disconnect'));
        }
        return Promise.resolve([...effect]);
      },
      write(fields: readonly number[]) {effect = [...fields]; written = true; return Promise.resolve();},
      close: () => Promise.resolve(),
    });
  }};
}

export function createModule(simulation?: Projector): BunnyModule<Config> {
  let instance: Owner;
  return {manifest: {name: 'blisslights', apiVersion: '1.3', configure(section) {
    if (typeof section !== 'object' || section === null || Object.keys(section).length !== 1 ||
        !('configurationRevision' in section) || typeof section.configurationRevision !== 'number' ||
        !Number.isSafeInteger(section.configurationRevision) || section.configurationRevision < 0) return errorBody('invalid-request');
    return {config: {configurationRevision: section.configurationRevision}, devices: [target]};
  }, deviceCommandAvailability: {'blisslights-control': 'owner-admission'},
  pages: [{id: 'controls', title: 'Sky Lite rotation', presentation: 'react'}]},
  async start(context) {instance = new Owner(context, simulation); await instance.start();},
  stop: () => instance?.stop()};
}

export const registration: ModuleRegistration = {name: 'blisslights', order: 661, shipped: true, schemas, registerFamilies,
  create: () => createModule(), simulate: () => createModule(simulatedProjector()), simulatedSection: {config: {configurationRevision: 1}}};
