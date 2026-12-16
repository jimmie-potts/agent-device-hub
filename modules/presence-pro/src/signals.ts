import {randomUUID} from 'node:crypto';
import {Outcome, recordLog, type ModuleContext} from '@jimmie-potts/sdk';
import {signalChannels, type PresenceConfig, type SensorConfig, type SignalChannel} from './configuration.js';
import {known, unknown, SIGNAL_BATCH_SIZE, SIGNAL_SCHEMA, SIGNAL_TYPE, SIGNAL_UNITS,
  type SignalBatch, type SignalReading, type SignalUnit} from './contracts.js';
import type {ScalarReport} from './projection.js';

const MAX_PENDING_BATCHES = 8;

function reading(channel: SignalChannel, report: ScalarReport, receivedAtMs: number, possiblyCached: boolean): SignalReading {
  const binary = channel.type === 'BinarySensor';
  const unit: SignalUnit = binary ? 'binary' : SIGNAL_UNITS.find(item => item !== 'binary' && item === report.unit) ?? 'unknown';
  const fields = {channel: channel.name, receivedAtMs, possiblyCached, unit};
  if (report.missing === true) return {...fields, status: 'missing'};
  const {value} = report;
  if ((binary && typeof value === 'boolean') || (!binary && typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9)) {
    return {...fields, status: 'reported', value};
  }
  return {...fields, status: 'invalid'};
}

/** One independent, bounded writer per sensor. A slow subscriber cannot hold up the map or the other sensor. */
export class SignalWriter {
  readonly #context: ModuleContext<PresenceConfig>;
  readonly #config: SensorConfig;
  readonly #runId = randomUUID();
  readonly #channels: Map<number, SignalChannel>;
  readonly #seen = new Set<number>();
  readonly #pending: SignalBatch[] = [];
  #connection = 0;
  #sequence = 0;
  #dropped = 0;
  #writing: Promise<void> | undefined;

  constructor(context: ModuleContext<PresenceConfig>, config: SensorConfig) {
    this.#context = context;
    this.#config = config;
    this.#channels = new Map(signalChannels(config).map(channel => [channel.binding.key, channel]));
  }

  begin(): void {
    this.#connection++;
    this.#seen.clear();
  }

  boundary(event: 'connected' | 'disconnected'): void {
    this.#enqueue(event, this.#context.clock.now());
  }

  report(report: ScalarReport, at: number): 'map' | 'history-only' {
    const channel = this.#channels.get(report.key);
    if (!channel) return 'map'; // Settings affect projection only.
    const item = reading(channel, report, at, !this.#seen.has(report.key));
    this.#seen.add(report.key);
    const last = this.#pending.at(-1);
    const batch = last?.event === 'readings' && last.connection === this.#connection && last.readings.length < SIGNAL_BATCH_SIZE
      ? last : this.#enqueue('readings', at);
    batch.readings.push(item);
    return channel.mapInput ? 'map' : 'history-only';
  }

  #enqueue(event: SignalBatch['event'], receivedAtMs: number): SignalBatch {
    const {id, mappingRevision, calibration} = this.#config;
    const batch: SignalBatch = {
      sensorId: id, runId: this.#runId, connection: this.#connection, mappingRevision,
      calibrationRevision: calibration ? known(calibration.revision) : unknown(),
      configured: Array.from(this.#channels.values(), channel => channel.name),
      sequence: ++this.#sequence, event, receivedAtMs, dropped: 0, readings: [],
    };
    if (this.#pending.length === MAX_PENDING_BATCHES) {
      this.#dropped += this.#pending.shift()?.readings.length ?? 0;
    }
    this.#pending.push(batch);
    // Group synchronous arrivals, then remove the batch before awaiting publication.
    this.#writing ??= Promise.resolve().then(() => this.#drain());
    return batch;
  }

  async #drain(): Promise<void> {
    for (let batch = this.#pending.shift(); batch; batch = this.#pending.shift()) {
      batch.dropped = this.#dropped;
      this.#dropped = 0;
      try {
        await this.#context.sdk.publish(`bunny.event.presence-signals.${batch.sensorId}`, {
          kind: 'occurrence', type: SIGNAL_TYPE, subject: batch.sensorId, dataschema: SIGNAL_SCHEMA, data: batch,
        });
      } catch {
        this.#dropped += batch.dropped + batch.readings.length;
        recordLog(this.#context.log, 'operation.failed', {'bunny.operation': 'storage', 'bunny.outcome': Outcome.failed, 'bunny.code': 'unavailable'});
      }
    }
    this.#writing = undefined;
  }

  async flush(): Promise<void> { await this.#writing; }
}
