import {PAIR_SPREAD_MS, type SignalBatch, type SignalReading, type PresenceObservation, type Tagged} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Link, Reference} from './contract.js';
import {variants} from './filter.js';

export type Match = {link: Link; latest: number; point?: {x: number; z: number}};
type Channel = SignalReading & {sequence: number; matched?: boolean};
type Feed = {runId: string; connection: number; sequence: number; mapping: number; calibration: number | null;
  at: number; channels: Map<string, Channel>; connected: boolean; joinedAt: number | undefined};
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

function clearLocation(channels: Map<string, Channel>): void {
  for (const key of channels.keys()) if (key.startsWith('zone-') || /^target-\d-[xy]$/.test(key)) channels.delete(key);
}

/** Preserve interruptions even when several reports collapse into a single map update. */
function apply(channels: Map<string, Channel>, item: Channel): boolean {
  const {channel} = item;
  const previous = channels.get(channel);
  const asserted = item.status === 'reported' && item.value === true;
  const wasActive = previous?.status === 'reported' && previous.value === true;
  if (channel === 'held' || channel === 'occupancy') {
    channels.set(channel, item);
    const blocked = disabled(channels, channel, channel === 'occupancy');
    if (blocked) clearLocation(channels);
    return blocked;
  }
  if (channel.startsWith('target-') && channel.endsWith('-active')) {
    const key = channel.slice(0, -7);
    channels.set(channel, item);
    if (asserted) return false;
    const hadLocation = channels.has(key + '-x') || channels.has(key + '-y');
    if (wasActive || hadLocation) clearLocation(channels);
    return wasActive || hadLocation;
  }
  if (disabled(channels, 'held', false) || disabled(channels, 'occupancy', true)) return false;
  if (channel.startsWith('zone-')) {
    channels.set(channel, item);
    return wasActive && (!asserted || item.possiblyCached);
  }
  if (!/^target-\d-[xy]$/.test(channel)) return false;
  const key = channel.slice(0, -2);
  if (disabled(channels, key + '-active', true)) return false;
  const invalid = item.status !== 'reported' || item.possiblyCached || item.unit !== 'mm';
  const unseen = previous?.status === 'reported' && previous.matched !== true && item.status === 'reported' && previous.value !== item.value;
  if (invalid || unseen) {
    channels.delete(key + '-x');
    channels.delete(key + '-y');
  }
  if (!invalid) channels.set(channel, item);
  return invalid || unseen;
}

/** Latest scalars for the two configured units. The producer and the SDK validate the closed envelope. */
export class SignalIndex {
  readonly #feeds = new Map<string, Feed>();
  clear(): void {
    for (const feed of this.#feeds.values()) {feed.channels.clear(); feed.joinedAt = undefined;}
  }
  receive(batch: SignalBatch, now: number): 'ignored' | 'updated' | 'boundary' {
    const {sensorId, runId, connection, sequence, mappingRevision: mapping, receivedAtMs, event} = batch;
    const calibration = value(batch.calibrationRevision) ?? null;
    const prior = this.#feeds.get(sensorId);
    if (!prior && this.#feeds.size >= 2) return 'ignored';
    if (prior && prior.runId === runId && (connection < prior.connection || sequence <= prior.sequence)) return 'ignored';
    if (prior && prior.runId !== runId && sequence !== 1) {
      prior.channels.clear();
      prior.joinedAt = undefined;
      return 'boundary';
    }
    const same = prior !== undefined && prior.runId === runId && prior.connection === connection;
    const gap = same && (prior.sequence + 1 !== sequence || prior.mapping !== mapping || prior.calibration !== calibration ||
      prior.at > receivedAtMs);
    const invalid = gap || batch.dropped > 0 || receivedAtMs > now || event === 'disconnected' ||
      batch.readings.some((item, index) => item.receivedAtMs > now ||
        item.receivedAtMs < (batch.readings[index - 1]?.receivedAtMs ?? receivedAtMs));
    const late = !prior && !invalid && event === 'readings' && sequence > 1;
    const feed: Feed = {runId, connection, sequence, mapping, calibration, at: batch.readings.at(-1)?.receivedAtMs ?? receivedAtMs,
      channels: same && !invalid ? prior.channels : new Map<string, Channel>(),
      joinedAt: late ? receivedAtMs : same && !invalid && event === 'readings' ? prior.joinedAt : undefined,
      connected: late || event === 'connected' || (same && prior.connected && event !== 'disconnected')};
    this.#feeds.set(sensorId, feed);
    if (invalid) return 'boundary';
    let interrupted = !same;
    for (const item of batch.readings) if (apply(feed.channels, {...item, sequence})) interrupted = true;
    return interrupted ? 'boundary' : 'updated';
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
      return {link: link(item.sequence, item.sequence), latest: receivedAtMs};
    }
    const target = sensor.targets.find(item => channel === 'target-' + String(item.slot));
    if (!target || feed.calibration !== calibrationRevision || value(target.calibrationRevision) !== calibrationRevision ||
      sensor.occupancy.value !== 'occupied' || !flag(feed, 'occupancy', true, value(sensor.occupancy.receivedAtMs)) ||
      value(target.active.value) !== true || !flag(feed, channel + '-active', true, value(target.active.receivedAtMs))) return;
    const x = feed.channels.get(channel + '-x'), y = feed.channels.get(channel + '-y'), point = value(target.apartmentMeters);
    const raw = target.rawMm;
    if (!point || !reported(x, value(raw.x), value(raw.xReceivedAtMs)) || !reported(y, value(raw.y), value(raw.yReceivedAtMs)) ||
      x.possiblyCached || y.possiblyCached || x.unit !== 'mm' || y.unit !== 'mm' ||
      Math.min(x.receivedAtMs, y.receivedAtMs) !== receivedAtMs) return;
    const latest = Math.max(x.receivedAtMs, y.receivedAtMs);
    if (latest > now || latest - receivedAtMs > PAIR_SPREAD_MS) return;
    x.matched = y.matched = true;
    return {link: link(Math.min(x.sequence, y.sequence), Math.max(x.sequence, y.sequence)), latest, point};
  }
}
