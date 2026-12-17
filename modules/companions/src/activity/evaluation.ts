import type {SignalBatch} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Area, Purpose} from './contract.js';
import {groups, reduced, resolutionMs, slices, sourceGroups, type Example, type Group, type Slice} from './features.js';

export type {Example} from './features.js';
export const settings = {model: 'bernoulli-v1', detail: 'continuous-second-change-v3', split: 'local-day-and-visit-v2', features: groups, resolutionMs,
  omissions: 'refit-sources-v1', singlePro: 'first-calibration-sensor-id',
  smoothing: 1, prior: 'equal', threshold: .5, tie: 'unknown', score: 'episode-v2'} as const;
type Outcome = 'stationary' | 'sitting';
type Trial = {positive: boolean; purpose: Purpose; parts: Slice[]};
type Prediction = (slice: Slice) => boolean | undefined;
type Counts = {on: number; off: number};
type Scores = ReturnType<typeof score>;
type Decision = 'insufficient-data' | 'no-improvement' | 'lower-error';
type Result = {area: Area; outcome: Outcome; decision: Decision; calibration: Counts; evaluation: Counts;
  observedMs: Record<Group, number>; raw: Scores; rules: Scores; learned: Scores; without: Record<Group, Scores>};

const counts = (): Counts => ({on: 0, off: 0});
const twoClasses = (value: Counts) => value.on > 0 && value.off > 0;
const outcomes = ['stationary', 'sitting'] as const;
const visible = (part: Slice, outcome: Outcome) => part.raw === true && (outcome !== 'sitting' || part.features.visual !== undefined);

function support(trials: Trial[], outcome: Outcome): Counts {
  const count = counts();
  for (const trial of trials) if (trial.parts.some(part => visible(part, outcome))) count[trial.positive ? 'on' : 'off']++;
  return count;
}

/** Fixed equal class priors. Each observed second contributes its supported fraction to the fit. */
function fit(calibration: Trial[], outcome: Outcome, usable: boolean): (omit?: Group) => Prediction {
  const weights = groups.map(group => {
    const yes = counts(), no = counts();
    for (const {positive, parts} of calibration) for (const part of parts) {
      const feature = part.features[group];
      if (!visible(part, outcome) || feature === undefined) continue;
      const tally = positive ? yes : no;
      tally[feature ? 'on' : 'off'] += (part.toAtMs - part.fromAtMs) / resolutionMs;
    }
    const probability = (tally: Counts, key: keyof Counts) =>
      (tally[key] + settings.smoothing) / (tally.on + tally.off + 2 * settings.smoothing);
    const weight = (key: keyof Counts) => yes.on + yes.off === 0 || no.on + no.off === 0 ||
      yes.on + no.on === 0 || yes.off + no.off === 0 ? 0 :
      Math.log(probability(yes, key) / probability(no, key));
    return {group, on: weight('on'), off: weight('off')};
  });
  return omit => part => {
    if (!usable || !visible(part, outcome) || outcome === 'sitting' && omit === 'visual') return;
    let odds = 0;
    for (const {group, on, off} of weights) {
      const feature = part.features[group];
      if (group !== omit && feature !== undefined) odds += feature ? on : off;
    }
    return Math.abs(odds) < 1e-12 ? undefined : odds > 0;
  };
}

/** Errors sum absolute differences per independent window. Missing predictions never earn coverage. */
function score(trials: Trial[], predict: Prediction) {
  const metrics = {falsePositives: 0, missed: 0, matched: 0, startErrorMs: 0, endErrorMs: 0,
    durationErrorMs: 0, coveredMs: 0, unknownMs: 0, predictedMs: 0, referenceMs: 0};
  for (const {positive, parts} of trials) {
    const start = parts[0]?.fromAtMs, end = parts.at(-1)?.toAtMs;
    if (start === undefined || end === undefined) continue;
    let first: number | undefined, last: number | undefined, duration = 0, active = false;
    for (const part of parts) {
      const output = predict(part), ms = part.toAtMs - part.fromAtMs;
      if (output === undefined) metrics.unknownMs += ms; else metrics.coveredMs += ms;
      if (output === true) {
        if (!positive && !active) metrics.falsePositives++;
        first ??= part.fromAtMs;
        last = part.toAtMs;
        duration += ms;
      }
      active = output === true;
    }
    const expected = positive ? end - start : 0;
    metrics.referenceMs += expected;
    metrics.predictedMs += duration;
    metrics.durationErrorMs += Math.abs(expected - duration);
    if (positive && first !== undefined && last !== undefined) {
      metrics.matched++;
      metrics.startErrorMs += Math.abs(first - start);
      metrics.endErrorMs += Math.abs(last - end);
    } else if (positive) metrics.missed++;
  }
  return metrics;
}

function assess(area: Area, outcome: Outcome, trials: Trial[], reducedTrials: Map<Group, Trial[]>): Result {
  const training = trials.filter(trial => trial.purpose === 'calibration');
  const held = trials.filter(trial => trial.purpose === 'evaluation');
  const calibration = support(training, outcome), evaluation = support(held, outcome);
  const predict = fit(training, outcome, twoClasses(calibration));
  const raw = score(held, part => outcome === 'stationary' ? part.raw : undefined);
  const rule: Prediction = part => outcome === 'stationary' ? part.settled : part.features.visual;
  const classify = predict();
  const rules = score(held, rule);
  const learned = score(held, classify);
  // Abstaining on hard negatives must not look like fewer false positives.
  const shared = counts();
  let skippedRule = false;
  for (const trial of held) for (const part of trial.parts) {
    if (rule(part) === undefined) continue;
    if (classify(part) === undefined) skippedRule = true;
    else shared[trial.positive ? 'on' : 'off']++;
  }
  const observedMs = Object.fromEntries(groups.map(group => [group, 0])) as Record<Group, number>;
  for (const trial of held) for (const part of trial.parts) for (const group of groups) {
    if (visible(part, outcome) && part.features[group] !== undefined) observedMs[group] += part.toAtMs - part.fromAtMs;
  }
  const without = Object.fromEntries(groups.map(group => {
    const subset = reducedTrials.get(group);
    // Independent Bernoulli terms share no fitted weights. A location source,
    // in contrast, determines coverage, available receipts and the fit itself.
    if (!subset) return [group, score(held, predict(group))];
    const train = subset.filter(trial => trial.purpose === 'calibration');
    const refit = fit(train, outcome, twoClasses(support(train, outcome)));
    return [group, score(subset.filter(trial => trial.purpose === 'evaluation'), refit())];
  })) as Record<Group, Scores>;
  let decision: Decision = 'insufficient-data';
  if (twoClasses(calibration) && twoClasses(evaluation) && twoClasses(shared)) {
    decision = !skippedRule && learned.durationErrorMs < rules.durationErrorMs && learned.coveredMs >= rules.coveredMs &&
      learned.falsePositives <= rules.falsePositives && learned.missed <= rules.missed &&
      learned.startErrorMs <= rules.startErrorMs && learned.endErrorMs <= rules.endErrorMs ? 'lower-error' : 'no-improvement';
  }
  return {area, outcome, decision, calibration, evaluation, observedMs, raw, rules, learned, without};
}

export function evaluate(examples: Example[], signals: SignalBatch[]): Result[] {
  const firstPro = examples.filter(example => example.label.label.purpose === 'calibration').flatMap(example => example.rows.filter(row => row.basis !== 'estimate')
    .flatMap(row => row.evidence.sources.map(source => source.sensorId))).sort()[0];
  const prepared = examples.map(example => ({label: example.label, parts: slices(example, signals),
    omissions: sourceGroups.map(group => ({group, parts: slices(reduced(example, group, firstPro), signals)}))}));
  const areas = new Set(prepared.map(entry => entry.label.location.area));
  const result: Result[] = [];
  for (const area of areas) for (const outcome of outcomes) {
    const trials: Trial[] = [];
    const reducedTrials = new Map<Group, Trial[]>();
    for (const {label, parts, omissions} of prepared) {
      if (label.location.area !== area || (outcome === 'sitting' ? label.posture !== 'standing' && label.posture !== 'sitting' :
        label.label.activity !== 'stationary' && label.label.activity !== 'passing')) continue;
      const positive = outcome === 'stationary' ? label.label.activity === 'stationary' : label.posture === 'sitting';
      trials.push({positive, parts, purpose: label.label.purpose});
      for (const omission of omissions) {
        const selected = reducedTrials.get(omission.group) ?? [];
        selected.push({positive, parts: omission.parts, purpose: label.label.purpose});
        reducedTrials.set(omission.group, selected);
      }
    }
    result.push(assess(area, outcome, trials, reducedTrials));
  }
  return result;
}
