import {PAIR_SPREAD_MS, POSITION_LIFETIME_MS, type SignalBatch, type PresenceObservation, type Tagged} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Link, Reference} from './contract.js';
import {TargetTimeline, type Channel} from './target-timeline.js';
import {variants} from './filter.js';
import type {StockBinding} from './observations.js';

export type Match = {link: Link; latest: number; point?: {x: number; z: number}};
type Vacancy = {at: number; resumeAt: number};
type Feed = {runId: string; connection: number; sequence: number; mapping: number; calibration: number | null;
  at: number; channels: Map<string, Channel>; vacancies: Map<string, Vacancy[]>; connected: boolean; joinedAt: number | undefined};
const value = <T>(tag: Tagged<T>) => tag.status === 'known' ? tag.value : undefined;
const reported = (item: Channel | undefined, expected: number | boolean | undefined, at: number | undefined): item is Channel =>
  item?.status === 'reported' && item.value === expected && item.receivedAtMs === at;

const flag = (feed: Feed, key: string, expected: boolean, at: number | undefined): boolean => {
  const item = feed.channels.get(key);
  // A subscriber that joined mid-connection may have missed an unchanged binary state.
  return item === undefined ? feed.joinedAt !== undefined && at !== undefined && at < feed.joinedAt : reported(item, expected, at);
};
function disabled(channels: Map<string, Channel>, key: string, expected: boolean): boolean {
  const item = channels.get(key);
  return item !== undefined && (item.status !== 'reported' || item.value !== expected);
}

function* groups(batch: SignalBatch) {
  let group: Channel[] = [];
  for (const item of batch.readings) {
    if (group[0] && group[0].receivedAtMs !== item.receivedAtMs) {
      yield group;
      group = [];
    }
    group.push({...item, sequence: batch.sequence});
  }
  if (group.length > 0) yield group;
}

function clearLocation(feed: Feed, slots: Map<string, TargetTimeline>, onlyUnmatched = false): void {
  for (const slot of slots.values()) slot.reset(onlyUnmatched);
  for (const [name, item] of feed.channels) {
    if (name.startsWith('zone-') && !(onlyUnmatched && item.matched === true)) feed.channels.delete(name);
  }
}

// Disconnects retire the source, but positions waiting on that peer must
// still respect all contradictions through the boundary.
function retireVacancies(feed: Feed, at: number): void {
  for (const periods of feed.vacancies.values()) {
    const last = periods.at(-1);
    if (last) last.resumeAt = Math.min(last.resumeAt, Math.max(last.at + 1, at));
  }
}

function slotOf(slots: Map<string, TargetTimeline>, id: string, channel: string): TargetTimeline {
  const slot = slots.get(channel) ?? new TargetTimeline(id, channel);
  slots.set(channel, slot);
  return slot;
}

/** Process changes of eligibility before simultaneous positions. Keep repeated flags in their original order. */
function advance(feed: Feed, slots: Map<string, TargetTimeline>, id: string, group: Channel[], endedChannels: Set<string>): boolean {
  const {channels} = feed;
  let interrupted = false;
  const at = group[0]?.receivedAtMs;
  if (at !== undefined) for (const slot of slots.values()) if (!slot.inactive && slot.finishBefore(at)) endedChannels.add(slot.channel);
  const axes = new Map<string, Channel[]>();
  for (const item of group) {
    const {channel} = item;
    const previous = channels.get(channel);
    const asserted = item.status === 'reported' && item.value === true;
    if (channel === 'held' || channel === 'occupancy') {
      channels.set(channel, item);
      if (disabled(channels, channel, channel === 'occupancy')) {
        clearLocation(feed, slots);
        interrupted = true;
      } else if (!previous) clearLocation(feed, slots, true);
    } else if (channel.startsWith('zone-') && !disabled(channels, 'held', false)) {
      // A tied hold transition applies only to subsequent zone reports, even
      // when the transport delivers the two receipts in separate batches.
      const periods = feed.vacancies.get(channel) ?? [];
      const previousBreak = periods.at(-1);
      const at = item.receivedAtMs;
      if (item.status === 'reported' && item.value === false && !item.possiblyCached) {
        if (previousBreak && previousBreak.resumeAt >= at) previousBreak.resumeAt = at + POSITION_LIFETIME_MS;
        else periods.push({at, resumeAt: at + POSITION_LIFETIME_MS});
        // On overflow, lose possible time between old breaks, never a contradiction.
        if (periods.length > 256) {
          const first = periods.shift(), next = periods[0];
          if (first && next) next.at = first.at;
        }
        feed.vacancies.set(channel, periods);
      } else if (previousBreak) {
        previousBreak.resumeAt = Math.min(previousBreak.resumeAt, Math.max(previousBreak.at + 1, at));
      }
    } else if (/^target-[123]-active$/.test(channel)) {
      const slot = slotOf(slots, id, channel.slice(0, -7));
      channels.set(channel, item);
      const loss = slot.eligibility(asserted, item.receivedAtMs);
      if (loss || previous?.status === 'reported' && previous.value === true && !asserted) {
        clearLocation(feed, slots);
        interrupted = true;
      } else if (!previous || !asserted) slot.reset(asserted);
    } else if (/^target-[123]-[xy]$/.test(channel)) {
      const key = channel.slice(0, -2);
      const items = axes.get(key) ?? [];
      items.push(item);
      axes.set(key, items);
    }
  }
  // A room can be empty at the same instant as one of its stock zones.
  // Keep the break independently of the positive location cache, even when
  // a later group withdraws the zone before any projection is published.
  if (disabled(channels, 'held', false)) return interrupted;
  const vacantRoom = disabled(channels, 'occupancy', true);
  for (const item of group) if (item.channel.startsWith('zone-')) {
    if (vacantRoom) continue;
    const previous = channels.get(item.channel);
    if (previous?.status === 'reported' && previous.value === true &&
      (item.status !== 'reported' || item.value !== true || item.possiblyCached)) endedChannels.add(item.channel);
    channels.set(item.channel, item);
  }
  if (vacantRoom) return interrupted;
  for (const [key, readings] of axes) {
    const slot = slotOf(slots, id, key);
    if (!slot.inactive && !disabled(channels, key + '-active', true) && slot.sample(readings)) endedChannels.add(key);
  }
  return interrupted;
}

/** Latest scalars and bounded target timelines for the two configured units. */
export class SignalIndex {
  readonly #feeds = new Map<string, Feed>();
  readonly #endedChannels = new Set<string>();

  #sourceBreak = false;
  interrupted(channel: string): boolean {return this.#sourceBreak || this.#endedChannels.has(channel);}

  through(sensorId: string): number {
    const feed = this.#feeds.get(sensorId);
    return feed?.connected === true ? feed.at : Infinity;
  }

  /** Only the known mapping interval can invalidate a position. */
  vacancies(bindings: readonly (StockBinding & {detachedAt?: number})[], since: number): Vacancy[] {
    const result: Vacancy[] = [];
    for (const {sensorId, channel, detachedAt} of bindings) {
      const end = detachedAt === undefined ? Infinity : detachedAt + 1;
      for (const period of this.#feeds.get(sensorId)?.vacancies.get(channel) ?? []) {
        const resumeAt = Math.min(period.resumeAt, end);
        if (period.at < resumeAt && resumeAt > since) result.push({at: period.at, resumeAt});
      }
    }
    return result.sort((a, b) => a.at - b.at);
  }
  readonly #slots = new Map<string, Map<string, TargetTimeline>>();
  #targets(id: string) {
    const slots = this.#slots.get(id) ?? new Map<string, TargetTimeline>();
    this.#slots.set(id, slots);
    return slots;
  }
  /** Seed even when no zone has support yet. Do not overwrite a newer independent report. */
  project(sensors: readonly PresenceObservation[], now: number): void {
    for (const sensor of sensors) {
      if (sensor.connection !== 'connected') {
        this.#retire(sensor.sensorId, now);
        continue;
      }
      const slots = this.#targets(sensor.sensorId);
      for (const target of sensor.targets) {
        const at = value(target.active.receivedAtMs);
        if (at === undefined || at > now) continue;
        const timeline = slotOf(slots, sensor.sensorId, 'target-' + String(target.slot));
        timeline.eligibility(value(target.active.value) === true, at, true);
      }
    }
  }
  partial(links: readonly Link[], sensors: readonly PresenceObservation[], now: number): boolean {
    let partial = false;
    for (const link of links) {
      const sensor = sensors.find(item => item.sensorId === link.sensorId);
      if (!sensor || sensor.connection !== 'connected' || value(sensor.held.value) !== false || sensor.occupancy.value === 'vacant') return false;
      if (link.channel.startsWith('zone-')) {
        if (!sensor.zones.some(zone => 'zone-' + zone.id === link.channel && zone.value === 'occupied')) return false;
        continue;
      }
      const target = sensor.targets.find(item => link.channel === 'target-' + String(item.slot));
      if (!target || sensor.occupancy.value !== 'occupied' || value(target.active.value) !== true) return false;
      if (this.#slots.get(link.sensorId)?.get(link.channel)?.incomplete(target, now) === true) partial = true;
    }
    return partial;
  }
  contested(sources: readonly Pick<Reference, 'sensorId' | 'channel'>[], first: number): boolean {
    for (const slots of this.#slots.values()) for (const slot of slots.values()) {
      if (first <= slot.lostAt || slot.active &&
        !sources.some(source => source.sensorId === slot.sensorId && source.channel === slot.channel)) return true;
    }
    return false;
  }
  #retire(sensorId: string, now: number): void {
    for (const slot of this.#slots.get(sensorId)?.values() ?? []) slot.retire(now);
  }
  clear(): void {
    for (const feed of this.#feeds.values()) {feed.channels.clear(); feed.vacancies.clear(); feed.joinedAt = undefined;}
    this.#slots.clear();
  }
  receive(batch: SignalBatch, now: number): 'ignored' | 'updated' | 'boundary' {
    this.#endedChannels.clear();
    this.#sourceBreak = true;
    const {sensorId, runId, connection, sequence, mappingRevision: mapping, receivedAtMs, event} = batch;
    const calibration = value(batch.calibrationRevision) ?? null;
    const prior = this.#feeds.get(sensorId);
    if (!prior && this.#feeds.size >= 2) return 'ignored';
    if (prior && prior.runId === runId && (connection < prior.connection || sequence <= prior.sequence)) return 'ignored';
    if (prior && prior.runId !== runId && sequence !== 1) {
      this.#retire(sensorId, now);
      prior.channels.clear();
      retireVacancies(prior, now);
      prior.joinedAt = undefined;
      return 'boundary';
    }
    const same = prior !== undefined && prior.runId === runId && prior.connection === connection;
    const gap = same && (prior.sequence + 1 !== sequence || prior.mapping !== mapping || prior.calibration !== calibration ||
      prior.at > receivedAtMs);
    const invalid = gap || batch.dropped > 0 || receivedAtMs > now || event === 'disconnected' ||
      batch.readings.some((item, index) => item.receivedAtMs > now ||
        item.receivedAtMs < (batch.readings[index - 1]?.receivedAtMs ?? receivedAtMs));
    if (prior && (!same || invalid)) {
      this.#retire(sensorId, now);
      retireVacancies(prior, Math.min(now, receivedAtMs));
    }
    const late = !prior && !invalid && event === 'readings' && sequence > 1;
    const feed: Feed = {runId, connection, sequence, mapping, calibration, at: batch.readings.at(-1)?.receivedAtMs ?? receivedAtMs,
      vacancies: prior?.vacancies ?? new Map<string, Vacancy[]>(),
      channels: same && !invalid ? prior.channels : new Map<string, Channel>(),
      joinedAt: late ? receivedAtMs : same && !invalid && event === 'readings' ? prior.joinedAt : undefined,
      connected: late || event === 'connected' || (same && prior.connected && event !== 'disconnected')};
    this.#feeds.set(sensorId, feed);
    if (invalid) return 'boundary';
    let interrupted = !same;
    const slots = this.#targets(sensorId);
    for (const group of groups(batch)) if (advance(feed, slots, sensorId, group, this.#endedChannels)) interrupted = true;
    this.#sourceBreak = interrupted;
    return interrupted || this.#endedChannels.size > 0 ? 'boundary' : 'updated';
  }

  /** A known split in the projected pair differs from a raw batch still waiting for its map. */
  incompatible(ref: Reference, sensor: PresenceObservation): boolean {
    const target = sensor.targets.find(item => ref.channel === 'target-' + String(item.slot));
    if (!target) return false;
    const x = value(target.rawMm.xReceivedAtMs), y = value(target.rawMm.yReceivedAtMs);
    return x !== undefined && y !== undefined && Math.abs(x - y) > PAIR_SPREAD_MS;
  }

  match(ref: Reference, sensor: PresenceObservation, now: number): Match | undefined {
    const {sensorId, channel, receivedAtMs, calibrationRevision} = ref;
    const feed = this.#feeds.get(sensorId);
    if (!feed || !feed.connected || sensor.connection !== 'connected' || sensor.sensorId !== sensorId ||
      feed.mapping !== sensor.mappingRevision || feed.mapping !== ref.mappingRevision ||
      now < receivedAtMs || now - receivedAtMs >= variants.raw.maxGapMs ||
      value(sensor.held.value) !== false || !flag(feed, 'held', false, value(sensor.held.receivedAtMs))) return;
    const link = (firstSequence: number, sequence: number): Link => ({sensorId, channel, runId: feed.runId,
      connection: feed.connection, firstSequence, sequence});
    if (channel.startsWith('zone-')) {
      const item = feed.channels.get(channel);
      const stock = sensor.zones.find(zone => channel === 'zone-' + zone.id);
      if (stock?.value !== 'occupied' || value(stock.receivedAtMs) !== receivedAtMs || sensor.occupancy.value === 'vacant' ||
        !reported(item, true, receivedAtMs) || item.possiblyCached) return;
      item.matched = true;
      return {link: link(item.sequence, item.sequence), latest: receivedAtMs};
    }
    const target = sensor.targets.find(item => channel === 'target-' + String(item.slot));
    if (!target || feed.calibration !== calibrationRevision || value(target.calibrationRevision) !== calibrationRevision ||
      sensor.occupancy.value !== 'occupied' || !flag(feed, 'occupancy', true, value(sensor.occupancy.receivedAtMs)) ||
      value(target.active.value) !== true || !flag(feed, channel + '-active', true, value(target.active.receivedAtMs))) return;
    const point = value(target.apartmentMeters);
    if (!point) return;
    const pair = this.#slots.get(sensorId)?.get(channel)?.confirm(target, receivedAtMs, now);
    if (pair) return {link: link(pair.firstSequence, pair.sequence), latest: pair.latest, point};
    return;
  }
}
