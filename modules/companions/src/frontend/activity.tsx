import React, {useEffect, useRef, useState} from 'react';
import type {FrontendCommand, FrontendContext} from '@jimmie-potts/sdk/frontend';
import {activityOf} from '../activity/contract.js';
import type {ActivityDocument, Coverage, CoverageTotals, LabelInput, LabelSummary, LabelView} from '../activity/contract.js';
import {activities, draft, duration, instant, localInput, marginMs, people, postures, purposes, sameMap} from './activity-model.js';
import {labelsPath, readLabels, useLabels} from './activity-feed.js';
import {ActivityDay} from './activity-day.js';
import './activity.css';

type Editor = {value: LabelInput; from: string; to: string; margin: string; editing: boolean; review?: Coverage | undefined};
type Pending = {request: string; id: string; previous: number; deletion: boolean; revision: number; checking?: boolean};
type Timer = {start: number; monotonic: number; wall: number};
type Props = {context: FrontendContext; command: FrontendCommand};
function editor(view: LabelView, row?: LabelSummary): Editor | undefined {
  if (!view.selection || view.zones.length === 0) return undefined;
  const value = draft(view, view.selection, row);
  return {value, from: row ? localInput(row.fromAtMs) : '', to: row ? localInput(row.toAtMs) : '',
    margin: String(value.uncertaintyMs / 1000), editing: !!row};
}
function Options<T extends string>({name, labels, value, set, disabled}: {
  name: string; labels: Record<T, string>; value: T; set: (value: T) => void; disabled?: boolean;
}): React.JSX.Element {
  return <label>{name}<select value={value} disabled={disabled} onChange={event => set(event.currentTarget.value as T)}>
    {(Object.keys(labels) as T[]).map(key => <option value={key} key={key}>{labels[key]}</option>)}
  </select></label>;
}

function CoverageSummary({review, length}: {review: CoverageTotals; length: number}): React.JSX.Element {
  return <>
    {review.reportedMs > 0 && <span>Presence reported for {duration(review.reportedMs)}</span>}
    {review.vacantMs > 0 && <span>Vacancy reported for {duration(review.vacantMs)}</span>}
    {review.conflictingMs > 0 && <span>Conflicting reports for {duration(review.conflictingMs)}</span>}
    {review.missingMs > 0 && <span>{review.missingMs === length
      ? 'No sensor coverage' : 'No sensor reports for ' + duration(review.missingMs)}</span>}
  </>;
}

function Labeling({context, command}: Props): React.JSX.Element {
  const [before, setBefore] = useState<number>();
  const {view, current, failed, refresh} = useLabels(context, before);
  const [form, setForm] = useState<Editor>();
  const [timer, setTimer] = useState<Timer>();
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<Pending>();
  const [removing, setRemoving] = useState<{id: string; revision: number}>();
  const [reading, setReading] = useState(false);
  const generation = useRef(0);
  const active = current && context.control && context.operationsLive;
  const locked = !active || command.locked || pending !== undefined || reading;
  const measuring = !!timer || reading;
  const currentMap = view !== undefined && form !== undefined && sameMap(form.value.selection, view.selection);
  const selected = currentMap && view.zones.some(zone => zone.zoneId === form.value.zoneId);
  const value = form?.value;
  useEffect(() => {
    if (view && current && !form) setForm(editor(view));
  }, [view, current, form]);
  useEffect(() => {
    const invalidate = () => {generation.current++;};
    if (!active) setRemoving(undefined);
    if (!active || !selected) {
      generation.current++;
      setReading(false);
      if (timer) {
        setTimer(undefined);
        setForm(old => old && {...old, to: '', editing: true, review: undefined});
        setNotice('Timer interrupted. Enter the end time yourself or cancel.');
      }
    }
    return invalidate;
  }, [active, timer, selected]);
  useEffect(() => {
    if (!timer) return;
    const tick = () => setElapsed(Math.max(0, performance.now() - timer.monotonic));
    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [timer]);
  useEffect(() => {
    if (!pending || !view) return;
    const phase = command.phase;
    if (phase?.kind === 'not-sent' || pending.request === command.requestId &&
      (phase?.kind === 'refused' || phase?.kind === 'expired' || phase?.kind === 'completed' && phase.result === 'failed')) {
      setPending(undefined); setRemoving(undefined);
      if (phase.kind === 'refused' && phase.code === 'revision-conflict') refresh();
      setNotice(phase.kind === 'refused' && phase.code === 'revision-conflict'
        ? 'The map or record changed, or this period overlaps a different use. Check the saved observations before retrying.'
        : command.text);
      setForm(old => old && {...old, review: undefined});
      return;
    }
    if (command.requestId !== pending.request || phase?.kind !== 'completed' || phase.result !== 'succeeded') return;
    // Reconcile against a read started after completion, even when another edit overtook this result.
    if (pending.checking !== true) {setPending({...pending, checking: true}); refresh(); return;}
    if (!current || view.revision <= pending.revision || before !== undefined) return;
    const saved = view.records.find(row => row.id === pending.id);
    if (pending.deletion) setNotice('Observation removed.');
    else if (!saved || saved.revision <= pending.previous) setNotice('Save completed. This observation is no longer in the latest records.');
    else setNotice(pending.previous === 0 ? 'Observation saved.' : 'Changes saved.');
    setPending(undefined); setRemoving(undefined); setForm(editor(view));
  }, [view, current, command.phase, command.requestId, command.text, before, pending, refresh]);

  const edit = (change: Partial<LabelInput>, fields: Partial<Editor> = {}) => {
    if (!form) return;
    setRemoving(undefined); setNotice(''); setForm({...form, ...fields, review: undefined, value: {...form.value, ...change}});
  };
  const cancel = () => {
    generation.current++; setTimer(undefined); setReading(false); setRemoving(undefined);
    setForm(view ? editor(view) : undefined); setNotice('Draft discarded.');
  };
  const check = async (next: Editor, request: number) => {
    const fromAtMs = instant(next.from, next.value.fromAtMs), toAtMs = instant(next.to, next.value.toAtMs);
    const uncertaintyMs = marginMs(next.margin);
    if (fromAtMs === undefined || toAtMs === undefined || toAtMs <= fromAtMs || uncertaintyMs === undefined) {
      setNotice('Enter valid, unambiguous times in order and a margin between 0 and 86,400 seconds.'); return;
    }
    const query = new URLSearchParams({zoneId: next.value.zoneId, fromAtMs: String(fromAtMs), toAtMs: String(toAtMs)});
    const review = await context.api.read(labelsPath + '?' + query.toString()) as Coverage;
    if (request !== generation.current) return;
    if (!sameMap(next.value.selection, review.selection)) {refresh(); setNotice('The map changed. Check your selection.'); return;}
    if (review.schema !== 'activity-coverage/1.0' || review.zoneId !== next.value.zoneId ||
      review.fromAtMs !== fromAtMs || review.toAtMs !== toAtMs ||
      [review.reportedMs, review.vacantMs, review.conflictingMs, review.missingMs].some(ms => !Number.isSafeInteger(ms) || ms < 0) ||
      review.reportedMs + review.vacantMs + review.conflictingMs + review.missingMs !== toAtMs - fromAtMs) throw new Error();
    setForm({...next, editing: true, review, value: {...next.value, fromAtMs, toAtMs, uncertaintyMs}});
  };
  const mark = async (action: 'start' | 'stop' | 'review') => {
    if (!form || locked || !selected) return;
    const request = ++generation.current;
    setRemoving(undefined); setNotice(''); setReading(true);
    try {
      if (action === 'review') {await check(form, request); return;}
      const fresh = await readLabels(context.api);
      if (request !== generation.current) return;
      if (!sameMap(form.value.selection, fresh.selection)) {refresh(); setNotice('The map changed. Check your selection.'); return;}
      if (action === 'start') {
        setForm({...form, from: localInput(fresh.nowMs), value: {...form.value, fromAtMs: fresh.nowMs}});
        setTimer({start: fresh.nowMs, monotonic: performance.now(), wall: Date.now()});
      } else if (timer) {
        const measured = fresh.nowMs - timer.start;
        if (measured <= 0 || Math.abs(measured - (performance.now() - timer.monotonic)) > 3000 ||
          Math.abs(measured - (Date.now() - timer.wall)) > 3000) {
          setTimer(undefined); edit({}, {editing: true, to: ''});
          setNotice('The clock changed. Check both times before saving.'); return;
        }
        const stopped = {...form, editing: true, to: localInput(fresh.nowMs), value: {...form.value, toAtMs: fresh.nowMs}};
        setForm(stopped);
        await check(stopped, request);
      }
    } catch {
      if (request === generation.current) {
        refresh();
        setNotice('Could not verify the time or coverage. Check the dates, connection and selected place.');
      }
    } finally {
      if (request === generation.current) {
        if (action === 'stop') {setTimer(undefined); setForm(old => old && {...old, editing: true});}
        setReading(false);
      }
    }
  };
  const send = (input: LabelInput | {action: 'delete'; id: string; expectedRevision: number}) => {
    if (locked || !view) return;
    const requestId = crypto.randomUUID();
    setPending({request: requestId, id: input.id, deletion: input.action === 'delete', previous: input.expectedRevision, revision: view.revision});
    setNotice(''); setBefore(undefined);
    void command.run({family: 'assistant-input', target: 'activity', requestId,
      upload: {name: 'activity.json', file: new Blob([JSON.stringify(input)], {type: 'application/json'})}});
  };
  const saveFile = async (row: LabelSummary) => {
    try {
      const doc = await context.api.read('/modules/companions/content/activity-history?view=export&session=' + encodeURIComponent(row.id)) as ActivityDocument;
      if (doc.schema !== 'activity-history/1.0' || !doc.intervals.some(item => item.id === row.id && item.revision === row.revision)) throw new Error();
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([JSON.stringify(doc)], {type: 'application/json'}));
      link.href = url; link.download = 'activity.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {setNotice('Export unavailable. Refresh and check the current revision.');}
  };
  const review = selected ? form.review : undefined;
  return <section className="activity-page" aria-label="Activity journal">
    {current && view && <ActivityDay api={context.api} view={view} key={view.revision}/>}
    <article className="card activity-panel" id="activity-editor" tabIndex={-1}>
      <div className="activity-line"><h2>{timer ? 'Timing a visit' : (value?.expectedRevision ?? 0) > 0 ? 'Edit observation' : 'Record an observation'}</h2>
        <span className="activity-tag">Private</span></div>
      {!current && <p role="status">{failed ? 'Activity history is unavailable.' : 'Waiting for current activity records.'}</p>}
      {!context.control && <p>Read-only access. An operator can record observations.</p>}
      {view && context.control && !form && <p>Select activity zones in the private Companions configuration and check the apartment map.</p>}
      {form && value && view && context.control && <>
        <fieldset disabled={locked || !!timer} className="activity-fields">
          <label>Place<select disabled={!currentMap} value={selected ? value.zoneId : ''} onChange={e => edit({zoneId: e.target.value})}>
            <option value="" disabled>Choose a place</option>
            {view.zones.map(zone => <option key={zone.zoneId} value={zone.zoneId}>{zone.name}</option>)}
          </select></label>
          <Options name="Activity" labels={activities} value={value.activity} set={activity => edit({activity})}/>
          <Options name="Posture" labels={postures} value={value.posture} set={posture => edit({posture})}/>
          <Options name="Person" labels={people} value={value.association} set={association => edit({association})}/>
          <Options name="Use for" labels={purposes} value={value.purpose} disabled={value.expectedRevision !== 0} set={purpose => edit({purpose})}/>
          {form.editing && <div className="activity-times">
            <label>Start time<input type="datetime-local" step="0.001" value={form.from} onChange={e => edit({}, {from: e.target.value})}/></label>
            <label>End time<input type="datetime-local" step="0.001" value={form.to} onChange={e => edit({}, {to: e.target.value})}/></label>
            <label>Timing uncertainty (seconds)<input type="number" min="0" max="86400" step="0.001" value={form.margin} onChange={e => edit({}, {margin: e.target.value})}/></label>
          </div>}
        </fieldset>
        {form.editing && <p className="hint">Times use {Intl.DateTimeFormat().resolvedOptions().timeZone}. Approximate entries stay out of exact totals.</p>}
        {value.purpose === 'evaluation' && <p className="hint">Reserved for independent testing. Bunny won’t use this example for calibration.</p>}
        {!currentMap && current && <div className="activity-actions">
          <p role="alert">Your map changed. Choose a place again to keep this draft.</p>
          {view.selection && view.zones.length > 0 && <button disabled={locked} onClick={() => {
            if (view.selection) edit({selection: view.selection, zoneId: ''});
          }}>Use current map</button>}
        </div>}
        {timer && <strong className="activity-timer">{duration(elapsed)}</strong>}
        {!form.editing && !timer && <p className="hint">Keep this page open while timing. You’ll review the visit before saving.</p>}
        {review && <div className="activity-summary">
          <strong>{duration(review.toAtMs - review.fromAtMs)}</strong>
          <CoverageSummary review={review} length={review.toAtMs - review.fromAtMs}/>
          <span className="hint">Saved sensor reports for this place. Recent readings may still be pending.</span>
        </div>}
        <div className="activity-actions">
          {timer ? <button className="companion-primary" disabled={locked} onClick={() => void mark('stop')}>Stop timer</button>
            : form.editing ? review ? <button className="companion-primary" disabled={locked || !selected} onClick={() => send(value)}>
              {value.expectedRevision > 0 ? 'Save changes' : 'Save observation'}</button>
              : <button className="companion-primary" disabled={locked || !selected} onClick={() => void mark('review')}>Review</button>
              : <><button className="companion-primary" disabled={locked || !selected} onClick={() => void mark('start')}>Start timer</button>
                <button disabled={locked} onClick={() => edit({}, {editing: true})}>Add past visit</button></>}
          {(timer || form.editing || !selected) && <button disabled={!!pending} onClick={cancel}>Cancel</button>}
        </div>
      </>}
      {notice !== '' && <p role="status">{notice}</p>}
      {(pending || command.locked) && <p role="status">{command.phase !== undefined ? command.text : 'Checking the current record…'}</p>}
    </article>
    <article className="card activity-panel">
      <div className="activity-line"><h2>Saved observations</h2><button disabled={measuring} onClick={refresh}>Refresh</button></div>
      {current && view?.records.length === 0 && <p className="hint">No observations on this page.</p>}
      {view?.records.map(row => <section className="activity-entry" key={row.id}>
        <div className="activity-line"><strong>{sameMap(row.evidence, view.selection) ? view.zones.find(zone => zone.zoneId === row.location.zoneId)?.name ?? row.location.zoneId : row.location.zoneId}</strong>
          <strong>{duration(row.toAtMs - row.fromAtMs)}</strong></div>
        <p>{activities[activityOf(row)]} · {postures[row.posture]} · {row.association === 'assumed-owner' ? 'Unconfirmed' : people[row.association]}</p>
        <p className="hint">{new Date(row.fromAtMs).toLocaleString()} · {purposes[row.label.purpose]} · Manual</p>
        {row.evidence.sources.length > 0 && <p className="hint">Sensor sources at save time · {row.evidence.sources.length}</p>}
        <div className="activity-coverage"><CoverageSummary review={row.label.coverage} length={row.toAtMs - row.fromAtMs}/></div>
        {!sameMap(row.evidence, view.selection) && <p className="hint">Earlier map. Export to inspect the original selection.</p>}
        {row.label.uncertaintyMs > 0 && <p>Approximate · ±{duration(row.label.uncertaintyMs)}</p>}
        <div className="activity-actions">
          {context.control && <button disabled={locked || !!timer || form?.editing === true || !view.selection || view.zones.length === 0} onClick={() => {
            setForm(editor(view, row)); setNotice(''); setRemoving(undefined);
            document.getElementById('activity-editor')?.focus();
          }}>Edit</button>}
          <button disabled={!current} onClick={() => void saveFile(row)}>Export</button>
          {context.control && (removing?.id === row.id && removing.revision === row.revision && !timer && form?.editing !== true ? <>
            <button disabled={locked} onClick={() => send({action: 'delete', id: removing.id, expectedRevision: removing.revision})}>Confirm deletion</button>
            <button onClick={() => setRemoving(undefined)}>Keep</button>
          </> : <button disabled={locked || !!timer || form?.editing === true} onClick={() => setRemoving({id: row.id, revision: row.revision})}>Delete</button>)}
        </div>
      </section>)}
      <div className="activity-actions">
        {before !== undefined && <button disabled={measuring || !!pending} onClick={() => {setRemoving(undefined); setBefore(undefined);}}>Latest</button>}
        {view?.more === true && <button disabled={measuring || !!pending} onClick={() => {setRemoving(undefined); setBefore(view.records.at(-1)?.revision);}}>Older</button>}
      </div>
    </article>
  </section>;
}

export function ActivityPage({context}: {context: FrontendContext}): React.JSX.Element {
  const {Command} = context.ui;
  return <Command context={context} target="activity" attemptKey="companions/activity">
    {command => <Labeling context={context} command={command}/>}
  </Command>;
}
