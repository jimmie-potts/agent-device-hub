import type {DatabaseSync, StatementSync} from 'node:sqlite';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import {coreValidator, type ApartmentZonesRecord, type ApartmentZonesSetRequest} from '@jimmie-potts/event-contracts/v2/families';
import {Outcome, type Command, type Reply, type StateDraft} from '@jimmie-potts/sdk';
import {apartmentActiveFile, apartmentDirectory, apartmentErrorCode, readApartmentDocument, requireApartmentDirectory} from '../apartment/content.js';
import {apartmentFloorId, apartmentContainsShape, type ApartmentModel} from '../apartment-model.js';
import {writeCode} from './write-health.js';
import type {CoreHandle, CorePart} from './core.js';
import type {CoreTransaction} from './store.js';
import type {CompletedOutcome} from './tracker.js';

type Edit = Command<ApartmentZonesSetRequest>;
type Admission = {
  admit(command: Edit): boolean;
  complete(tx: CoreTransaction, command: Edit, result: Omit<CompletedOutcome, 'requestId'>): () => void;
  end(command: Edit): void;
};
function draft(data: ApartmentZonesRecord): StateDraft {
  const version = data.zones.some(zone => zone.preferredSensorId !== undefined) ? '2.1' : '2.0';
  return {type:'org.bunny.apartment-zones.updated', subject:'apartment', dataschema:'https://bunny.invalid/events/apartment-zones/'+version, data};
}

function fits(model: ApartmentModel, {zones}: ApartmentZonesSetRequest | ApartmentZonesRecord): boolean {
  return zones.every(({roomId, start:[x,z], end:[right,bottom]}) => {
    const room = model.rooms.find(item => item.id === roomId);
    return room !== undefined && apartmentContainsShape(room.footprint, [[x,z],[right,z],[right,bottom],[x,bottom]]);
  });
}

/** Only the current plan participates in sync. Publishing a prepared plan requires a stopped runtime. */
export class ApartmentZonesPart implements CorePart {
  readonly families = ['apartment-zones'] as const;
  readonly #validate = coreValidator();
  readonly #files: () => string;
  readonly #admission: Admission;
  #read: StatementSync | undefined;
  #write: StatementSync | undefined;
  #active: {planId:string;floorId:string} | undefined;

  constructor(files: () => string, admission: Admission) {
    this.#files = files;
    this.#admission = admission;
  }

  open(db: DatabaseSync): void {
    db.exec('CREATE TABLE IF NOT EXISTS apartment_zones (plan TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT');
    this.#read = db.prepare('SELECT record FROM apartment_zones WHERE plan = ?');
    this.#write = db.prepare('INSERT INTO apartment_zones(plan,record) VALUES (?,?) ON CONFLICT(plan) DO UPDATE SET record=excluded.record');
  }

  async #plan(): Promise<ApartmentModel> {
    const directory = apartmentDirectory(this.#files());
    await requireApartmentDirectory(directory);
    return (await readApartmentDocument(apartmentActiveFile(directory))).model;
  }

  async start(core: CoreHandle): Promise<void> {
    await core.sdk.respond<ApartmentZonesSetRequest>('bunny.cmd.apartment-zones-set.apartment', command => this.#save(core, command));
  }

  async prepare(): Promise<void> {
    if (this.#active) return;
    try {
      const model = await this.#plan();
      this.#active = {planId:model.calibration.planId, floorId:await apartmentFloorId(model)};
    } catch {
      // No authoritative record until a prepared plan can be read. Do not cache a failed read.
    }
  }

  #current({planId, floorId}: {planId:string;floorId:string}): ApartmentZonesRecord {
    if (!this.#read) throw new Error('zone store unavailable');
    const row = this.#read.get(planId + ':' + floorId);
    return row === undefined ? {id:'apartment', planId, floorId, revision:0, zones:[]} : JSON.parse(String(row.record)) as ApartmentZonesRecord;
  }

  states(families: readonly string[]): StateDraft[] {
    if (!families.includes('apartment-zones') || !this.#active) return [];
    const current = this.#current(this.#active);
    return [draft(current)];
  }

  async #save(core: CoreHandle, command: Edit): Promise<Reply> {
    const checked = this.#validate.validate(command);
    if (!checked.ok) return errorBody(checked.error.code);
    const admission = this.#admission;
    if (!admission.admit(command)) return errorBody('forbidden');
    command = {...command, data: structuredClone(command.data)};
    try {
      await core.initialAttempt;
      if (!core.available) return errorBody('unavailable');
      const {planId, floorId, expectedRevision} = command.data;
      let model: ApartmentModel;
      try { model = await this.#plan(); }
      catch (error) { return errorBody(apartmentErrorCode(error)); }
      if (model.calibration.planId !== planId || await apartmentFloorId(model) !== floorId) return errorBody('revision-conflict');
      if (!fits(model, command.data)) return errorBody('invalid-request');
      let committed: (() => void) | undefined;
      const result = await core.transaction(tx => {
        if (!this.#write) return errorBody('unavailable');
        if (Date.parse(command.expiresat ?? '') <= tx.atMs) return errorBody('expired');
        const current = this.#current(command.data);
        if (current.revision !== expectedRevision) return errorBody('revision-conflict');
        // Older editors omit this field on redraw. Only an explicit null clears a retained preference.
        const zones = command.data.zones.map(({preferredSensorId, ...zone}) => {
          const preferred = preferredSensorId === undefined
            ? current.zones.find(item => item.id === zone.id)?.preferredSensorId : preferredSensorId;
          return preferred != null ? {...zone, preferredSensorId:preferred} : zone;
        });
        const record: ApartmentZonesRecord = {id:'apartment', planId, floorId, revision:tx.revision(), zones};
        if (Number(this.#write.run(planId + ':' + floorId, JSON.stringify(record)).changes) !== 1) throw new Error('zone commit refused');
        tx.add('bunny.state.apartment-zones.apartment', {kind:'state', ...draft(record)}, {parent:command});
        tx.take(command);
        committed = admission.complete(tx, command, {result:Outcome.succeeded, evidence:Outcome.observed});
        return {status:'accepted'} as const;
      });
      if ('error' in result) return result;
      this.#active = {planId, floorId};
      committed?.();
      return result;
    } catch (error) {
      return errorBody(writeCode(error));
    } finally { admission.end(command); }
  }
}
