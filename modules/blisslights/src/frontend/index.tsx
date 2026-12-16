import React, {useEffect, useState} from 'react';
import type {FrontendCommand, FrontendContext, FrontendContribution} from '@jimmie-potts/sdk/frontend';
import {followCopy} from '@jimmie-potts/sdk/remote';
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

function Page({context}: {context: FrontendContext}): React.JSX.Element {
  const {api, connected, ui: {Command}} = context;
  const [view, setView] = useState<{api: FrontendContext['api']; state: State}>();
  const [lastEffect, setLastEffect] = useState<string>();
  const [lastEdit, setLastEdit] = useState<string>();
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
  const editKey = 'module:blisslights:lighting:' + state?.generation.epoch + ':' + state?.observationRevision;
  const effectKey = 'module:blisslights:breathing:' + state?.generation.epoch + ':' + state?.observationRevision;
  const age = reading ? now - reading.observedAtMs : 0;
  const stale = age >= freshMs || age < 0;
  const ready = Boolean(state && context.control && context.operationsLive && !state.pending);
  const current = !stale && state?.available === true && !state.uncertain;
  const canBreathe = current && settings !== undefined && supportsBreathing(settings);
  const fresh = ready && current && reading?.rotation !== 'unknown';
  const label = reading?.rotation === 'rotating' ? 'Rotating' : reading?.rotation === 'paused' ? 'Paused' : 'Rotation unknown';
  function send(command: FrontendCommand, request: Action | Edit) {
    const action = typeof request === 'string' ? request : request.action;
    if (!ready || !state || command.locked) return;
    if (action === 'set-breathing') {
      if (!canBreathe) return;
      setLastEffect(effectKey);
    } else if (action !== 'refresh' && !fresh) return;
    if (action === 'apply') setLastEdit(editKey);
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
    {current && !canBreathe && reading?.rotation === 'unknown' && reading.settings &&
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
      <Command context={context} target={target}
        attemptKey={'module:blisslights:rotation:' + state?.generation.epoch + ':' + state?.observationRevision}>{command => <>
        <button disabled={!fresh || command.locked || reading?.rotation !== 'rotating'} onClick={() => send(command, 'pause')}>Pause rotation</button>
        <button disabled={!fresh || command.locked || reading?.rotation !== 'paused' || !reading.resumable} onClick={() => send(command, 'resume')}>Resume rotation</button>
        {command.requestId !== undefined && <span role="status">{command.text}</span>}
      </>}</Command>
    </div>
    {canBreathe && <div className="sky-lite-breathing">
      <h3>Breathing</h3>
      <p>{settings.breathing === 1 ? 'Clouds and stars fade together. Return to steady to edit lighting or rotation.' :
        'Clouds and stars will fade together. Starting the effect discards unsent edits.'}</p>
      <div className="sky-lite-actions">
        <Command context={context} target={target} attemptKey={effectKey}>{command =>
          <button disabled={!ready || command.locked} onClick={() => send(command, {action: 'set-breathing', enabled: settings.breathing === 0})}>
            {settings.breathing === 1 ? 'Return to steady' : 'Start breathing'}
          </button>
        }</Command>
      </div>
    </div>}
    {lastEffect !== undefined && <Command context={context} target={target} attemptKey={lastEffect}>{command =>
      command.requestId !== undefined && <p role="status">Breathing · {command.text}</p>
    }</Command>}
    {state && settings && editable(settings) && current &&
      <Command context={context} target={target} attemptKey={editKey}>{command =>
        <LightingEditor key={editKey} settings={settings} previous={state.previous} disabled={!fresh || command.locked}
          apply={lighting => send(command, {action: 'apply', lighting})}/>
      }</Command>}
    {lastEdit !== undefined && <Command context={context} target={target} attemptKey={lastEdit}>{command =>
      command.requestId !== undefined && <p role="status">Last Apply · {command.text}</p>
    }</Command>}
    {current && reading?.settings && reading.rotation !== 'unknown' && !editable(reading.settings) &&
      <p>Lighting changes require a verified brightness level from 1 to 3.</p>}
    <p>{state?.pending === true ? 'Checking the projector…' : 'Refresh to check the current effect. Close the BlissLights app if the projector is busy.'}</p>
  </section>;
}
export const frontend: FrontendContribution = {module: 'blisslights', pages: [{id: 'controls', Component: Page}]};
