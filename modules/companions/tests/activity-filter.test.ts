import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Parameters} from '../src/activity/contract.js';
import {ZoneFilter, variants, type Transition} from '../src/activity/filter.js';

const zone = {id: 'sofa', name: 'Couch', roomId: 'studio', start: [0, 0] as [number, number], end: [2, 2] as [number, number]};
type Trace = [number, number | 'gap'][];
const points = (xs: number[]): Trace => xs.map((x, index) => [index * 1000, x]);
function run(trace: Trace, options: Parameters = variants.robust) {
  const gate = new ZoneFilter(zone, options);
  const transitions: Transition[] = [];
  for (const [at, x] of trace) {
    if (x === 'gap') gate.end('loss');
    else gate.observe(at, {x, z: 1}, undefined);
    transitions.push(...gate.take());
  }
  gate.end('departure');
  transitions.push(...gate.take());
  return transitions;
}
const spans = (trace: Trace, options?: Parameters) => run(trace, options).map(item => [item.fromAtMs, item.toAtMs]);

void test('elapsed settling accepts a stable visit from arrival, without credit for silent time', () => {
  assert.deepEqual(spans([[0, .4], [10, .4], [11, .4], [1500, .4]]), []);
  assert.deepEqual(spans([[0, .4], [700, .5], [2000, .4], [2200, .5], [8000, .5]]), [[0, 2200]]);
  assert.deepEqual(spans(points([.01, .05, .04, .3, .4, .5, .01, 0])), [[3000, 6000]]);
  assert.deepEqual(spans(points([.01, .05, .04, .3, .4, .5, .01, 0]), variants.raw), [[0, 5000], [0, 6000]]);
});

void test('a gap, mixed time, adjacent zone, or sudden jump cannot extend a visit', () => {
  for (const boundary of [[2200, 'gap'], [2300, 2.01], [2100, 1.95], [1900, .3]] as const) {
    const trace: Trace = [[0, .3], [1000, .3], [2000, .3], [...boundary], [3000, .3], [4000, .3], [5000, .3]];
    assert.deepEqual(spans(trace), [[0, 2000], [3000, 5000]]);
  }
  assert.deepEqual(spans([[0, .2], [1000, .3], [1000, .3], [2000, .3]]), [[0, 2000]]);
  assert.deepEqual(spans(points([.3, .3, .3, .3, .3, .3, .3, .3])), [[0, 5000], [0, 7000]]);
});

void test('identical labeled traces compare raw, settle, robust and median without live actions', () => {
  const cases: {trace: Trace; expected: number}[] = [
    {trace: points([-.2, .5, 1.3, 2.1]), expected: 0},
    {trace: points([.02, .03, .01, .05, -.1]), expected: 0},
    {trace: points([.6, .5, .55, .4, .07, .02, -.3]), expected: 5000},
    {trace: [[0, .2], [1000, .2], [2000, .2], [2100, 1.99], [3000, .2], [4000, .2], [5000, .2]], expected: 4000},
    {trace: points([.4, .45, .55]), expected: 2000},
    {trace: [[0, .3], [1000, .3], [3700, .3], [3900, .3]], expected: 0},
  ];
  const compare = () => Object.values(variants).map(parameters => cases.reduce((error, {trace, expected}) => {
    const intervals = run(trace, parameters);
    const latest = new Map(intervals.map(item => [item.fromAtMs, item.toAtMs]));
    return error + Math.abs([...latest].reduce((duration, [start, end]) => duration + end - start, 0) - expected);
  }, 0));
  assert.deepEqual(compare(), [6200, 4000, 0, 0]);
  assert.deepEqual(compare(), compare());
});
