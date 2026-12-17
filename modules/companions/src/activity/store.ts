import type {DatabaseSync} from 'node:sqlite';
import {exact, fail, id, integer, object} from '../preferences/validation.js';
import {AREAS, type ActivityEdit, type ActivityDocument, type Interval, type Period, type Reference} from './contract.js';
import {answer, clipped, compatible, queryOf, validInstant, validPeriod, visits} from './query.js';

const oneOf = (value: unknown, options: readonly string[]): boolean => typeof value === 'string' && options.includes(value);
function validObservation(value: unknown): value is Reference {
  return object(value) && exact(value, ['sensorId', 'revision', 'mappingRevision', 'calibrationRevision', 'channel', 'receivedAtMs', 'firstReceivedAtMs', 'firstRevision'])
    && id(value.sensorId) && typeof value.channel === 'string' && /^(target-[1-3]|zone-[a-z0-9-]{1,128})$/.test(value.channel) && integer(value.revision) && integer(value.mappingRevision)
    && (value.calibrationRevision === null || integer(value.calibrationRevision)) && validInstant(value.receivedAtMs)
    && validInstant(value.firstReceivedAtMs) && value.firstReceivedAtMs <= value.receivedAtMs && integer(value.firstRevision) && value.firstRevision <= value.revision;
}
function validConclusion(value: Record<string, unknown>): boolean {
  return validPeriod({fromAtMs: value.fromAtMs, toAtMs: value.toAtMs}) && oneOf(value.occupancy, ['occupied', 'vacant'])
    && oneOf(value.posture, ['unknown', 'sitting', 'standing', 'other'])
    && oneOf(value.association, ['one-human', 'anonymous', 'confirmed-owner', 'assumed-owner', 'other'])
    && (value.occupancy === 'occupied' || value.posture === 'unknown' && value.association === 'anonymous');
}
function interval(value: unknown): value is Interval {
  if (!object(value) || value.schema !== 'activity-interval/1.0' || !exact(value, ['schema', 'id', 'continuityId', 'revision', 'fromAtMs', 'toAtMs', 'recordedAtMs', 'location', 'occupancy', 'posture',
    'association', 'basis', 'evidence']) || !id(value.id) || !id(value.continuityId) || !integer(value.revision) || !validInstant(value.recordedAtMs)
    || !validConclusion(value) || !oneOf(value.basis, ['point', 'stock-zone', 'combined', 'correction', 'estimate', 'reference', 'conversation'])) return false;
  const {location, evidence} = value;
  if (value.association === 'assumed-owner' || value.basis === 'estimate' && value.association === 'confirmed-owner') return false;
  if (oneOf(value.basis, ['point', 'stock-zone', 'combined']) && (value.association !== 'anonymous' || value.posture !== 'unknown' ||
    !object(evidence) || !Array.isArray(evidence.sources) || evidence.sources.length === 0)) return false;
  return object(location) && exact(location, ['area', 'zoneId']) && oneOf(location.area, AREAS) && id(location.zoneId)
    && object(evidence) && exact(evidence, ['planId', 'floorId', 'zoneRevision', 'algorithm', 'sources', 'areaZones', 'ambiguousTargets'])
    && typeof evidence.ambiguousTargets === 'boolean' && Array.isArray(evidence.areaZones) && evidence.areaZones.length <= 32
    && evidence.areaZones.every(id) && evidence.areaZones.includes(location.zoneId)
    && id(evidence.planId) && id(evidence.floorId) && integer(evidence.zoneRevision) && id(evidence.algorithm)
    && Array.isArray(evidence.sources) && evidence.sources.length <= 16 && evidence.sources.every(validObservation);
}

export function editOf(value: unknown): ActivityEdit {
  if (!object(value) || !integer(value.expectedRevision) || !id(value.id)) fail('invalid-request');
  if (value.action === 'delete' && exact(value, ['action', 'expectedRevision', 'id'])) return {action: 'delete', id: value.id, expectedRevision: value.expectedRevision};
  const replacement = value.replacement;
  if (value.action !== 'correct' || !exact(value, ['action', 'expectedRevision', 'id', 'replacement']) || !object(replacement) ||
    !exact(replacement, ['fromAtMs', 'toAtMs', 'occupancy', 'posture', 'association']) || !validConclusion(replacement)
    || replacement.association === 'assumed-owner') fail('invalid-request');
  return value as ActivityEdit;
}

function decode(row: Record<string, unknown>): Interval {
  if (typeof row.record !== 'string') fail('unavailable');
  let value: unknown;
  try {value = JSON.parse(row.record);} catch {fail('unavailable');}
  if (!interval(value) || value.continuityId !== row.continuity || value.id !== row.id || value.fromAtMs !== row.start_ms || value.toAtMs !== row.end_ms ||
    value.revision !== row.revision) fail('unavailable');
  return value;
}

/** Transactions are owned by the Companions outbox. No live state is loaded from this table. */
export class ActivityStore {
  constructor(readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS activity_meta (id INTEGER PRIMARY KEY CHECK (id=1), revision INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO activity_meta VALUES (1, 0);
      CREATE TABLE IF NOT EXISTS activity_intervals (
        id TEXT PRIMARY KEY, revision INTEGER NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL,
        record TEXT NOT NULL, continuity TEXT NOT NULL, CHECK (end_ms > start_ms)) STRICT;
      CREATE INDEX IF NOT EXISTS activity_continuity ON activity_intervals(continuity, start_ms);
      CREATE INDEX IF NOT EXISTS activity_bounds ON activity_intervals(end_ms, start_ms);
      CREATE TABLE IF NOT EXISTS activity_prior (
        id TEXT NOT NULL, revision INTEGER NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL,
        record TEXT NOT NULL, continuity TEXT NOT NULL, PRIMARY KEY(id, revision)) STRICT;
      CREATE TABLE IF NOT EXISTS activity_removed (id TEXT PRIMARY KEY) STRICT;`);
  }
  revision(): number {
    const value = this.db.prepare('SELECT revision FROM activity_meta WHERE id=1').get()?.revision;
    if (!integer(value)) fail('unavailable');
    return value;
  }
  #advance(): number {
    this.db.prepare('UPDATE activity_meta SET revision=revision+1 WHERE id=1').run();
    return this.revision();
  }
  #read(id: string): Interval | undefined {
    const row = this.db.prepare('SELECT * FROM activity_intervals WHERE id=?').get(id);
    return row === undefined ? undefined : decode(row);
  }
  #overlapping(period: Period): Interval[] {
    const rows = this.db.prepare(`SELECT * FROM activity_intervals
      WHERE end_ms>? AND start_ms<? ORDER BY end_ms, start_ms LIMIT 4097`).all(period.fromAtMs, period.toAtMs);
    if (rows.length > 4096) fail('capacity');
    return rows.map(decode);
  }
  /** Only current, internally measured records can be extended by the recorder. */
  save(item: Interval): boolean {
    if (!interval(item) || item.revision !== 0 || item.basis === 'correction' || item.toAtMs > item.recordedAtMs) fail('invalid-message');
    const recorded = oneOf(item.basis, ['point', 'stock-zone', 'combined']);
    if (this.db.prepare('SELECT id FROM activity_removed WHERE id=?').get(item.id)) {
      if (!recorded) fail('revision-conflict');
      return false;
    }
    const prior = this.#read(item.id);
    if (prior && !recorded) fail('duplicate-conflict');
    if (prior && (prior.basis !== item.basis || prior.toAtMs >= item.toAtMs || prior.fromAtMs !== item.fromAtMs ||
      prior.continuityId !== item.continuityId || prior.location.zoneId !== item.location.zoneId ||
      prior.location.area !== item.location.area || prior.occupancy !== item.occupancy || !compatible(prior.evidence, item.evidence) ||
      prior.evidence.sources.length !== item.evidence.sources.length || prior.evidence.sources.some((source, index) => {
        const next = item.evidence.sources[index];
        return !next || next.sensorId !== source.sensorId || next.channel !== source.channel || next.revision < source.revision ||
          next.receivedAtMs < source.receivedAtMs || next.firstRevision !== source.firstRevision || next.firstReceivedAtMs !== source.firstReceivedAtMs;
      }))) return false;
    this.#write({...item, revision: this.#advance()});
    return true;
  }
  #write(item: Interval): void {
    this.db.prepare(`INSERT INTO activity_intervals VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      revision=excluded.revision, start_ms=excluded.start_ms, end_ms=excluded.end_ms, record=excluded.record`)
      .run(item.id, item.revision, item.fromAtMs, item.toAtMs, JSON.stringify(item), item.continuityId);
  }
  edit(edit: ActivityEdit, now: number): void {
    const current = this.#read(edit.id) ?? fail('not-found');
    if (current.revision !== edit.expectedRevision) fail('revision-conflict');
    if (edit.action === 'delete') {
      this.db.prepare('DELETE FROM activity_prior WHERE id=?').run(edit.id);
      this.db.prepare('DELETE FROM activity_intervals WHERE id=?').run(edit.id);
      this.db.prepare('INSERT INTO activity_removed VALUES (?)').run(edit.id);
      this.#advance();
      return;
    }
    if (edit.replacement.toAtMs > now) fail('invalid-request');
    this.db.prepare('INSERT INTO activity_prior SELECT * FROM activity_intervals WHERE id=?').run(edit.id);
    this.#write({...current, ...edit.replacement, revision: this.#advance(), basis: 'correction', recordedAtMs: now});
  }
  document(params: Readonly<Record<string, string>>, timeZone: string, singleOccupant: boolean): ActivityDocument {
    const q = queryOf(params, timeZone);
    const focus = q.session === undefined ? undefined : this.#read(q.session) ?? fail('not-found');
    let bounds = q.period;
    let selected: Set<string> | undefined;
    if (focus) {
      const chain = this.db.prepare(`SELECT * FROM activity_intervals WHERE continuity=? ORDER BY start_ms, id LIMIT 4097`)
        .all(focus.continuityId).map(decode);
      if (chain.length > 4096) fail('capacity');
      const session = visits({fromAtMs: 0, toAtMs: Number.MAX_SAFE_INTEGER}, chain).find(entry => entry.ids.includes(focus.id));
      bounds = session ?? focus;
      selected = new Set(session?.ids ?? [focus.id]);
    }
    if (!bounds) fail('invalid-request');
    const period = {fromAtMs: bounds.fromAtMs, toAtMs: bounds.toAtMs};
    let rows = this.#overlapping(period);
    if (singleOccupant) {
      // Assess the whole label even when the requested day cuts through it.
      const evidenceWindow = {...period};
      for (const row of rows) if (row.association === 'one-human' && (!selected || selected.has(row.id))) {
        evidenceWindow.fromAtMs = Math.min(evidenceWindow.fromAtMs, row.fromAtMs);
        evidenceWindow.toAtMs = Math.max(evidenceWindow.toAtMs, row.toAtMs);
      }
      if (evidenceWindow.fromAtMs !== period.fromAtMs || evidenceWindow.toAtMs !== period.toAtMs) rows = this.#overlapping(evidenceWindow);
    }
    const result = answer(period, rows, this.revision(), timeZone, singleOccupant, selected);
    if (q.view !== 'summary') {
      const prior = this.db.prepare(`SELECT p.* FROM activity_prior p JOIN activity_intervals i ON p.id=i.id
        WHERE i.end_ms>? AND i.start_ms<? ORDER BY p.revision LIMIT 4097`).all(period.fromAtMs, period.toAtMs);
      if (prior.length > 4096) fail('capacity');
      const originals = prior.map(decode).filter(item => !selected || selected.has(item.id));
      result.corrections = q.view === 'inspect' && focus ? originals : originals
        .filter(item => item.toAtMs > period.fromAtMs && item.fromAtMs < period.toAtMs).map(item => clipped(item, period));
    }
    return result;
  }
}
