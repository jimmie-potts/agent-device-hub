import React, {useEffect, useState} from 'react';
import type {AssistantState} from '@jimmie-potts/event-contracts/v2/assistant';
import type {FrontendCommand, FrontendContext} from '@jimmie-potts/sdk/frontend';
import {followCopy} from '@jimmie-potts/sdk/remote';
import {LIMITS} from '../assistant/limits.js';
import {CHECK_STATES, SOURCES, codingSelection, reviewResult, type CodingSelection, type ReviewAnswer} from '../assistant/review-contract.js';
import {REACHY_PROFILE} from '../knowledge/model.js';
import type {SpeechControlsSession} from './speech.js';

const blank: CodingSelection = {source: 'Unknown', session: '', output: '', checks: 'unknown', evidence: '', suggestion: '', question: '', draft: ''};
type Selection = {id: string; answer: ReviewAnswer};
type Props = {context: FrontendContext; speech: SpeechControlsSession};

export function CodingPairing({context, speech}: Props): React.JSX.Element {
  const {Command} = context.ui;
  const [opened, setOpened] = useState(false);
  return <details className="pairing" onToggle={event => {if (event.currentTarget.open) setOpened(true);}}><summary>Pair on coding output</summary>
    {opened && <Command context={context} target="assistant" attemptKey="companions/pairing">
      {command => <PairingForm context={context} speech={speech} command={command}/>}
    </Command>}
  </details>;
}

function PairingForm({context, speech, command}: Props & {command: FrontendCommand}): React.JSX.Element {
  const {api, connected, control, operationsLive} = context;
  const {withdrawDraft} = speech;
  const [state, setState] = useState<AssistantState>();
  const [form, setForm] = useState(blank);
  const [pending, setPending] = useState<string>();
  const [selected, setSelected] = useState<Selection>();
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const reset = (): void => {withdrawDraft(); setPending(undefined); setState(undefined);};
    reset();
    if (!connected || !control || !operationsLive) return;
    let replacing = false;
    const stop = followCopy<AssistantState>((changed, options) => api.sync(['assistant-state'], changed, options), {
      current: copy => {if (!replacing) setState(copy.states()[0]?.data);},
      changed: (change, copy) => {
        if (change.type === 'synced') {replacing = false; setState(copy?.states()[0]?.data);}
        else if (change.type === 'removed') reset();
        else if (!replacing) setState(change.message.data);
      },
      restarted: () => {replacing = true; reset();},
      refused: () => {replacing = false; reset();},
    });
    return () => {stop(); withdrawDraft();};
  }, [api, connected, control, operationsLive, withdrawDraft]);

  // The operation acknowledges admission only. Read the result on admission and each subsequent state revision.
  const phase = pending === command.requestId ? command.phase : undefined;
  const admitted = phase?.kind === 'completed' && phase.result === 'succeeded';
  const refused = phase !== undefined && !['none', 'requested', 'accepted', 'restored'].includes(phase.kind) && !admitted;
  useEffect(() => {
    if (pending === undefined || state?.revision === undefined) return;
    if (refused) {setNotice('Review did not complete. Your input is still here.'); setPending(undefined); return;}
    if (!admitted) return;
    let live = true;
    void api.read('/modules/companions/content/coding-review?id=' + pending).then(value => {
      if (!live) return;
      const result = reviewResult(value, pending);
      if (result?.status === 'pending') return;
      setPending(undefined);
      if (result?.status === 'ready') {
        setSelected({id: pending, answer: result});
        setForm(previous => ({...previous, draft: result.draft}));
        setNotice('');
      } else {
        setNotice(result === undefined ? 'Cannot verify this review.' : 'Review ' + result.status + ' (' + result.code + '). Your input is still here.');
      }
    }).catch(() => {if (live) {setNotice('Review unavailable. Your input is still here.'); setPending(undefined);}});
    return () => {live = false;};
  }, [api, pending, admitted, refused, state?.revision]);

  const edit = (field: keyof CodingSelection, value: string): void => {
    withdrawDraft(); setPending(undefined); setNotice('');
    const replacing = field !== 'question' && field !== 'draft';
    if (replacing) setSelected(undefined);
    setForm(previous => {
      if (field === 'source') return {...blank, source: value as CodingSelection['source']};
      if (field === 'session') return {...blank, source: previous.source, session: value};
      if (field === 'output') return {...blank, source: previous.source, session: previous.session, output: value};
      return {...previous, [field]: value, ...(replacing ? {draft: ''} : {})};
    });
  };
  const body = JSON.stringify(form);
  const tooLarge = new TextEncoder().encode(body).length > LIMITS.inputBytes;
  const enabled = connected && control && operationsLive && state?.enabled === true && state.available;
  const locked = !enabled || command.locked || pending !== undefined;
  const playing = speech.playback?.status === 'dispatching' || speech.playback?.status === 'started';
  const voice = speech.ready && speech.selected && !speech.local.busy && !playing && speech.remote?.availability === 'available' && context.core?.mode !== 'quiet';
  const send = (action: 'review-output' | 'read-draft'): void => {
    if (locked || state === undefined) return;
    const requestId = crypto.randomUUID();
    const reading = action === 'read-draft';
    if (reading) {
      if (!voice || selected === undefined || form.draft.trim() === '') return;
      speech.selectDraft(selected.id, requestId, form.draft);
    } else {
      if (tooLarge || codingSelection(body) === undefined) return;
      withdrawDraft(); setPending(requestId);
    }
    setNotice('');
    const input = {action, profile: 'reachy', expectedRevision: state.revision,
      ...(reading ? {taskId: selected?.id, text: form.draft} : {text: body})};
    void command.run({family: 'assistant-input', target: 'assistant', requestId,
      upload: {name: 'input.json', file: new Blob([JSON.stringify(input)], {type: 'application/json'})}});
  };
  const copy = async (): Promise<void> => {
    try {await navigator.clipboard.writeText(form.draft); setNotice('Reply copied.');}
    catch {setNotice('Clipboard unavailable. Select and copy the reply manually.');}
  };
  const name = REACHY_PROFILE.name;
  return <section aria-label="Coding review">
    <p>Paste one result. You supply the source and check status. Neither is verified. Leave out credentials and secrets.</p>
    <p>Changing the source or session starts a new selection. Editing the output clears its evidence, suggestion, question and draft.</p>
    <div className="pairing-fields">
      <label>Reported source<select value={form.source} onChange={event => {edit('source', event.target.value);}}>
        {SOURCES.map(source => <option key={source}>{source}</option>)}</select></label>
      <label>Session (optional)<input maxLength={128} placeholder="Unknown" value={form.session} onChange={event => {edit('session', event.target.value);}}/></label>
    </div>
    <label>Agent output and claims<textarea rows={5} maxLength={20000} value={form.output} onChange={event => {edit('output', event.target.value);}}/></label>
    <label>Supplied check status<select value={form.checks} onChange={event => {edit('checks', event.target.value);}}>
      {CHECK_STATES.map(status => <option key={status}>{status}</option>)}</select></label>
    <label>Check evidence (optional)<textarea rows={2} maxLength={4096} value={form.evidence} onChange={event => {edit('evidence', event.target.value);}}/></label>
    <label>Suggested reply from {form.source === 'Unknown' ? 'an unknown source' : form.source} (optional)
      <textarea maxLength={2048} rows={2} value={form.suggestion} onChange={event => {edit('suggestion', event.target.value);}}/></label>
    <label>Ask {name}<textarea rows={2} maxLength={1024} placeholder="Explain the result and suggest a next step." value={form.question}
      onChange={event => {edit('question', event.target.value);}}/></label>
    {selected !== undefined && <>
      <h3>{name}’s advice</h3><p className="pairing-advice">{selected.answer.advice}</p>
      <label>{form.draft === selected.answer.draft ? name + '’s reply' : 'Your edited reply'}
        <textarea rows={4} value={form.draft} maxLength={LIMITS.spokenChars} onChange={event => {edit('draft', event.target.value);}}/></label>
      <div className="actions">
        <button type="button" disabled={form.draft.trim() === ''} onClick={() => {void copy();}}>Copy reply</button>
        <button type="button" disabled={locked || form.draft.trim() === '' || !voice} onClick={() => {send('read-draft');}}>Read reply aloud</button>
        {speech.selected && <button type="button" onClick={() => {void speech.stop();}}>Stop reading</button>}
      </div>
      {!speech.selected && <p>Enable speech under Voice in this tab to hear the selected reply.</p>}
      {speech.selected && <p>Voice shows playback for all speech in this tab. Stop reading stops any current speech.</p>}
    </>}
    {enabled ? <p>Review sends these fields to {state?.provider} ({state?.model}) under the Conversation spending limit. Nothing is sent to the coding agent.</p>
      : <p>Review needs a live connection and enabled <a href="#/module/companions/assistant">Conversation</a>.</p>}
    {tooLarge && <p role="alert">Reduce the combined input to 32 KiB or less.</p>}
    <button type="button" className="companion-primary" disabled={locked || tooLarge || form.output.trim() === ''}
      onClick={() => {send('review-output');}}>{selected === undefined ? 'Review output' : 'Refine reply'}</button>
    <p role="status">{pending !== undefined ? 'Review requested…' : notice !== '' ? notice : command.phase?.kind === 'completed' && command.phase.result === 'succeeded' ? '' : command.text}</p>
  </section>;
}
