import assert from 'node:assert/strict';
import test from 'node:test';
import {beamFrame} from '@jimmie-potts/event-contracts/v2/beam';
import {initialDesign, paint, preset, revise, seed} from '../src/beam-design.ts';

void test('painting in reverse and undoing a stroke leaves the presets unchanged', () => {
  const current = initialDesign(5);
  const first = revise({past: [], future: [], current}, {change: {colors: paint(current.colors, 3, 3, '#ffffff')}});
  const second = revise(first, {change: {colors: paint(first.current.colors, 3, 1, '#ffffff')}, extendStroke: true});
  assert.deepEqual(second.current.colors.slice(1, 4), ['#ffffff', '#ffffff', '#ffffff']);
  assert.deepEqual(revise(second, 'undo').current, current);
  assert.deepEqual(revise(revise(second, 'undo'), 'redo').current, second.current);
  assert.deepEqual(preset(4, 'Repeat', seed, 1), [...seed, seed[0]]);
  assert.deepEqual(preset(7, 'Bands', seed, 2).slice(-3), Array<string>(3).fill(seed[2]));
  assert.deepEqual(initialDesign(5), current);
});

void test('each effect runs only inside its range and derives phase from elapsed time', () => {
  for (const effect of ['chase', 'fade', 'scroll'] as const) {
    const design = {...initialDesign(9), effect, start: 2, end: 6, durationMs: 4000};
    const after = beamFrame(design, 1000);
    assert.deepEqual(after, beamFrame(design, 9000));
    assert.notDeepEqual(after.slice(2, 7), beamFrame(design, 0).slice(2, 7));
    assert.deepEqual(after.slice(7), design.colors.slice(7));
    assert.deepEqual(after.slice(0, 2), design.colors.slice(0, 2));
    if (effect !== 'fade') assert.notDeepEqual(after, beamFrame({...design, reverse: true}, 1000));
  }
});
