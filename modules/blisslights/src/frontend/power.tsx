import React, {useId, useState} from 'react';
import {deadline, maxMinutes, validMinutes, type PowerEdit, type Timers} from '../timers.js';

function localTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {weekday: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit'});
}

export function timerSummary(timers: Timers, now: number): string {
  const due = deadline(timers);
  if (due === null) return timers.enabled ? 'Auto-off after ' + timers.minutes + ' min each run' : 'Auto-off disabled';
  if (due <= now) return 'Deadline reached. Refresh to check power.';
  return (timers.wakeAtMs === null ? 'Turns off at ' : 'Turns on at ') + localTime(due) +
    ' · ' + Math.ceil((due - now) / 60000) + ' min left';
}

type Props = {
  timers: Timers; standby: boolean; now: number; disabled: boolean; send: (edit: PowerEdit) => void;
};

function Limit({timers, standby, now, disabled, send}: Props) {
  const [enabled, setEnabled] = useState(timers.enabled);
  const [draft, setDraft] = useState(String(timers.minutes));
  const minutes = Number(draft);
  const valid = validMinutes(minutes);
  const changed = timers.enabled !== enabled || timers.minutes !== minutes;
  const start = timers.startedAtMs;
  return <fieldset disabled={disabled}>
    <label className="sky-toggle"><input type="checkbox" aria-label="Enable maximum on time"
      checked={enabled} onChange={e => setEnabled(e.target.checked)}/>Maximum on time</label>
    <p>The limit applies every time you turn on the simulator. Changing it keeps the original start time.</p>
    {start !== null && <p>On since {localTime(start)}</p>}
    <label>Duration <span><input type="number" min="1" max={maxMinutes} step="1" aria-label="Maximum on time (minutes)"
      value={draft} onChange={e => setDraft(e.target.value)}/> minutes</span></label>
    {enabled && valid && changed && !standby && (start === null || start + minutes * 60000 <= now) &&
      <p role="status">Saving this limit will turn the simulator off now.</p>}
    <button disabled={!valid || !changed} onClick={() => send({action: 'set-limit', enabled, minutes})}>Save limit</button>
  </fieldset>;
}

function Wake({timers, send, disabled}: Props) {
  const [draft, setDraft] = useState('30');
  const minutes = Number(draft);
  const scheduled = timers.wakeAtMs !== null;
  return <fieldset disabled={disabled}>
    <label>Turn on after <span><input type="number" min="1" max={maxMinutes} step="1" aria-label="Turn on after (minutes)"
      value={draft} onChange={e => setDraft(e.target.value)}/> minutes</span></label>
    <button disabled={!validMinutes(minutes)} onClick={() => send({action: 'delay-on', minutes})}>
      {scheduled ? 'Replace delayed On' : 'Schedule On'}</button>
    {scheduled && <button onClick={() => send({action: 'cancel-on'})}>Cancel delayed On</button>}
    {scheduled && <p>Turning on now cancels the delayed start.</p>}
  </fieldset>;
}

export function SimulatorPower(props: Props & {revision: number}) {
  const {timers, standby, disabled, now, send, revision} = props;
  const [tab, setTab] = useState('Power');
  const id = useId();
  return <section className="sky-timers" aria-label="Simulator power and timers">
    <strong>Simulator power · {standby ? 'Off' : 'On'}</strong>
    <p>{timerSummary(timers, now)}</p>
    <div role="tablist" aria-label="Simulator controls">
      {['Power', 'Auto-off'].map((name, i) => <button key={name} id={id + i} role="tab" aria-selected={tab === name}
        aria-controls={id + 'panel' + i} tabIndex={tab === name ? 0 : -1} onClick={() => setTab(name)}
        onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - i;
          setTab(next === 0 ? 'Power' : 'Auto-off');
          document.getElementById(id + next)?.focus();
        }}>{name}</button>)}
    </div>
    <div role="tabpanel" id={id + 'panel0'} aria-labelledby={id + '0'} hidden={tab !== 'Power'}>
      <button disabled={disabled} onClick={() => send({action: 'set-power', enabled: standby})}>
        {standby ? 'Turn on' : 'Turn off'}</button>
      {standby && <Wake key={revision} {...props}/>}
    </div>
    <div role="tabpanel" id={id + 'panel1'} aria-labelledby={id + '1'} hidden={tab !== 'Auto-off'}>
      <Limit key={revision} {...props}/>
    </div>
  </section>;
}
