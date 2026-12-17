// Private presentation metadata; this part has no device dispatch path (Hub #366).
import type {DatabaseSync, StatementSync} from 'node:sqlite';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import {coreValidator, homeArtShapes, homeShapeSize, type HomeLayoutRecord, type HomeLayoutSetRequest, type HomePlacement, type HomeShape, type LightingGroup, type LightingLayout, type LightingLayoutSetRequest} from '@jimmie-potts/event-contracts/v2/families';
import {Outcome, type Command, type Reply, type StateDraft} from '@jimmie-potts/sdk';
import {writeCode} from './write-health.js';
import type {CoreHandle, CorePart} from './core.js';
import type {CoreTransaction} from './store.js';
import type {CompletedOutcome} from './tracker.js';

const ID = 'home';
const stateDraft = (record: HomeLayoutRecord): StateDraft => ({type: 'org.bunny.home-layout.updated', subject: ID,
  dataschema: 'https://bunny.invalid/events/home-layout/2.2', data: record});
/**
 * A saved shape stays only while the placement's width agrees with it, and for art while its format agrees too, so an
 * older dashboard that changes a width or an art format and copies the old shape loses the shape (#1672). A placement
 * that omits its shape while keeping its width (and art format) keeps the previous shape, as older clients keep art options.
 */
function agrees(entry: HomePlacement, shape: HomeShape): boolean {
  return homeShapeSize[shape] === entry.size && (entry.art === undefined || homeArtShapes[entry.art.format].includes(shape));
}
function settleShapes(entries: HomePlacement[], previous: readonly HomePlacement[] | undefined): void {
  for (const entry of entries) {
    if (entry.shape === undefined) {
      const earlier = previous?.find(value => value.widget === entry.widget);
      if (earlier?.shape !== undefined && earlier.size === entry.size && agrees(entry, earlier.shape)) entry.shape = earlier.shape;
    } else if (!agrees(entry, entry.shape)) delete entry.shape;
  }
}
export type HomeLayoutAdmission = {
  admit(command: Command<HomeLayoutSetRequest>): boolean;
  complete(tx: CoreTransaction, command: Command<HomeLayoutSetRequest>, result: Omit<CompletedOutcome, 'requestId'>): () => void;
  end(command: Command<HomeLayoutSetRequest>): void;
};

export class HomeLayoutPart implements CorePart {
  readonly families = ['home-layout'] as const;
  readonly #admission: HomeLayoutAdmission;
  readonly #validator = coreValidator();
  #core: CoreHandle | undefined;
  #read: StatementSync | undefined;
  #save: StatementSync | undefined;

  constructor(admission: HomeLayoutAdmission) {this.#admission = admission;}

  readonly open = (database: DatabaseSync): void => {
    database.exec("CREATE TABLE IF NOT EXISTS home_layout (id TEXT PRIMARY KEY CHECK (id = 'home'), record TEXT NOT NULL) STRICT");
    this.#read = database.prepare('SELECT record FROM home_layout WHERE id = ?');
    this.#save = database.prepare('UPDATE home_layout SET record = ? WHERE id = ?');
    const initial: HomeLayoutRecord = {id: ID, revision: 0, version: 1, layouts: null};
    database.prepare('INSERT INTO home_layout VALUES (?, ?) ON CONFLICT (id) DO NOTHING').run(ID, JSON.stringify(initial));
  };
  readonly states = (families: readonly string[]): StateDraft[] => {
    const record = this.#record();return families.includes('home-layout') && record !== undefined ? [stateDraft(record)] : [];
  };
  readonly start = (core: CoreHandle): Promise<unknown> => {
    this.#core = core;return core.sdk.respond<HomeLayoutSetRequest>('bunny.cmd.home-layout-set.home', command => this.#replace(command));
  };
  #record(): HomeLayoutRecord | undefined {
    const row = this.#read?.get(ID) as {record: string} | undefined;return row === undefined ? undefined : JSON.parse(row.record) as HomeLayoutRecord;
  }
  /** Existing group/room actions update placement in their original core transaction. */
  reconcileLighting(tx: CoreTransaction, command: Command<LightingLayoutSetRequest>, before: LightingLayout, after: LightingLayout): void {
    const current = this.#record();if (current?.layouts === null || current === undefined || this.#save === undefined) return;
    const layouts = structuredClone(current.layouts);
    const homeGroups = (layout: LightingLayout): string => JSON.stringify(layout.groups.filter(group => group.scope === 'home').map(group => ({id: group.id, devices: group.devices})));
    const regrouping = homeGroups(before) !== homeGroups(after);
    const key = (value: {kind: string; id: string}): string => `light:${value.kind}:${value.id}`;
    // A member's own Home placement: a light's light card, or a plug's device card under its owning module (#1933).
    const memberKey = (group: LightingGroup, id: string): string => {const plug = group.plugs?.find(item => item.device === id);return plug === undefined ? key({kind: 'device', id}) : `device:${plug.owner}:${id}`;};
    for (const breakpoint of ['desktop', 'phone'] as const) {
      // Ungrouping gives each member its own placement where the group was, as a Small square (a ring dial or a plug's
      // press panel); the group's other options do not apply to a member.
      let entries = layouts[breakpoint].flatMap(entry => {
        const removed = before.groups.find(group => group.scope === 'home' && key({kind: 'group', id: group.id}) === entry.widget && !after.groups.some(next => next.id === group.id));
        return removed === undefined ? [entry] : removed.devices.map(id => ({widget: memberKey(removed, id), size: homeShapeSize.square, hidden: entry.hidden, shape: 'square' as const}));
      });
      for (const group of after.groups.filter(group => group.scope === 'home')) {
        if (before.groups.some(previous => previous.id === group.id && JSON.stringify(previous.devices) === JSON.stringify(group.devices))) continue;
        const members = new Set(group.devices.map(id => memberKey(group, id))), indexes = entries.flatMap((entry, index) => members.has(entry.widget) ? [index] : []);
        const first = indexes[0];if (first === undefined) continue;
        const base = entries[first];if (base === undefined) continue;
        // The group panel spans two units (the Clear reference), so a new group takes the Wide shape at its first member's place.
        const replacement: HomePlacement = {widget: key({kind: 'group', id: group.id}), size: homeShapeSize.wide, hidden: indexes.every(index => entries[index]?.hidden === true), shape: 'wide'};
        entries = entries.flatMap((entry, index) => index === first ? [replacement] : members.has(entry.widget) ? [] : [entry]);
      }
      if (after.home !== null) {
        const old = new Set(before.home?.map(key) ?? []), next = new Set(after.home.map(key));
        // A group action's visible selection is not a removal instruction for unrelated placements.
        if (!regrouping) entries = entries.filter(entry => !old.has(entry.widget) || next.has(entry.widget));
        for (const selection of after.home) if ((before.home !== null || selection.kind !== 'device') && !old.has(key(selection)) && !entries.some(entry => entry.widget === key(selection))) entries.push({widget: key(selection), size: 'small', hidden: false, shape: 'tall'});
      }
      const seen = new Set<string>();entries = entries.filter(entry => {if (seen.has(entry.widget)) return false;seen.add(entry.widget);return true;});
      if (entries.length > 128) throw new Error('home-layout-capacity');layouts[breakpoint] = entries;
    }
    if (JSON.stringify(layouts) === JSON.stringify(current.layouts)) return;
    const record: HomeLayoutRecord = {...current, revision: tx.revision(), layouts};
    if (Number(this.#save.run(JSON.stringify(record), ID).changes) !== 1) throw new Error('the Home layout was not stored');
    tx.add('bunny.state.home-layout.home', {kind: 'state', ...stateDraft(record)}, {parent: command});
  }
  async #replace(command: Command<HomeLayoutSetRequest>): Promise<Reply> {
    const checked = this.#validator.validate(command);
    if (!checked.ok) return errorBody(checked.error.code, {detail: 'the Home layout command is invalid'});
    if (!this.#admission.admit(command)) return errorBody('forbidden', {detail: 'the layout command has no operator admission'});
    command = {...command, data: structuredClone(command.data)};
    try {
      const core = this.#core;if (core === undefined) return errorBody('unavailable', {detail: 'the layout owner has not started'});
      await core.initialAttempt;
      if (!core.available) return errorBody('unavailable');
      let committed: (() => void) | undefined;
      const result = await core.transaction(tx => {
        const current = this.#record();
        if (current === undefined || this.#save === undefined) return errorBody('unavailable', {detail: 'the Home layout store is not open'});
        if (Date.parse(command.expiresat ?? '') <= tx.atMs) return errorBody('expired', {detail: 'the Home layout command expired before saving'});
        if (current.revision !== command.data.expectedRevision) return errorBody('revision-conflict', {detail: 'the Home layout changed; refresh before saving'});
        const layouts = structuredClone(command.data.layouts);
        // An older client can retain the art card without knowing its optional metadata.
        // Explicit options replace it; removing the placement (including reset) still removes it.
        for (const breakpoint of ['desktop', 'phone'] as const) {
          const art = layouts[breakpoint].find(entry => entry.widget === 'art');
          const previous = current.layouts?.[breakpoint].find(entry => entry.widget === 'art')?.art;
          if (art !== undefined && art.art === undefined && previous !== undefined) art.art = structuredClone(previous);
          settleShapes(layouts[breakpoint], current.layouts?.[breakpoint]);
        }
        const record: HomeLayoutRecord = {id: ID, revision: tx.revision(), version: 1, layouts};
        if (Number(this.#save.run(JSON.stringify(record), ID).changes) !== 1) throw new Error('the Home layout was not stored');
        tx.add('bunny.state.home-layout.home', {kind: 'state', ...stateDraft(record)}, {parent: command});tx.take(command);
        committed = this.#admission.complete(tx, command, {result: Outcome.succeeded, evidence: Outcome.observed});
        return {status: 'accepted'} as const;
      });
      if ('error' in result) return result;
      committed?.();return {status: 'accepted'};
    } catch (error) {
      return errorBody(writeCode(error), {detail: 'the Home layout could not be saved; no device command was sent'});
    } finally {this.#admission.end(command);}
  }
}
