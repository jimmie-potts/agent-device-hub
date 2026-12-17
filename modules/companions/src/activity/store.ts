import type {DatabaseSync} from 'node:sqlite';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import {advanceRevision, initializeRevision} from '../revision.js';
import {choices, coverage, reference, validLabel} from './labels.js';
import type {ActivityConfig, Coverage, LabeledInterval, LabelInput, LabelView, Purpose} from './contract.js';
import {exact, fail, id, integer, object} from '../preferences/validation.js';
import {AREAS, endings, type ActivityEdit, type ActivityDocument, type Interval, type Period, type Reference} from './contract.js';
import {kitchenMs, pacing, pathLimitMs, type Step, type Vacancies} from './movement.js';
import {measurements} from './measures.js';
import {algorithm, variants} from './filter.js';
import {answer, clipped, compatible, currentContext, queryOf, validInstant, validPeriod, visits} from './query.js';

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
function validFilter(evidence: Record<string, unknown>, row: Record<string, unknown>): boolean {
  const {filter, visual, sources} = evidence;
  if (filter === undefined) return visual === undefined && evidence.algorithm !== algorithm;
  if (evidence.algorithm !== algorithm || !object(filter) || !exact(filter, ['primary', 'links', 'parameters', 'reason']) ||
    !id(filter.primary) || !oneOf(filter.reason, endings) || !Array.isArray(sources) || !Array.isArray(filter.links) ||
    filter.links.length !== sources.length || filter.links.length === 0 || !filter.links.some((item: unknown) => object(item) && item.sensorId === filter.primary)) return false;
  const options = filter.parameters;
  if (!object(options) || !exact(options, Object.keys(variants.robust)) ||
      Object.entries(variants.robust).some(([key, expected]) => options[key] !== expected)) return false;
  if (row.basis === 'estimate' && row.occupancy !== 'occupied') return false;
  if (filter.reason === 'posture') {
    if (!object(visual) || !exact(visual, ['camera', 'sampledAtMs', 'receivedAtMs', 'expiresAtMs']) ||
      !oneOf(visual.camera, ['reachy', 'pc']) || !validInstant(visual.sampledAtMs) || !validInstant(visual.receivedAtMs) ||
      !validInstant(visual.expiresAtMs) || visual.sampledAtMs > visual.receivedAtMs || visual.receivedAtMs >= visual.expiresAtMs ||
      visual.expiresAtMs - visual.sampledAtMs > 2000) return false;
    if (row.basis === 'estimate' && (row.association !== 'one-human' || !oneOf(row.posture, ['sitting', 'standing']) ||
      evidence.ambiguousTargets !== false || row.id === row.continuityId || row.fromAtMs !== visual.sampledAtMs ||
      !validInstant(row.toAtMs) || !validInstant(row.recordedAtMs) || row.toAtMs > row.recordedAtMs ||
      row.recordedAtMs < visual.receivedAtMs || row.recordedAtMs >= visual.expiresAtMs)) return false;
  } else if (visual !== undefined || row.basis === 'estimate' && (row.posture !== 'unknown' ||
    row.association !== 'anonymous' || row.id !== row.continuityId)) return false;
  return filter.links.every((item: unknown, index) => {
    const source: unknown = sources[index];
    return object(source) && object(item) && exact(item, ['sensorId', 'channel', 'runId', 'connection', 'firstSequence', 'sequence']) &&
      item.sensorId === source.sensorId && item.channel === source.channel && typeof item.runId === 'string' &&
      /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(item.runId) && integer(item.connection) &&
      integer(item.firstSequence) && integer(item.sequence) && item.firstSequence <= item.sequence;
  });
}

function interval(value: unknown): value is Interval {
  if (!object(value) || value.schema !== 'activity-interval/1.0' || !exact(value, ['schema', 'id', 'continuityId', 'revision', 'fromAtMs', 'toAtMs', 'recordedAtMs', 'location', 'occupancy', 'posture',
    'association', 'basis', 'evidence', ...('label' in value ? ['label'] : [])]) || !id(value.id) || !id(value.continuityId) || !integer(value.revision) || !validInstant(value.recordedAtMs)
    || !validConclusion(value) || !oneOf(value.basis, ['point', 'stock-zone', 'combined', 'correction', 'estimate', 'reference', 'conversation'])) return false;
  const {location, evidence} = value;
  if ('label' in value && (!integer(value.fromAtMs) || !integer(value.toAtMs) ||
    !validLabel(value.label, value.fromAtMs, value.toAtMs) || !oneOf(value.basis, ['reference', 'correction']) || value.occupancy !== 'occupied')) return false;
  if (value.association === 'assumed-owner' || value.basis === 'estimate' && value.association === 'confirmed-owner') return false;
  if (oneOf(value.basis, ['point', 'stock-zone', 'combined']) && (value.association !== 'anonymous' || value.posture !== 'unknown' ||
    !object(evidence) || !Array.isArray(evidence.sources) || evidence.sources.length === 0)) return false;
  return object(location) && exact(location, ['area', 'zoneId']) && oneOf(location.area, AREAS) && id(location.zoneId)
    && object(evidence) && exact(evidence, ['planId', 'floorId', 'zoneRevision', 'algorithm', 'sources', 'areaZones', 'ambiguousTargets',
      ...('filter' in evidence ? ['filter'] : []), ...('visual' in evidence ? ['visual'] : []),
      ...('kitchenSelected' in evidence ? ['kitchenSelected'] : [])])
    && validFilter(evidence, value) && (!('filter' in evidence) || value.basis === 'estimate' || value.basis === 'correction')
    && (!('kitchenSelected' in evidence) || evidence.kitchenSelected === true)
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
      CREATE INDEX IF NOT EXISTS activity_labels ON activity_intervals(revision DESC)
        WHERE json_type(record, '$.label') IS NOT NULL;
      CREATE TABLE IF NOT EXISTS activity_prior (
        id TEXT NOT NULL, revision INTEGER NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL,
        record TEXT NOT NULL, continuity TEXT NOT NULL, PRIMARY KEY(id, revision)) STRICT;
      CREATE TABLE IF NOT EXISTS activity_crossings (
        arrival TEXT PRIMARY KEY, departure TEXT NOT NULL, departure_revision INTEGER NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS activity_departure ON activity_crossings(departure);
      CREATE TABLE IF NOT EXISTS activity_removed (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS activity_label_meta (id INTEGER PRIMARY KEY CHECK (id=1), revision INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO activity_label_meta VALUES (1, 0);`);
    initializeRevision(db, this.labelRevision());
  }
  labelRevision(): number {
    const value = this.db.prepare('SELECT revision FROM activity_label_meta WHERE id=1').get()?.revision;
    if (!integer(value)) fail('unavailable');
    return value;
  }
  changed(): void {
    this.db.prepare('UPDATE activity_label_meta SET revision=? WHERE id=1').run(advanceRevision(this.db));
  }
  examplesCurrent(revision: number): boolean {return revision === this.revision();}
  /** Current examples only. Callers retain this revision with any fitted or evaluated result. */
  examples(purpose: Purpose, period: Period): {revision: number; records: LabeledInterval[]} {
    if (!validPeriod(period)) fail('invalid-request');
    const records = this.#overlapping(period).filter((row): row is LabeledInterval =>
      row.label?.purpose === purpose && row.fromAtMs >= period.fromAtMs && row.toAtMs <= period.toAtMs);
    return {revision: this.revision(), records};
  }
  labels(params: Readonly<Record<string, string>>, nowMs: number, timeZone: string,
    config?: ActivityConfig, map?: ApartmentZonesRecord): LabelView | Coverage {
    const {selection, zones} = choices(config, map);
    if (params.zoneId !== undefined) {
      if (!selection || !zones.some(zone => zone.zoneId === params.zoneId)) fail('revision-conflict');
      const {zoneId, ...remaining} = params;
      if (!exact(remaining, ['fromAtMs', 'toAtMs'])) fail('invalid-request');
      const period = queryOf(remaining, timeZone).period ?? fail('invalid-request');
      if (period.toAtMs > nowMs) fail('invalid-request');
      return coverage(period, zoneId, selection, this.#overlapping(period));
    }
    if (Object.keys(params).some(key => key !== 'beforeRevision') ||
      params.beforeRevision !== undefined && (!/^[1-9][0-9]*$/.test(params.beforeRevision) || !integer(Number(params.beforeRevision)))) fail('invalid-request');
    const before = params.beforeRevision === undefined ? Number.MAX_SAFE_INTEGER : Number(params.beforeRevision);
    const records = this.db.prepare(`SELECT * FROM activity_intervals WHERE revision < ?
      AND json_type(record, '$.label') IS NOT NULL ORDER BY revision DESC LIMIT 51`).all(before).map(decode)
      .filter((row): row is LabeledInterval => row.label !== undefined);
    return {schema: 'activity-labels/1.0', nowMs, timeZone, selection, zones, revision: this.labelRevision(),
      historyRevision: this.revision(), more: records.length > 50,
      records: records.slice(0, 50).map(({label, ...item}) => {
        const {activity, author, coverage, purpose, source, uncertaintyMs} = label;
        return {...item, label: {activity, author, coverage, purpose, source, uncertaintyMs}};
      })};
  }
  label(input: LabelInput, now: number, config: ActivityConfig, map: ApartmentZonesRecord): void {
    const row = reference(input, now, config, map, this.#overlapping(input));
    if (!interval(row)) fail('invalid-request');
    // The same time window can leak into a test even under a different ID, zone or person.
    // Check only references, including their uncertainty. Adjacent exact windows are independent.
    const from = input.fromAtMs - input.uncertaintyMs, to = input.toAtMs + input.uncertaintyMs;
    const conflict = this.db.prepare(`SELECT 1 FROM activity_intervals WHERE json_type(record, '$.label') IS NOT NULL
      AND id<>? AND json_extract(record, '$.label.purpose')<>?
      AND end_ms + json_extract(record, '$.label.uncertaintyMs') > ?
      AND start_ms - json_extract(record, '$.label.uncertaintyMs') < ? LIMIT 1`).get(input.id, input.purpose, from, to);
    if (conflict) fail('revision-conflict');
    if (input.expectedRevision === 0) {
      this.save(row);
      return;
    }
    const current = this.#read(input.id) ?? fail('not-found');
    if (current.revision !== input.expectedRevision || !current.label) fail('revision-conflict');
    if (current.label.purpose !== input.purpose) fail('invalid-request');
    this.#replace({...row, basis: 'correction'});
  }
  #replace(row: Interval): void {
    this.db.prepare('INSERT INTO activity_prior SELECT * FROM activity_intervals WHERE id=?').run(row.id);
    this.#write({...row, revision: this.#advance()});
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
  #overlapping(period: Period, filtered: boolean | 'daily' = false): Interval[] {
    const rows = this.db.prepare(`SELECT * FROM activity_intervals
      WHERE end_ms>? AND start_ms<? AND CASE WHEN ?
        THEN json_extract(record, '$.label.purpose') IS NOT 'evaluation'
        ELSE (json_type(record, '$.evidence.filter') IS NOT NULL) = ?
          OR (? AND json_extract(record, '$.basis') IN ('reference','correction','conversation'))
        END
      ORDER BY end_ms, start_ms LIMIT 4097`).all(period.fromAtMs, period.toAtMs,
      Number(filtered === 'daily'), Number(filtered === true), Number(filtered === true));
    if (rows.length > 4096) fail('capacity');
    return rows.map(decode);
  }
  /** Only current, internally measured records can be extended by the recorder. */
  save(item: Interval, previous?: string): boolean {
    if (!interval(item) || item.revision !== 0 || item.basis === 'correction' || item.toAtMs > item.recordedAtMs) fail('invalid-message');
    const recorded = oneOf(item.basis, ['point', 'stock-zone', 'combined']) ||
      item.basis === 'estimate' && item.evidence.filter !== undefined && !item.evidence.visual;
    if (this.db.prepare('SELECT id FROM activity_removed WHERE id=?').get(item.id)) {
      if (!recorded) fail('revision-conflict');
      return false;
    }
    if (item.evidence.visual) {
      const parent = this.#read(item.continuityId);
      if (!parent || parent.basis !== 'estimate' || parent.evidence.visual || !parent.evidence.filter ||
        parent.location.zoneId !== item.location.zoneId || parent.fromAtMs > item.fromAtMs || parent.toAtMs < item.toAtMs ||
        !compatible(parent.evidence, item.evidence)) return false;
    }
    const prior = this.#read(item.id);
    if (prior && !recorded) fail('duplicate-conflict');
    if (prior && (prior.basis !== item.basis || prior.toAtMs > item.toAtMs ||
      prior.toAtMs === item.toAtMs && !(prior.evidence.filter?.reason === 'continued' && item.evidence.filter && item.evidence.filter.reason !== 'continued') ||
      prior.fromAtMs !== item.fromAtMs ||
      prior.continuityId !== item.continuityId || prior.location.zoneId !== item.location.zoneId ||
      prior.location.area !== item.location.area || prior.occupancy !== item.occupancy || !compatible(prior.evidence, item.evidence) ||
      prior.evidence.sources.length !== item.evidence.sources.length || prior.evidence.sources.some((source, index) => {
        const next = item.evidence.sources[index];
        return !next || next.sensorId !== source.sensorId || next.channel !== source.channel || next.revision < source.revision ||
          next.receivedAtMs < source.receivedAtMs || next.firstRevision !== source.firstRevision || next.firstReceivedAtMs !== source.firstReceivedAtMs;
      }))) return false;
    this.#write({...item, revision: this.#advance()});
    if (!prior && previous !== undefined && item.basis === 'estimate' && !item.evidence.visual) {
      const before = this.#read(previous);
      if (before?.basis === 'estimate' && before.evidence.filter?.reason === 'departure') {
        this.db.prepare('INSERT INTO activity_crossings VALUES (?, ?, ?)').run(item.id, before.id, before.revision);
      }
    }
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
    if (edit.action !== 'delete' && (current.label || edit.replacement.toAtMs > now)) fail('invalid-request');
    if (current.evidence.filter && !current.evidence.visual) {
      this.db.prepare('DELETE FROM activity_crossings WHERE departure=? OR arrival=?').run(current.id, current.id);
      // Only unreviewed hints depend on this visit. Preserve separate operator corrections.
      this.db.prepare(`DELETE FROM activity_intervals WHERE continuity=? AND id<>?
        AND json_extract(record, '$.basis')='estimate' AND json_type(record, '$.evidence.visual') IS NOT NULL`)
        .run(current.continuityId, current.id);
    }
    if (edit.action === 'delete') {
      this.db.prepare('DELETE FROM activity_prior WHERE id=?').run(edit.id);
      this.db.prepare('DELETE FROM activity_intervals WHERE id=?').run(edit.id);
      this.db.prepare('INSERT INTO activity_removed VALUES (?)').run(edit.id);
      this.#advance();
      return;
    }
    this.#replace({...current, ...edit.replacement, basis: 'correction', recordedAtMs: now});
  }
  #evidence(period: Period, singleOccupant: boolean, filtered: boolean | 'daily', selected?: ReadonlySet<string>) {
    let rows = this.#overlapping(period, filtered);
    let attribution: Interval[] | undefined;
    if (singleOccupant) {
      // Assess the whole label even when the requested day cuts through it.
      const evidenceWindow = {...period};
      for (const row of rows) if (row.association === 'one-human' && (!selected || selected.has(row.id))) {
        evidenceWindow.fromAtMs = Math.min(evidenceWindow.fromAtMs, row.fromAtMs);
        evidenceWindow.toAtMs = Math.max(evidenceWindow.toAtMs, row.toAtMs);
      }
      if (evidenceWindow.fromAtMs !== period.fromAtMs || evidenceWindow.toAtMs !== period.toAtMs) rows = this.#overlapping(evidenceWindow, filtered);
      // Raw contradictions still disqualify attribution. They never add time to the filtered view.
      if (filtered === true && rows.some(row => row.association === 'one-human')) {
        attribution = rows.concat(this.#overlapping(evidenceWindow).filter(row =>
          row.basis === 'point' || row.basis === 'combined' || row.basis === 'stock-zone'));
      }
    }
    return {rows, attribution};
  }
  /** Both a live suggestion and a historical path must respect the
   * latest committed vacancies, including edits to closed raw visits. */
  vacancies(period: Period, zones: ReadonlySet<string>): Vacancies {
    const result: Vacancies = new Map();
    if (zones.size === 0) return result;
    const rows = this.db.prepare(`SELECT * FROM activity_intervals
      WHERE end_ms>? AND start_ms<? AND json_extract(record,'$.occupancy')='vacant'
        AND json_extract(record,'$.location.zoneId') IN (SELECT value FROM json_each(?))
      ORDER BY end_ms, start_ms LIMIT 4097`).all(period.fromAtMs, period.toAtMs, JSON.stringify([...zones]));
    if (rows.length > 4096) fail('capacity');
    for (const row of rows.map(decode).sort((a, b) => a.fromAtMs - b.fromAtMs)) {
      const key = row.location.zoneId;
      const gaps = result.get(key) ?? [];
      const last = gaps.at(-1);
      if (last && last.toAtMs >= row.fromAtMs) last.toAtMs = Math.max(last.toAtMs, row.toAtMs);
      else gaps.push({fromAtMs: row.fromAtMs, toAtMs: row.toAtMs});
      result.set(key, gaps);
    }
    return result;
  }
  #pacing(period: Period) {
    const window = {fromAtMs: Math.max(0, period.fromAtMs - pathLimitMs), toAtMs: period.toAtMs + pathLimitMs};
    const steps: Step[] = this.db.prepare(`SELECT i.*, p.id AS previous FROM activity_intervals i
      LEFT JOIN activity_crossings c ON c.arrival=i.id
      LEFT JOIN activity_intervals p ON p.id=c.departure AND p.revision=c.departure_revision
      WHERE i.end_ms>? AND i.start_ms<? AND json_extract(i.record, '$.basis')='estimate'
        AND json_type(i.record, '$.evidence.visual') IS NULL
      ORDER BY i.start_ms, i.id LIMIT 4097`).all(window.fromAtMs, window.toAtMs)
      .map(row => ({row: decode(row), ...(typeof row.previous === 'string' ? {previous: row.previous} : {})}));
    if (steps.length > 4096) fail('capacity');
    const zones = new Set(steps.map(({row}) => row.location.zoneId));
    return pacing(period, steps, this.vacancies(window, zones));
  }
  measures(params: Readonly<Record<string, string>>, timeZone: string, singleOccupant = false) {
    const {period} = queryOf(params, timeZone);
    if (!period) fail('invalid-request');
    // Only labels in the request can require extended attribution. An
    // adjacent kitchen visit needs at most one dwell threshold per side.
    const {rows} = this.#evidence(period, singleOccupant, 'daily');
    const selected = rows.filter(row => row.toAtMs > period.fromAtMs && row.fromAtMs < period.toAtMs);
    const kitchen = selected.filter(row => row.location.area === 'kitchen' && row.basis !== 'estimate' && row.occupancy === 'occupied');
    const window = {...period};
    if (kitchen.some(row => row.fromAtMs <= period.fromAtMs)) window.fromAtMs = Math.max(0, period.fromAtMs - kitchenMs);
    if (kitchen.some(row => row.toAtMs >= period.toAtMs)) window.toAtMs += kitchenMs;
    if (window.fromAtMs < period.fromAtMs || window.toAtMs > period.toAtMs) {
      const adjacent = this.db.prepare(`SELECT * FROM activity_intervals
        WHERE end_ms>? AND start_ms<? AND (end_ms<=? OR start_ms>=?)
          AND json_extract(record,'$.label.purpose') IS NOT 'evaluation'
          AND (json_extract(record,'$.location.area')='kitchen' OR json_extract(record,'$.association')='confirmed-owner')
        ORDER BY end_ms, start_ms LIMIT 4097`).all(window.fromAtMs, window.toAtMs, period.fromAtMs, period.toAtMs);
      if (adjacent.length > 4096) fail('capacity');
      selected.push(...adjacent.map(decode));
    }
    const context = currentContext(window, selected, singleOccupant, rows);
    return measurements(period, context, this.#pacing(period), this.revision(), timeZone);
  }
  document(params: Readonly<Record<string, string>>, timeZone: string, singleOccupant: boolean): ActivityDocument {
    const {mode, ...fields} = params;
    if (mode !== undefined && mode !== 'filtered') fail('invalid-request');
    const q = queryOf(fields, timeZone);
    const focus = q.session === undefined ? undefined : this.#read(q.session) ?? fail('not-found');
    const filtered = mode === 'filtered' || focus?.evidence.filter !== undefined;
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
    const {rows, attribution} = this.#evidence(period, singleOccupant, filtered, selected);
    const result = answer(period, rows, this.revision(), timeZone, singleOccupant, selected, attribution);
    if (filtered) result.mode = 'filtered';
    if (q.view !== 'summary') {
      const prior = this.db.prepare(`SELECT p.* FROM activity_prior p JOIN activity_intervals i ON p.id=i.id
        WHERE i.end_ms>? AND i.start_ms<? ORDER BY p.revision LIMIT 4097`).all(period.fromAtMs, period.toAtMs);
      if (prior.length > 4096) fail('capacity');
      const included = new Set(rows.map(row => row.id));
      const originals = prior.map(decode).filter(item => included.has(item.id) && (!selected || selected.has(item.id)));
      result.corrections = q.view === 'inspect' && focus ? originals : originals
        .filter(item => item.toAtMs > period.fromAtMs && item.fromAtMs < period.toAtMs).map(item => clipped(item, period));
    }
    return result;
  }
}
