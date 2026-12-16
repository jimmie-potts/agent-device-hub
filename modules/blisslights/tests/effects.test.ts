import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changeLibrary, effectLimit, effectName, presets, validName, type Look} from '../src/effects.js';
import {edited, type Settings} from '../src/contract.js';

const lighting = {red: 55, green: 0, blue: 100, brightness: 1, stars: 25};
void test('only named, lit drafts fit the private library and replacement keeps its slot', () => {
  assert.equal(effectName('  cafe\u0301 '), 'café');
  for (const name of ['', ' ', ' star', '\u202etest', 'a\nb', 'twilight', 'x'.repeat(41), '\u200b']) {
    assert.equal(validName(name), false);
  }
  assert.ok(validName('🌌'.repeat(40)));
  let effects: Look[] = [];
  const save = {action: 'save-effect', name: 'Night', lighting} as const;
  assert.equal(changeLibrary(effects, {...save, lighting: {...lighting, red: 0, blue: 0, stars: 0}}), undefined);
  for (let i = 0; i < effectLimit; i++) {
    const next = changeLibrary(effects, {...save, name: 'Stars ' + i});
    assert.ok(next);
    effects = next;
  }
  assert.equal(changeLibrary(effects, save), undefined);
  assert.equal(changeLibrary(effects, {...save, action: 'replace-effect'}), undefined);
  const replaced = changeLibrary(effects, {action: 'replace-effect', name: 'Stars 2', lighting: {...lighting, blue: 45}});
  assert.equal(replaced?.length, effectLimit);
  assert.equal(replaced?.[2]?.lighting.blue, 45);
  assert.equal(effects[2]?.lighting.blue, 100);
});

void test('case variants collide with preset and saved names across scripts', () => {
  assert.equal(validName('ſtarlight'), false);
  for (const [stored, name] of [['Σ', 'ς'], ['Straße', 'STRASSE'], ['STRAẞE', 'Straße']] as const) {
    assert.equal(changeLibrary([{name: stored, lighting}], {action: 'save-effect', name, lighting}), undefined);
  }
});

void test('every preset uses the existing Apply path without changing rotation or breathing', () => {
  const steady: Settings = {...lighting, motor: 35, breathing: 0};
  for (const look of presets) {
    assert.deepEqual(edited(steady, look.lighting), {...look.lighting, motor: 35, breathing: 0});
    assert.equal(edited({...steady, motor: 0}, look.lighting)?.motor, 0);
    assert.equal(edited({...steady, breathing: 1}, look.lighting), undefined);
    assert.equal(edited({...steady, ...look.lighting}, look.lighting), undefined);
  }
});
