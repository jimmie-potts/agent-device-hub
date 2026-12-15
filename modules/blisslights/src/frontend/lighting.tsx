import React, {useState} from 'react';
import {edited, hasColor, lightingOf, remember, type Lighting, type Layers, type Settings} from '../contract.js';

type Props = {
  settings: Settings; previous: Layers | undefined; disabled: boolean; apply: (lighting: Lighting) => void;
};

export function LightingEditor({settings, previous, disabled, apply}: Props): React.JSX.Element {
  const [draft, setDraft] = useState(() => lightingOf(settings));
  const [known, setKnown] = useState(() => remember(settings, previous));
  const color = '#' + [draft.red, draft.green, draft.blue].map(n => n.toString(16).padStart(2, '0')).join('');
  const cloud = hasColor(draft), stars = draft.stars > 0;
  function edit(fields: Partial<Lighting>) {
    const next = {...draft, ...fields};
    setKnown(remember(next, known));
    setDraft(next);
  }
  function layers(nebula: boolean, showStars: boolean) {
    edit({red: nebula ? known.red : 0, green: nebula ? known.green : 0, blue: nebula ? known.blue : 0,
      stars: showStars ? known.stars : 0});
  }
  return <fieldset className="sky-lite-editor" disabled={disabled}>
    <legend>Lighting</legend>
    <div className="sky-lite-fields">
      <label>Nebula color<input type="color" value={color} onChange={e => {
        const rgb = parseInt(e.currentTarget.value.slice(1), 16);
        edit({red: rgb >> 16, green: (rgb >> 8) & 255, blue: rgb & 255});
      }}/></label>
      <label>Overall brightness<select value={draft.brightness} onChange={e => edit({brightness: Number(e.currentTarget.value)})}>
        {[1, 2, 3].map(level => <option value={level} key={level}>Level {level}</option>)}
      </select></label>
    </div>
    <label className="sky-lite-intensity">Star intensity <span>{draft.stars} / 255</span>
      <input type="range" min={0} max={255} value={draft.stars} onChange={e => edit({stars: e.currentTarget.valueAsNumber})}/>
    </label>
    <div className="sky-lite-actions">
      <button disabled={!hasColor(known)} aria-pressed={cloud && !stars} onClick={() => layers(true, false)}>Nebula only</button>
      <button disabled={known.stars === 0} aria-pressed={stars && !cloud} onClick={() => layers(false, true)}>Stars only</button>
      <button disabled={known.stars === 0 || !hasColor(known)} aria-pressed={cloud && stars} onClick={() => layers(true, true)}>Both</button>
    </div>
    <p role="status">{!cloud && !stars ? 'Keep at least one light on.' :
      known.stars === 0 ? 'Choose a star intensity to add stars.' :
      !hasColor(known) ? 'Choose a color to add the nebula.' : 'Star color is fixed. Only Apply changes the lighting.'}</p>
    <button className="sky-lite-apply" disabled={!edited(settings, draft)} onClick={() => apply(draft)}>Apply</button>
  </fieldset>;
}
