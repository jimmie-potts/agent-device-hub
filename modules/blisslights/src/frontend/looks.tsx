import React, {useState} from 'react';
import {hasColor, type Lighting} from '../contract.js';
import {effectLimit, effectName, findLook, nameLimit, presets, validName, type LibraryEdit, type Look} from '../effects.js';

export function colorOf(value: Lighting): string {
  return '#' + [value.red, value.green, value.blue].map(n => n.toString(16).padStart(2, '0')).join('');
}

function Sample({lighting}: {lighting: Lighting}) {
  return <span className="sky-sample">
    <span className="sky-swatch" style={{backgroundColor: colorOf(lighting)}}/>
    {hasColor(lighting) ? colorOf(lighting).toUpperCase() : 'No clouds'} · Stars {lighting.stars} · Level {lighting.brightness}
  </span>;
}

type Choices = {effects: Look[]; preview?: (look: Look) => void; remove?: (look: Look) => void};

export function LookChoices({effects, preview, remove}: Choices) {
  function card(look: Look, saved: boolean) {
    return <div className="sky-card" key={look.name}>
      <button className="sky-look" disabled={!preview} aria-label={'Preview ' + look.name} onClick={() => preview?.(look)}>
        <strong>{look.name}</strong>
        <Sample lighting={look.lighting}/>
      </button>
      {remove && saved &&
        <button aria-label={'Delete ' + look.name} onClick={() => remove(look)}>Delete</button>}
    </div>;
  }
  return <div className="sky-looks">
    <h3>B.U.N.N.Y. presets</h3>
    <p>{preview ? 'Choose a look to preview it. Apply changes the lighting and keeps the current motion.' :
      'Preview and apply looks after a fresh, steady reading.'}</p>
    <div className="sky-cards">{presets.map(look => card(look, false))}</div>
    {effects.length > 0 && <>
      <h3>My effects <small>{effects.length} / {effectLimit}</small></h3>
      <div className="sky-cards">{effects.map(look => card(look, true))}</div>
    </>}
  </div>;
}

type Confirmation = {look: Look; replacement?: Lighting};

export function Effects({effects, draft, load, change}: {
  effects: Look[]; draft: Lighting; load: (lighting: Lighting) => void; change: (edit: LibraryEdit) => void;
}) {
  const [input, setInput] = useState('');
  const [review, setReview] = useState<Confirmation>();
  const name = effectName(input);
  const match = findLook(effects, name);
  const full = !match && effects.length >= effectLimit;
  const invalid = !validName(name);
  const ready = !invalid && !full && (hasColor(draft) || draft.stars > 0);
  function preview(look: Look) {
    setReview(undefined);
    setInput(effects.includes(look) ? look.name : '');
    load(look.lighting);
  }
  // A replacement always refers to the exact draft shown when the user requested it.
  const pending = review?.replacement && review.replacement !== draft ? undefined : review;
  return <>
    <LookChoices effects={effects} preview={preview} remove={look => setReview({look})}/>
    <div className="sky-draft">
      <strong>Lighting draft</strong>
      <Sample lighting={draft}/>
    </div>
    <div className="sky-save">
      <label>Effect name<input maxLength={nameLimit * 2} value={input} placeholder="Name this look" onChange={e => {
        setReview(undefined);
        setInput(e.currentTarget.value);
      }}/></label>
      <button disabled={!ready || Boolean(pending)} onClick={() => {
        if (match) setReview({look: match, replacement: draft});
        else change({action: 'save-effect', name, lighting: draft});
      }}>{match ? 'Replace effect' : 'Save effect'}</button>
    </div>
    <p>{full ? 'Library full. Replace or delete a saved effect.' : name !== '' && invalid ?
      'Choose a different name, up to ' + nameLimit + ' characters. Preset names are reserved.' :
      'Save this draft in B.U.N.N.Y. without changing the projector.'}</p>
    {pending && <div className="sky-confirm">
      <strong>{pending.replacement ? 'Replace ' : 'Delete '}{pending.look.name}?</strong>
      <div className="sky-comparison">
        <div>Saved<Sample lighting={pending.look.lighting}/></div>
        {pending.replacement && <div>New<Sample lighting={pending.replacement}/></div>}
      </div>
      <div className="sky-lite-actions">
        <button onClick={() => {
          change(pending.replacement ? {action: 'replace-effect', name: pending.look.name, lighting: pending.replacement} :
            {action: 'delete-effect', name: pending.look.name});
          setReview(undefined);
        }}>{pending.replacement ? 'Confirm replacement' : 'Confirm deletion'}</button>
        <button onClick={() => setReview(undefined)}>Cancel</button>
      </div>
    </div>}
  </>;
}
