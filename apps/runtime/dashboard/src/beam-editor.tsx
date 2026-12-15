import React, {useEffect, useReducer, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {beamFrame, maxDesigns, type BeamLibrary, type BeamPattern, type PatternControl} from '@jimmie-potts/event-contracts/v2/beam';
import type {OperationRecord} from '@jimmie-potts/event-contracts/v2/families';
import {frontendCommandView} from '@jimmie-potts/sdk/frontend';
import {useAttempt} from './command-control.tsx';
import type {RuntimeCopy} from './runtime-feeds.ts';
import type {LightingDevice} from './lighting.ts';
import {initialDesign, paint, preset, revise, seed, type Palette, type Preset} from './beam-design.ts';
import './beam-editor.css';

type Props = {
  device: LightingDevice; count: number; blocked: string | undefined; library: RuntimeCopy | undefined;
  control: boolean; operations: readonly OperationRecord[]; operationsLive: boolean;
};

const phaseText = {
  idle: 'Ready', playing: 'Playing', stopped: 'Static', changed: 'Beam changed. Playback stopped.',
  unavailable: 'Playback interrupted. Check the Beam.', uncertain: 'The last frame was not confirmed. Playback stopped.',
};
const modes = ['still', 'chase', 'fade', 'scroll'] as const;
const modesText = {still: 'Still', chase: 'Chase', fade: 'Fade', scroll: 'Scroll'};
const brushes = ['#ff4757', '#ffa533', '#ffe766', '#40de95', '#52caff', '#6259ff', '#de64fb', '#ffffff', '#000000'];

function Preview({design}: {design: BeamPattern}): React.JSX.Element {
  const [running, run] = useState(false);
  const [elapsed, show] = useState(0);
  useEffect(() => {
    if (design.effect === 'still') {run(false); show(0); return;}
    if (!running) return;
    const started = performance.now();
    let handle: number;
    const draw = (now: number): void => {
      const time = now - started;
      show(time);
      if (!design.loop && time >= design.durationMs) run(false);
      else handle = requestAnimationFrame(draw);
    };
    handle = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(handle);
  }, [design, running]);
  const frame = !running && elapsed === 0 ? design.colors.slice() : beamFrame(design, elapsed);
  if (design.flipped) frame.reverse();
  return <div className="beam-preview">
    <div className="beam-row"><span>{design.flipped ? 'Last' : 'First'} end</span>
      <button type="button" disabled={design.effect === 'still'} onClick={() => {show(0); run(!running);}}>{running ? 'End preview' : 'Preview motion'}</button>
      <span>{design.flipped ? 'First' : 'Last'} end</span></div>
    <div className="beam-strip" aria-label="Draft preview">{frame.map((color, i) =>
      <span key={i} style={{backgroundColor: color, color}}/>)}</div>
  </div>;
}

export function BeamEditor({device, count, blocked, library, control, operations, operationsLive}: Props): React.JSX.Element {
  const {record, color} = device;
  const state = color?.pattern;
  const command = useAttempt(record.id, operations.filter(op => op.family !== 'beam-library-set'), operationsLive);
  const storage = useAttempt('patterns', operations.filter(op => op.family === 'beam-library-set'), operationsLive, undefined, 'core/beam-library');
  const saved = library?.records[0] as BeamLibrary | undefined;
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [history, edit] = useReducer(revise, count, n => ({past: [], current: initialDesign(n), future: []}));
  const draft = history.current;
  const [brush, select] = useState('#52caff');
  const [palette, setPalette] = useState<Palette>(seed);
  const [width, setWidth] = useState(Math.max(1, Math.floor(count / 3)));
  const [name, setName] = useState('');
  const [selected, setSelected] = useState('');
  const [baseRevision, setBaseRevision] = useState<number>();
  const [strokeLabel, setStrokeLabel] = useState('');
  const stroke = useRef<{pointer: number; last: number; colors: string[]} | undefined>(undefined);
  const update = (change: Partial<BeamPattern>): void => edit({change});
  const available = blocked === undefined && !command.locked && device.colorLive === true && state !== undefined && control;
  const [hasCommand, setHasCommand] = useState(false);
  const send = (intent: PatternControl): void => {
    if (!available) return;
    setHasCommand(true);
    void command.run({family: 'lifx-pattern-control', target: record.id, requestId: crypto.randomUUID(),
      data: {...intent, expectedConfigurationRevision: record.configurationRevision, expectedGeneration: record.generation}});
  };
  const clean = name.trim();
  const existing = saved?.designs.find(item => item.name.toLowerCase() === clean.toLowerCase());
  const stale = existing !== undefined && (selected !== existing.name || baseRevision !== saved?.revision);
  const [saving, setSaving] = useState<{id: string; name: string; revision: number; pattern: BeamPattern}>();
  useEffect(() => {
    if (!saving || storage.requestId !== saving.id || storage.phase.kind !== 'completed' ||
        storage.phase.result !== 'succeeded' || !saved || saved.revision <= saving.revision ||
        !saved.designs.some(row => row.name === saving.name && JSON.stringify(row.pattern) === JSON.stringify(saving.pattern))) return;
    setSelected(saving.name);
    setBaseRevision(saved.revision);
    setSaving(undefined);
  }, [saved, saving, storage.phase, storage.requestId]);
  const canSave = control && library?.synced === true && saved !== undefined && operationsLive && !storage.locked && clean.length > 0 &&
    !stale && (existing !== undefined || saved.designs.length < maxDesigns);
  const save = (): void => {
    if (!canSave) return;
    const designs = [...saved.designs.filter(item => item !== existing), {name: clean, pattern: draft}];
    const requestId = crypto.randomUUID();
    setSaving({id: requestId, name: clean, revision: saved.revision, pattern: draft});
    void storage.run({family: 'beam-library-set', target: 'patterns', requestId, data: {expectedRevision: saved.revision, designs}});
  };
  const indices = draft.colors.map((_, i) => i);
  if (draft.flipped) indices.reverse();
  const load = (value: string): void => {
    setSaving(undefined);
    const item = saved?.designs.find(d => d.name === value);
    if (item && item.pattern.colors.length === count) update(item.pattern);
    else update(initialDesign(count));
    setSelected(value);
    setName(value);
    setBaseRevision(saved?.revision);
  };
  const applyPreset = (kind: Preset): void => update({colors: preset(count, kind, palette, width)});
  const reveal = (): void => {
    setOpen(true);
    dialog.current?.showModal();
    dialog.current?.scrollTo({top: 0});
  };
  const close = (): void => {dialog.current?.close(); setOpen(false);};
  const mark = (colors: string[], i: number, extendStroke = false): void => {
    setStrokeLabel('Zone ' + String(i + 1));
    edit({change: {colors}, extendStroke});
  };
  return <>
    <button type="button" className="beam-launch" onClick={reveal}><span aria-hidden="true"/>Patterns</button>
    {createPortal(<dialog className="beam-editor" ref={dialog} aria-label="Beam patterns" onClose={() => setOpen(false)}
      onDragStart={event => event.preventDefault()}>
      {open && <>
        <header className="beam-row"><div><small>{record.label ?? record.id} · {count} zones</small><h2>Patterns</h2></div>
          <button type="button" onClick={close}>Close</button></header>
        <Preview design={draft}/>
        <div className="beam-body">
          <div className="beam-row"><strong>Paint</strong><small>{strokeLabel}</small>
            <button type="button" aria-pressed={draft.flipped} onClick={() => update({flipped: !draft.flipped})}>Flip view</button>
            <button type="button" disabled={history.past.length === 0} onClick={() => edit('undo')}>Undo</button>
            <button type="button" disabled={history.future.length === 0} onClick={() => edit('redo')}>Redo</button>
          </div>
          <div className="beam-brushes">
            {brushes.map(hex => <button type="button" key={hex} aria-label={'Brush ' + hex} aria-pressed={brush === hex} style={{backgroundColor: hex}} onClick={() => select(hex)}/>)}
            <label>Brush<input aria-label="Brush color" type="color" value={brush} onChange={e => select(e.target.value)}/></label>
          </div>
          <div className="beam-zones" role="group" aria-label="Paint zones"
            onPointerDown={event => {
              if (!event.isPrimary || event.button !== 0 || !(event.target instanceof HTMLButtonElement)) return;
              const index = Number(event.target.dataset.zone);
              event.currentTarget.setPointerCapture(event.pointerId);
              const colors = paint(draft.colors, index, index, brush);
              stroke.current = {pointer: event.pointerId, last: index, colors};
              mark(colors, index);
            }}
            onPointerMove={event => {
              const current = stroke.current;
              if (!current || current.pointer !== event.pointerId) return;
              const hit = document.elementFromPoint(event.clientX, event.clientY);
              if (!(hit instanceof HTMLButtonElement) || !event.currentTarget.contains(hit)) return;
              const index = Number(hit.dataset.zone);
              if (index === current.last) return;
              current.colors = paint(current.colors, current.last, index, brush);
              current.last = index;
              mark(current.colors, index, true);
            }}
            onLostPointerCapture={() => {stroke.current = undefined;}}>
            {indices.map(i => <button type="button" key={i} aria-label={'Paint zone ' + String(i + 1)} data-zone={i}
              data-selected={i >= draft.start && i <= draft.end} style={{backgroundColor: draft.colors[i]}}
              onClick={e => {if (e.detail === 0) mark(paint(draft.colors, i, i, brush), i);}}>{i + 1}</button>)}
          </div>
          <div className="beam-row">
            <label>From<select aria-label="From" value={draft.start} onChange={e => {const start = Number(e.target.value); update({start, end: Math.max(start, draft.end)});}}>
              {draft.colors.map((_, i) => <option key={i} value={i}>{i + 1}</option>)}</select></label>
            <label>To<select aria-label="To" value={draft.end} onChange={e => {const end = Number(e.target.value); update({start: Math.min(end, draft.start), end});}}>
              {draft.colors.map((_, i) => <option key={i} value={i}>{i + 1}</option>)}</select></label>
            <button type="button" onClick={() => update({colors: paint(draft.colors, draft.start, draft.end, brush)})}>Fill range</button>
            <button type="button" onClick={() => update({start: 0, end: count - 1})}>Select all</button>
          </div>
          <div className="beam-panels">
            <section><h3>Presets</h3>
              <div className="beam-row">{palette.map((hex, i) => <input key={i} type="color" value={hex} aria-label={'Palette color ' + String(i + 1)}
                onChange={e => {const next: Palette = [...palette]; next[i] = e.target.value; setPalette(next);}}/>)}</div>
              <label>Band width<input type="range" min={1} max={count} value={width} onChange={e => setWidth(e.target.valueAsNumber)}/><output>{width}</output></label>
              <div className="beam-row">{(['Bands', 'Gradient', 'Repeat'] as const).map(kind =>
                <button key={kind} type="button" onClick={() => applyPreset(kind)}>{kind}</button>)}</div>
              <small>Gradient uses the first two colors.</small>
            </section>
            <section><h3>Motion · zones {draft.start + 1} to {draft.end + 1}</h3>
              <div className="beam-row">{modes.map(effect => <button type="button" key={effect} aria-pressed={draft.effect === effect}
                onClick={() => update({effect})}>{modesText[effect]}</button>)}</div>
              <label>Cycle<input type="range" min={1} max={30} disabled={draft.effect === 'still'} value={draft.durationMs / 1000}
                onChange={e => update({durationMs: e.target.valueAsNumber * 1000})}/><output>{draft.durationMs / 1000}s</output></label>
              <div className="beam-row"><label><input type="checkbox" checked={draft.reverse} disabled={draft.effect === 'still' || draft.effect === 'fade'}
                onChange={e => update({reverse: e.target.checked})}/>Reverse</label>
                <label><input type="checkbox" checked={draft.loop} disabled={draft.effect === 'still'} onChange={e => update({loop: e.target.checked})}/>Loop</label></div>
            </section>
          </div>
          <section><h3>Saved patterns</h3>
            <div className="beam-row"><select aria-label="Saved patterns" value={selected} onChange={e => load(e.target.value)}>
              <option value="">New design</option>
              {saved?.designs.map(d => <option key={d.name} value={d.name} disabled={d.pattern.colors.length !== count}>{d.name}</option>)}
            </select>
            {stale && selected === existing?.name && <button type="button" onClick={() => load(selected)}>Reload</button>}
            <input type="text" aria-label="Pattern name" placeholder="Pattern name" value={name} maxLength={48} onChange={e => setName(e.target.value)}/>
            <button type="button" onClick={save} disabled={!canSave}>{existing ? 'Update' : 'Save copy'}</button></div>
            <small role="status">{stale ? 'Load the saved version before updating it, or use a new name.' :
              library?.synced !== true ? 'Waiting for saved patterns' : storage.phase.kind === 'none' ? 'Saving leaves the Beam unchanged.' :
              frontendCommandView(storage.phase, {observed: 'Pattern saved.'}).text}</small>
          </section>
        </div>
        <footer><div className="beam-row"><strong>{state && phaseText[state.phase]}</strong>
          <button type="button" disabled={!available || state?.canRestore !== true} onClick={() => send({action: 'restore'})}>Restore</button>
          <button type="button" disabled={!available || state?.phase !== 'playing'} onClick={() => send({action: 'stop'})}>Stop</button>
          <button type="button" disabled={!available} onClick={() => send({action: 'apply', pattern: draft})}>Apply</button>
          <button type="button" className="beam-play" disabled={!available || draft.effect === 'still'} onClick={() => send({action: 'play', pattern: draft})}>Play</button>
        </div><small role="status">{blocked ?? (!hasCommand && !command.locked ? 'Apply paints a still frame. Play starts motion on the Beam.' : command.text)}</small></footer>
      </>}
    </dialog>, document.body)}
  </>;
}
