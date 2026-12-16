// Storage admission for the core. The core's existing operation queue serializes
// starts and retries. Ordinary readers can inspect availability without joining it.
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import {SdkError, type Clock} from '@jimmie-potts/sdk';
import {HistoryPreparationRequired} from './history-indexes.js';
import type {Backoff} from './backoff.js';

const steps = ['open', 'sessions', 'outbox', 'capture', 'lighting', 'targets'] as const;
type Step = typeof steps[number];
type Reason = 'capacity' | 'unavailable';
type StorageState =
  | {phase: 'opening'}
  | {phase: 'recovering'; step: Exclude<Step, 'open'>}
  | {phase: 'unavailable'; step: Step; reason: Reason; retryAt: number}
  | {phase: 'preparation-required'}
  | {phase: 'ready' | 'stopping' | 'stopped'};

export interface StorageAccess {
  /** Resolves when startup finishes, including a recoverable capacity refusal. */
  readonly initialAttempt: Promise<void>;
  /** A snapshot only. Checking this never starts or waits for recovery. */
  readonly available: boolean;
}

export class StorageLifecycle {
  #state: StorageState = {phase: 'opening'};

  constructor(private readonly clock: Clock, private readonly backoff: Backoff, private readonly connected: () => boolean) {}

  get state(): Readonly<StorageState> {return this.#state;}
  get available(): boolean {return this.#state.phase === 'ready' && this.connected();}
  get stopping(): boolean {return this.#state.phase === 'stopping' || this.#state.phase === 'stopped';}

  requireAvailable(): void {
    if (!this.available) throw new SdkError(errorBody('unavailable', {detail: 'the core store is not ready'}));
  }

  /** A failed open waits for an eligible request. Only an interrupted recovery
   * of an already open store needs the core's existing startup retry timer. */
  get retryAt(): number | undefined {
    const state = this.#state;
    return state.phase === 'unavailable' && state.step !== 'open' ? state.retryAt : undefined;
  }

  /** Run only on the owner queue. A stop can interrupt any await. Advance the
   * checkpoint only on success so a retry never replays completed work. */
  async recover(work: Record<Step, () => Promise<void>>, classify: (error: unknown, step: Step) => Reason): Promise<void> {
    const state = this.#state;
    if (state.phase !== 'opening' && state.phase !== 'unavailable') return;
    if (!this.backoff.ready(this.clock.now())) return;
    const first = state.phase === 'opening' ? 'open' : state.step;
    for (const step of steps.slice(steps.indexOf(first))) {
      if (this.stopping) return;
      this.#state = step === 'open' ? {phase: 'opening'} : {phase: 'recovering', step};
      try {
        await work[step]();
      } catch (error) {
        if (this.stopping) return;
        if (step === 'open' && error instanceof HistoryPreparationRequired) this.#state = {phase: 'preparation-required'};
        else this.#refused(step, classify(error, step));
        return;
      }
    }
    if (this.stopping) return;
    this.backoff.reset();
    this.#state = {phase: 'ready'};
  }

  // The runtime supplies the initial display list after module admission.
  targetsRefused(reason: Reason): void {
    if (this.#state.phase === 'ready') this.#refused('targets', reason);
  }

  #refused(step: Step, reason: Reason): void {
    this.backoff.failed(this.clock.now());
    this.#state = {phase: 'unavailable', step, reason, retryAt: this.backoff.next};
  }

  stop(): void {if (!this.stopping) this.#state = {phase: 'stopping'};}
  closed(): void {this.#state = {phase: 'stopped'};}
}
