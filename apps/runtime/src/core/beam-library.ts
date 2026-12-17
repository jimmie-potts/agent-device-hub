// Private named Beam designs; this part has no device dispatch path (Hub #2231).
import type {DatabaseSync, StatementSync} from 'node:sqlite';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import {coreValidator} from '@jimmie-potts/event-contracts/v2/families';
import type {BeamLibrary, BeamLibrarySet} from '@jimmie-potts/event-contracts/v2/beam';
import {Outcome, type Command, type Reply, type StateDraft} from '@jimmie-potts/sdk';
import {writeCode} from './write-health.js';
import type {CoreHandle, CorePart} from './core.js';
import type {CoreTransaction} from './store.js';
import type {CompletedOutcome} from './tracker.js';

const ID = 'patterns';
const stateDraft = (record: BeamLibrary): StateDraft => ({type: 'org.bunny.beam-library.updated', subject: ID,
  dataschema: 'https://bunny.invalid/events/beam-library/2.0', data: record});
export type BeamLibraryAdmission = {
  admit(command: Command<BeamLibrarySet>): boolean;
  complete(tx: CoreTransaction, command: Command<BeamLibrarySet>, result: Omit<CompletedOutcome, 'requestId'>): () => void;
  end(command: Command<BeamLibrarySet>): void;
};

export class BeamLibraryPart implements CorePart {
  readonly families = ['beam-library'] as const;
  readonly #admission: BeamLibraryAdmission;
  readonly #validator = coreValidator();
  #core: CoreHandle | undefined;
  #read: StatementSync | undefined;
  #save: StatementSync | undefined;

  constructor(admission: BeamLibraryAdmission) {this.#admission = admission;}

  readonly open = (database: DatabaseSync): void => {
    database.exec("CREATE TABLE IF NOT EXISTS beam_library (id TEXT PRIMARY KEY CHECK (id = 'patterns'), record TEXT NOT NULL) STRICT");
    this.#read = database.prepare('SELECT record FROM beam_library WHERE id = ?');
    this.#save = database.prepare('UPDATE beam_library SET record = ? WHERE id = ?');
    const initial: BeamLibrary = {id: ID, revision: 0, designs: []};
    database.prepare('INSERT INTO beam_library VALUES (?, ?) ON CONFLICT (id) DO NOTHING').run(ID, JSON.stringify(initial));
  };
  readonly states = (families: readonly string[]): StateDraft[] => {
    const record = this.#record();return families.includes('beam-library') && record !== undefined ? [stateDraft(record)] : [];
  };
  readonly start = (core: CoreHandle): Promise<unknown> => {
    this.#core = core;return core.sdk.respond<BeamLibrarySet>('bunny.cmd.beam-library-set.patterns', command => this.#replace(command));
  };
  #record(): BeamLibrary | undefined {
    const row = this.#read?.get(ID) as {record: string} | undefined;return row === undefined ? undefined : JSON.parse(row.record) as BeamLibrary;
  }
  async #replace(command: Command<BeamLibrarySet>): Promise<Reply> {
    const checked = this.#validator.validate(command);
    if (!checked.ok) return errorBody(checked.error.code, {detail: 'the pattern library command is invalid'});
    if (!this.#admission.admit(command)) return errorBody('forbidden', {detail: 'the library command has no operator admission'});
    command = {...command, data: structuredClone(command.data)};
    try {
      const core = this.#core;if (core === undefined) return errorBody('unavailable', {detail: 'the library owner has not started'});
      await core.initialAttempt;
      if (!core.available) return errorBody('unavailable');
      let committed: (() => void) | undefined;
      const result = await core.transaction(tx => {
        const current = this.#record();
        if (current === undefined || this.#save === undefined) return errorBody('unavailable', {detail: 'the pattern library store is not open'});
        if (Date.parse(command.expiresat ?? '') <= tx.atMs) return errorBody('expired', {detail: 'the pattern library command expired before saving'});
        if (current.revision !== command.data.expectedRevision) return errorBody('revision-conflict', {detail: 'the pattern library changed; refresh before saving'});
        const record: BeamLibrary = {id: ID, revision: tx.revision(), designs: command.data.designs};
        if (Number(this.#save.run(JSON.stringify(record), ID).changes) !== 1) throw new Error('the pattern library was not stored');
        tx.add('bunny.state.beam-library.patterns', {kind: 'state', ...stateDraft(record)}, {parent: command});tx.take(command);
        committed = this.#admission.complete(tx, command, {result: Outcome.succeeded, evidence: Outcome.observed});
        return {status: 'accepted'} as const;
      });
      if ('error' in result) return result;
      committed?.();return {status: 'accepted'};
    } catch (error) {
      return errorBody(writeCode(error), {detail: 'the pattern library could not be saved; no device command was sent'});
    } finally {this.#admission.end(command);}
  }
}
