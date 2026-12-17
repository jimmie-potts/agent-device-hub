import {deadline, isTimer} from '../timers.js';
import {SimulatorPower, timerSummary} from './power.js';
import React, {useEffect, useState} from 'react';
import type {FrontendCommand, FrontendContext, FrontendContribution} from '@jimmie-potts/sdk/frontend';
import {followCopy} from '@jimmie-potts/sdk/remote';
import type {LibraryEdit} from '../effects.js';
import {LookChoices} from './looks.js';
import {LightingEditor} from './lighting.js';
import {editable, freshMs, supportsBreathing, target, type Action, type Edit, type Settings, type State} from '../contract.js';
import './rotation.css';

function ageLabel(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes > 0) return minutes === 1 ? '1 minute ago' : minutes + ' minutes ago';
  return seconds === 0 ? 'just now' : seconds === 1 ? '1 second ago' : seconds + ' seconds ago';
}

const channels = [
  ['red', 'Red'], ['green', 'Green'], ['blue', 'Blue'], ['stars', 'Stars'],
  ['motor', 'Motor'], ['brightness', 'Brightness'], ['breathing', 'Breathing'],
] as const;

function Readings({settings, current}: {settings: Settings; current: boolean}): React.JSX.Element {
  return <div className="sky-lite-readings">
    <h3>{current ? 'Projector settings' : 'Last known settings'} <span>Raw values · 0–255</span></h3>
    <dl>{channels.map(([key, name]) =>
      <div key={key}><dt>{name}</dt><dd>{settings[key]}</dd></div>)}</dl>
  </div>;
}

function restriction(settings: Settings): string {
  if (settings.breathing === 1) return 'Breathing is active.';
  if (settings.breathing !== 0) return 'The breathing setting is unsupported.';
  if (settings.brightness === 0) return 'Brightness is zero.';
  return 'No light channels are active.';
}

function MotorLevel({current, disabled, submit}: {
  current: number; disabled: boolean; submit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(current));
  const level = Number(draft);
  const valid = Number.isInteger(level) && level >= 1 && level <= 255 && level !== current;
  return <div className="sky-lite-motor">
    <div className="sky-lite-actions">
      <label>Motor level<input type="number" min={1} max={255} step={1} inputMode="numeric"
        value={draft} disabled={disabled} aria-describedby="motor-help" onChange={e => setDraft(e.currentTarget.value)}/></label>
      <button disabled={disabled || !valid} onClick={() => submit(level)}>Set level</button>
    </div>
    <p id="motor-help">Choose 1–255. The level is a device setting. Actual speed may vary. Setting a level discards unsent lighting edits.</p>
  </div>;
}

function Page({context}: {context: FrontendContext}): React.JSX.Element {
  const {api, connected, ui: {Command}} = context;
  const [view, setView] = useState<{api: FrontendContext['api']; state: State}>();
  const [lastChange, setLastChange] = useState<string>();
  const [reads, setReads] = useState(() => [crypto.randomUUID()]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    const lost = () => setView(undefined);
    lost();
    if (!connected) return;
    const show = (state?: State) => {setNow(Date.now()); setView(state ? {api, state} : undefined);};
    return followCopy<State>((changed, options) => api.sync<State>(['blisslights-state'], changed, options), {
      changed(change) {
        if (change.type === 'removed') lost();
        else if (change.type !== 'synced') show(change.message.data);
      },
      current: copy => show(copy.states()[0]?.data), refused: lost, restarted: lost,
    });
  }, [api, connected]);
  const state = connected && view?.api === api ? view.state : undefined;
  const reading = state?.reading;
  const settings = reading?.settings;
  // One unresolved change fences every write based on this observation, including after reload.
  const changeKey = 'module:blisslights:rotation:' + state?.generation.epoch + ':' + state?.observationRevision;
  const age = reading ? now - reading.observedAtMs : 0;
  const timers = state?.simulated === true ? reading?.timers : undefined;
  const due = timers && deadline(timers);
  const stale = age >= freshMs || age < 0 || (due ?? Infinity) <= now;
  const ready = Boolean(state && context.control && context.operationsLive && !state.pending);
  const current = !stale && state?.available === true && !state.uncertain;
  const standby = state?.simulated === true && reading?.powered === false;
  const canPower = current && state?.simulated === true && reading?.powered !== undefined;
  const canBreathe = current && !standby && settings !== undefined && supportsBreathing(settings);
  const fresh = ready && current && !standby && reading?.rotation !== 'unknown';
  const label = standby ? 'Standby' : reading?.rotation === 'rotating' ? 'Rotating' : reading?.rotation === 'paused' ? 'Paused' : 'Rotation unknown';
  function send(command: FrontendCommand, request: Action | Edit | LibraryEdit) {
    const action = typeof request === 'string' ? request : request.action;
    if (!ready || !state || command.locked) return;
    if (action === 'set-power' || isTimer({action}) ? !canPower : action === 'set-breathing' ? !canBreathe : action !== 'refresh' && !fresh) return;
    setLastChange(action === 'refresh' ? undefined : changeKey);
    const attempt = command.run({family: 'blisslights-control', target, requestId: crypto.randomUUID(),
      data: {...(typeof request === 'string' ? {action} : request), expectedConfigurationRevision: state.configurationRevision, expectedGeneration: state.generation}});
    // A refresh has no effect. Keep its receipt while allowing a new explicit read even if HTTP lost the first one.
    if (action === 'refresh') void attempt.finally(() => {
      const next = crypto.randomUUID();
      setReads(previous => [...previous.slice(-1), next]);
    });
  }
  return <section className="sky-lite" aria-label="Projector controls">
    <h2>Sky Lite 2.0{state?.simulated === true ? ' · Simulator' : ''}</h2>
    <div className="sky-lite-status">
      <strong>{!state ? 'Unavailable' : !reading ? 'No reading yet' : stale ? 'Stale' : !state.available ? 'Unavailable' : label}</strong>
      {reading && <span>{(stale || state?.available !== true) && 'Last reading · ' + label + ' · '}
        {age >= 0 ? 'Observed ' + ageLabel(Math.floor(age / 1000)) : 'Check the clock'}</span>}
    </div>
    {state?.uncertain === true && <p role="alert">Projector settings may have changed. Refresh to check before making another change.</p>}
    {reading?.settings ? <Readings settings={reading.settings} current={current}/> :
      reading && <p>This reading includes rotation only.</p>}
    {current && !standby && !canBreathe && reading?.rotation === 'unknown' && reading.settings &&
      <p>{restriction(reading.settings)} Rotation controls require a steady effect with a light channel and brightness above zero.</p>}
    {current && reading?.rotation === 'paused' && !reading.resumable &&
      <p>The previous speed is unknown. Use the projector or the BlissLights app to resume.</p>}
    <div className="sky-lite-actions">
      {reads.map((read, index) => <Command key={read} context={context} target={target} attemptKey={'module:blisslights:read:' + read}>
        {command => <>
          {index === reads.length - 1 &&
            <button disabled={!ready || command.locked} onClick={() => send(command, 'refresh')}>Refresh</button>}
          {command.requestId !== undefined && (command.phase?.kind !== 'completed' || command.phase.code !== undefined) && <span role="status">{command.text}</span>}
        </>}
      </Command>)}
      <Command context={context} target={target} attemptKey={changeKey}>{command => <>
        <button disabled={!fresh || command.locked || reading?.rotation !== 'rotating'} onClick={() => send(command, 'pause')}>Pause rotation</button>
        <button disabled={!fresh || command.locked || reading?.rotation !== 'paused' || !reading.resumable} onClick={() => send(command, 'resume')}>Resume rotation</button>
        {command.requestId !== undefined && <span role="status">{command.text}</span>}
      </>}</Command>
    </div>
    {state?.simulated === false && <p className="sky-timer-note">Power timers are unavailable until projector shutoff and wake can be verified.</p>}
    {state && timers && (canPower ?
      <Command context={context} target={target} attemptKey={changeKey}>{command =>
        <SimulatorPower timers={timers} standby={standby} now={now} disabled={!ready || command.locked}
          revision={state.observationRevision} send={edit => send(command, edit)}/>
      }</Command> :
      <p className="sky-timer-note">{(due ?? Infinity) <= now ? timerSummary(timers, now) :
        'Refresh to check simulator power and timers.'}</p>)}
    {current && !standby && settings && editable(settings) && settings.motor > 0 &&
      <Command context={context} target={target} attemptKey={changeKey}>{command =>
        <MotorLevel key={changeKey} current={settings.motor} disabled={!fresh || command.locked}
          submit={motor => send(command, {action: 'set-motor', motor})}/>
      }</Command>}
    {canBreathe && <div className="sky-lite-breathing">
      <h3>Breathing</h3>
      <p>{settings.breathing === 1 ? 'Clouds and stars fade together. Return to steady to edit lighting or rotation.' :
        'Clouds and stars will fade together. Starting the effect discards unsent edits.'}</p>
      <div className="sky-lite-actions">
        <Command context={context} target={target} attemptKey={changeKey}>{command =>
          <button disabled={!ready || command.locked} onClick={() => send(command, {action: 'set-breathing', enabled: settings.breathing === 0})}>
            {settings.breathing === 1 ? 'Return to steady' : 'Start breathing'}
          </button>
        }</Command>
      </div>
    </div>}
    {state && settings && !standby && editable(settings) && current ?
      <Command context={context} target={target} attemptKey={changeKey}>{command =>
        <LightingEditor key={changeKey} settings={settings} previous={state.previous} disabled={!fresh || command.locked}
          effects={state.effects ?? []} sequence={state.generation.sequence} change={edit => send(command, edit)}
          apply={lighting => send(command, {action: 'apply', lighting})}/>
      }</Command> : state && <LookChoices effects={state.effects ?? []}/>}
    {lastChange !== undefined && lastChange !== changeKey && <Command context={context} target={target} attemptKey={lastChange}>{command =>
      command.requestId !== undefined && <p role="status">Last change · {command.text}</p>
    }</Command>}
    {current && reading?.settings && reading.rotation !== 'unknown' && !editable(reading.settings) &&
      <p>Lighting changes require a verified brightness level from 1 to 3.</p>}
    <p>{state?.pending === true ? 'Checking the projector…' : state?.simulated === true ? 'Refresh to check the current effect and timers.' : 'Refresh to check the current effect. Close the BlissLights app if the projector is busy.'}</p>
  </section>;
}
export const frontend: FrontendContribution = {module: 'blisslights', pages: [{id: 'controls', Component: Page}]};
