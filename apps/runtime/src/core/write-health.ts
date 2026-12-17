// Write health is independent of admission. A refused save leaves committed reads available.
import {fullDisk, recordLog, SUMMARY_MS, type Clock, type Logger} from '@jimmie-potts/sdk';

const MAX_DURATION_MS = 86_400_000;

type Reason = 'capacity' | 'internal';
export type WriteHealth = {readonly status: 'ok'} | {
  readonly status: 'refusing'; readonly code: Reason; readonly since: number; readonly count: number;
};

/** Each caller retains its existing refusal even when its diagnostic code differs. */
export const writeReplies = {
  capacity: {access: 'capacity', tracker: 'unavailable', detail: 'storage-full'},
  internal: {access: 'unavailable', tracker: 'internal', detail: 'the core store failed'},
} as const;

/** Parts use the diagnostic code directly. */
export function writeCode(error: unknown): Reason {
  return fullDisk(error) ? 'capacity' : 'internal';
}

export function databaseError(error: unknown): boolean {
  return fullDisk(error) || (error instanceof Error && (
    ('code' in error && error.code === 'ERR_SQLITE_ERROR') || ('errcode' in error && typeof error.errcode === 'number')
  ));
}

/** One condition for all core writes. Only a verified commit can end it. */
export class StoreWrites {
  #health: WriteHealth = {status: 'ok'};
  #reportedAt = 0;
  #reportedCount = 0;

  constructor(private readonly clock: Clock, private readonly log?: Logger, private readonly onFailure?: () => void) {}

  get health(): WriteHealth {return this.#health;}

  failed(error: unknown): void {
    const now = this.clock.now(), prior = this.#health;
    const first = prior.status === 'ok';
    const code = writeCode(error), since = first ? now : prior.since, count = first ? 1 : prior.count + 1;
    this.#health = {status: 'refusing', code, since, count};
    if (first) {
      try {this.onFailure?.();} catch { /* Preserve the original refusal. */ }
    }
    if (this.log === undefined) return;
    const fields = {'bunny.operation': 'storage', 'bunny.outcome': 'unavailable', 'bunny.code': code};
    try {
      this.log.debug('operation.failed', fields);
      if (!first && now - this.#reportedAt < SUMMARY_MS) return;
      const summary = first ? {} : {'bunny.duration_ms': Math.min(MAX_DURATION_MS, Math.max(0, now - since)),
        'bunny.attempt_count': count - this.#reportedCount};
      this.#reportedAt = now;
      this.#reportedCount = count;
      recordLog(this.log, 'operation.failed', {...fields, ...summary});
    } catch { /* Diagnostics cannot change a refusal. */ }
  }

  committed(): void {
    const prior = this.#health;
    if (prior.status === 'ok') return;
    this.#health = {status: 'ok'};
    if (this.log === undefined) return;
    try {
      recordLog(this.log, 'operation.completed', {'bunny.operation': 'storage', 'bunny.outcome': 'current',
        'bunny.duration_ms': Math.min(MAX_DURATION_MS, Math.max(0, this.clock.now() - prior.since))});
    } catch { /* Diagnostics cannot change a commit. */ }
  }
}
