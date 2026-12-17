import React, {useRef, useState} from 'react';
import type {FrontendContext} from '@jimmie-potts/sdk/frontend';
import {BASE_AREAS, type ActivityMeasures as Measures, type LabelView} from '../activity/contract.js';
import {localDate} from '../local-day.js';
import {duration} from './activity-model.js';

function summary(value: unknown, view: LabelView): value is Measures {
  const item = value as Measures | undefined;
  if (!item || item.schema !== 'activity-measures/1.0' || item.timeZone !== view.timeZone ||
    !Number.isSafeInteger(item.revision) || item.revision < view.historyRevision) return false;
  const {kitchen, cooking, pacing, places} = item;
  const length = item.toAtMs - item.fromAtMs;
  return Number.isSafeInteger(item.fromAtMs) && Number.isSafeInteger(item.toAtMs) && length > 0 &&
    BASE_AREAS.every(area => {
      const row = (places as Partial<Measures['places']> | undefined)?.[area];
      return row !== undefined && [row.ownerSittingMs, row.sittingMs, row.estimatedSittingMs, row.assumedOwnerSittingMs,
        row.presenceMs, row.reportedPresenceMs, row.unknownMs].every(v => Number.isSafeInteger(v) && v >= 0 && v <= length) &&
        row.ownerSittingMs <= row.sittingMs && row.reportedPresenceMs <= row.presenceMs;
    }) &&
    [kitchen?.presenceMs, kitchen?.reportedMs, kitchen?.unknownMs, cooking?.activeMs, cooking?.elapsedMs,
      cooking?.ownerActiveMs, cooking?.ownerElapsedMs, cooking?.unknownMs, pacing?.estimatedMs, pacing?.coveredMs]
      .every(v => Number.isSafeInteger(v) && v >= 0 && v <= length) &&
    ['supported', 'unknown', 'excluded'].includes(cooking.status) && ['estimated', 'unknown', 'no-pattern'].includes(pacing.status) &&
    kitchen.reportedMs <= kitchen.presenceMs && kitchen.unknownMs + kitchen.presenceMs <= length &&
    cooking.ownerActiveMs <= cooking.activeMs && cooking.activeMs <= cooking.elapsedMs && cooking.ownerElapsedMs <= cooking.elapsedMs &&
    cooking.unknownMs + cooking.elapsedMs <= length && pacing.estimatedMs <= pacing.coveredMs;
}

const placeNames = {couch: 'Couch', desk: 'Desk', floor: 'Floor'};

function Sitting({places}: Pick<Measures, 'places'>) {
  return <section className="activity-sitting" aria-label="Sitting by place">
    <h3>Sitting by place</h3>
    <dl className="activity-totals">{BASE_AREAS.map(area => {
      const row = places[area];
      return <div key={area}>
        <dt>{placeNames[area]}</dt>
        <dd>{row.sittingMs > 0 ? duration(row.sittingMs) : 'Unconfirmed'}</dd>
        {row.sittingMs > 0 && <dd className="hint">Marked as me · {duration(row.ownerSittingMs)}</dd>}
        {row.estimatedSittingMs > 0 && <dd className="hint">Estimated sitting · {duration(row.estimatedSittingMs)}</dd>}
        {row.assumedOwnerSittingMs > 0 && <dd className="hint">Assumed to be me · {duration(row.assumedOwnerSittingMs)}</dd>}
        <dd className="hint">Sensor presence · {duration(row.reportedPresenceMs)}</dd>
        <dd className="hint">Location unknown · {duration(row.unknownMs)}</dd>
      </div>;
    })}</dl>
    <p className="hint">Sitting totals include all people. Estimates and single-occupant assumptions are shown separately. A sensor location alone cannot confirm sitting.</p>
  </section>;
}

function Totals({value}: {value: Measures}) {
  const {kitchen, cooking, pacing} = value;
  const unknown = 'Unknown';
  const results = [
    ['Kitchen presence', kitchen.presenceMs > 0 || kitchen.unknownMs === 0 ? duration(kitchen.presenceMs) : unknown],
    ['Hands-on cooking', cooking.status === 'unknown' ? unknown : duration(cooking.activeMs)],
    ['Cooking including waits', cooking.status === 'unknown' ? unknown : duration(cooking.elapsedMs)],
    ['Estimated pacing', pacing.estimatedMs > 0 ? duration(pacing.estimatedMs) : pacing.status === 'no-pattern' ? 'No pattern' : unknown],
  ] as const;
  return <>
    <Sitting places={value.places}/>
    <h3>Kitchen and movement</h3>
    <dl className="activity-totals">{results.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
    <p className="hint">{kitchen.reportedMs > 0 ? 'Sensors reported ' + duration(kitchen.reportedMs) + ' in the kitchen.' :
      'No kitchen presence was reported by sensors.'}
      {' '}Kitchen presence is unknown for {duration(kitchen.unknownMs)} of this day.
    </p>
    <p className="hint">Cooking is unknown for {duration(cooking.unknownMs)}. Only confirmed waits add elapsed time.
      {' '}Pacing coverage · {duration(pacing.coveredMs)}.</p>
    {cooking.elapsedMs > 0 && <p>Marked as me · {duration(cooking.ownerActiveMs)} hands-on · {duration(cooking.ownerElapsedMs)} including waits</p>}
    <p className="hint">Totals include all people. Pacing is an anonymous estimate. Independent test observations are excluded.</p>
  </>;
}

/** A deliberate snapshot. Unmount on loss of the synchronized owner or a label change. */
export function ActivityDay({api, view}: {api: FrontendContext['api']; view: LabelView}) {
  const [day, setDay] = useState(() => localDate(view.nowMs, view.timeZone));
  const [result, setResult] = useState<Measures | 'pending' | 'failed'>();
  const generation = useRef(0);
  const show = async () => {
    const current = ++generation.current;
    setResult('pending');
    try {
      const value = await api.read('/modules/companions/content/activity-measures?day=' + encodeURIComponent(day));
      if (current !== generation.current) return;
      if (!summary(value, view) || localDate(value.fromAtMs, view.timeZone) !== day) throw new Error();
      setResult(value);
    } catch {if (current === generation.current) setResult('failed');}
  };
  return <section className="card activity-panel activity-day" aria-label="Daily activity">
    <div className="activity-line">
      <h2>Daily activity</h2>
      <div className="activity-actions">
        <label>Activity date<input type="date" value={day} onChange={event => {
          generation.current++; setResult(undefined); setDay(event.currentTarget.value);
        }}/></label>
        <button disabled={day === '' || result === 'pending'} onClick={() => void show()}>Show totals</button>
      </div>
    </div>
    <p className="hint">Full day in {view.timeZone.replaceAll('_', ' ')}. Select Show totals to update this snapshot.</p>
    <div aria-live="polite">
      {result === 'failed' && <p>Totals unavailable. Check the date and connection.</p>}
      {result === 'pending' && <p>Reading activity…</p>}
      {typeof result === 'object' && <Totals value={result}/>}
    </div>
  </section>;
}
