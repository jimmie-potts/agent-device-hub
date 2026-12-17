import {PAIR_SPREAD_MS, type SignalBatch, type SignalReading, type PresenceObservation, type Tagged} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Link, Reference} from './contract.js';
import {variants} from './filter.js';

export type Match = {link: Link; latest: number; point?: {x: number; z: number}};
type Channel = SignalReading & {sequence: number};
type Feed = {runId: string; connection: number; sequence: number; mapping: number; calibration: number | null;
  at: number; channels: Map<string, Channel>; connected: boolean};
const value = <T>(tag: Tagged<T>) => tag.status === 'known' ? tag.value : undefined;
const reported = (item: Channel | undefined, expected: number | boolean | undefined, at: number | undefined): item is Channel =>
  item?.status === 'reported' && item.value === expected && item.receivedAtMs === at;

/** Latest scalars for the two configured units. The producer and the SDK validate the closed envelope. */
export class SignalIndex {
  readonly #feeds = new Map<string, Feed>();
  clear(): void {
    for (const feed of this.#feeds.values()) feed.channels.clear();
  }
  receive(batch: SignalBatch, now: number): 'ignored' | 'updated' | 'boundary' {
    const {sensorId, runId, connection, sequence, mappingRevision: mapping, receivedAtMs, event} = batch;
    const calibration = value(batch.calibrationRevision) ?? null;
    const prior = this.#feeds.get(sensorId);
    if (!prior && this.#feeds.size >= 2) return 'ignored';
    if (prior && prior.runId === runId && (connection < prior.connection || sequence <= prior.sequence)) return 'ignored';
    if (prior && prior.runId !== runId && sequence !== 1) {
      prior.channels.clear();
      return 'boundary';
    }
    const same = prior !== undefined && prior.runId === runId && prior.connection === connection;
    const gap = same && (prior.sequence + 1 !== sequence || prior.mapping !== mapping || prior.calibration !== calibration ||
      prior.at > receivedAtMs);
    const invalid = gap || batch.dropped > 0 || receivedAtMs > now || event === 'disconnected' ||
      batch.readings.some((item, index) => item.receivedAtMs > now ||
        item.receivedAtMs < (batch.readings[index - 1]?.receivedAtMs ?? receivedAtMs));
    const feed: Feed = {runId, connection, sequence, mapping, calibration, at: batch.readings.at(-1)?.receivedAtMs ?? receivedAtMs,
      channels: same && !invalid ? prior.channels : new Map<string, Channel>(), connected: event === 'connected' || (same && prior.connected && event !== 'disconnected')};
    this.#feeds.set(sensorId, feed);
    if (invalid) return 'boundary';
    let interrupted = !same;
    for (const item of batch.readings) {
      const {channel} = item;
      if (channel === 'held' && (item.status !== 'reported' || item.value !== false) ||
          channel === 'occupancy' && (item.status !== 'reported' || item.value !== true)) {
        for (const key of feed.channels.keys()) if (key.startsWith('zone-') || key.startsWith('target-')) feed.channels.delete(key);
        interrupted = true;
      }
      if (channel.startsWith('target-') && (channel.endsWith('-active') && (item.status !== 'reported' || item.value !== true) ||
          /-[xy]$/.test(channel) && item.status !== 'reported')) {
        const prefix = channel.slice(0, channel.lastIndexOf('-'));
        if (feed.channels.has(prefix + '-x') || feed.channels.has(prefix + '-y')) interrupted = true;
        feed.channels.delete(prefix + '-x');
        feed.channels.delete(prefix + '-y');
      }
      const previous = feed.channels.get(channel);
      if (channel.startsWith('zone-') && (item.status !== 'reported' || item.value === false) &&
        previous?.status === 'reported' && previous.value === true) interrupted = true;
      feed.channels.set(channel, {...item, sequence});
    }
    return interrupted ? 'boundary' : 'updated';
  }

  match(ref: Reference, sensor: PresenceObservation, now: number): Match | undefined {
    const {sensorId, channel, receivedAtMs, calibrationRevision} = ref;
    const feed = this.#feeds.get(sensorId);
    if (!feed || !feed.connected || sensor.connection !== 'connected' || sensor.sensorId !== sensorId ||
      feed.mapping !== sensor.mappingRevision || feed.mapping !== ref.mappingRevision ||
      now < receivedAtMs || now - receivedAtMs >= variants.raw.maxGapMs ||
      value(sensor.held.value) !== false || !reported(feed.channels.get('held'), false, value(sensor.held.receivedAtMs))) return;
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
      sensor.occupancy.value !== 'occupied' || !reported(feed.channels.get('occupancy'), true, value(sensor.occupancy.receivedAtMs)) ||
      value(target.active.value) !== true || !reported(feed.channels.get(channel + '-active'), true, value(target.active.receivedAtMs))) return;
    const x = feed.channels.get(channel + '-x'), y = feed.channels.get(channel + '-y'), point = value(target.apartmentMeters);
    const raw = target.rawMm;
    if (!point || !reported(x, value(raw.x), value(raw.xReceivedAtMs)) || !reported(y, value(raw.y), value(raw.yReceivedAtMs)) ||
      x.possiblyCached || y.possiblyCached || x.unit !== 'mm' || y.unit !== 'mm' ||
      Math.min(x.receivedAtMs, y.receivedAtMs) !== receivedAtMs) return;
    const latest = Math.max(x.receivedAtMs, y.receivedAtMs);
    if (latest > now || latest - receivedAtMs > PAIR_SPREAD_MS) return;
    return {link: link(Math.min(x.sequence, y.sequence), Math.max(x.sequence, y.sequence)), latest, point};
  }
}
