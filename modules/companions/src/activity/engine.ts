import {createHash, randomUUID} from 'node:crypto';
import {errorBody, type ErrorBody} from '@jimmie-potts/event-contracts/v2';
import type {ActivityLabelState} from '@jimmie-potts/event-contracts/v2/companions';
import type {AssistantInput} from '@jimmie-potts/event-contracts/v2/assistant';
import {coreValidator} from '@jimmie-potts/event-contracts/v2/families';
import {Outcome, fullDisk, type Command, type ModuleContent, type ModuleContentRequest, type ModuleContext,
  type ModuleStagedUpload, type ModuleUploadRequest, type Outbox, type Reply, type Subscription} from '@jimmie-potts/sdk';
import {PreferenceFault, fail, id, object} from '../preferences/validation.js';
import {StagedInputs} from '../staged-inputs.js';
import type {PostureEvidence} from './estimates.js';
import {compare, type SignalRead} from './comparison.js';
import {ActivityRecorder} from './recorder.js';
import {labelInput} from './labels.js';
import type {ActivityConfig, ActivityEdit, LabelInput} from './contract.js';
import {ActivityStore, editOf} from './store.js';

const inputOf = (value: unknown): ActivityEdit | LabelInput => object(value) && value.action === 'label' ? labelInput(value) : editOf(value);
export const activityLabelDraft = (data: ActivityLabelState) => ({kind: 'state' as const, type: 'org.bunny.activity-label-state.updated',
  subject: 'activity', dataschema: 'https://bunny.invalid/events/activity-label-state/2.0', data});

const CONTROL_MS = 5000;
const digest = (value: object) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const refusal = (error: unknown) => errorBody(error instanceof PreferenceFault ? error.code : fullDisk(error) ? 'capacity' : 'unavailable');

/** Existing authenticated content and staged operator input. Never used by the model or opportunity planner. */
export class ActivityHistory {
  readonly store: ActivityStore;
  signals: SignalRead | undefined;
  #comparing = false;
  readonly #stages: StagedInputs<ActivityEdit | LabelInput>;
  readonly #recorder: ActivityRecorder | undefined;
  readonly #validator = coreValidator();
  #subscription: Subscription | undefined;
  #closed = false;
  constructor(readonly context: ModuleContext, readonly outbox: Outbox, readonly timeZone: string, readonly config?: ActivityConfig) {
    this.store = new ActivityStore(context.database());
    if (config && config.areas.length > 0) this.#recorder = new ActivityRecorder(context, outbox, this.store, config);
    this.#stages = new StagedInputs(context.database(), 'activity');
  }
  candidate(zoneId: string): string | undefined {
    if (this.#closed || this.context.signal.aborted) return;
    return this.#recorder?.estimates.candidate(zoneId);
  }
  posture(zoneId: string, evidence: PostureEvidence): boolean {
    if (this.#closed || this.context.signal.aborted) return false;
    return this.#recorder?.estimates.posture(zoneId, evidence, this.context.clock.now()) ?? false;
  }
  inspect(): ActivityLabelState {return {id: 'activity', revision: this.store.labelRevision()};}
  async start(): Promise<void> {
    await this.#recorder?.start();
    this.#subscription = await this.context.sdk.respond<AssistantInput>('bunny.cmd.assistant-input.activity', command => this.#edit(command));
  }
  async stop(): Promise<void> {this.#closed = true; await this.#subscription?.close(); await this.#recorder?.stop();}

  async #comparison(request?: ModuleContentRequest): Promise<ModuleContent | ErrorBody> {
    if (!this.signals || !request) return errorBody('unavailable');
    if (this.#comparing) return errorBody('capacity');
    this.#comparing = true;
    try {
      const signal = AbortSignal.any([request.signal, this.context.signal]);
      const result = await compare(this.store, request.query, this.timeZone, this.signals, signal);
      if (signal.aborted || this.#closed || this.#recorder?.failed() === true) fail('unavailable');
      return {type: 'application/json', bytes: Buffer.from(JSON.stringify(result))};
    } catch (error) {return refusal(error);}
    finally {this.#comparing = false;}
  }

  content(ref: string, request?: ModuleContentRequest): ModuleContent | ErrorBody | undefined | Promise<ModuleContent | ErrorBody> {
    if (ref !== 'activity-history' && ref !== 'activity-labels' && ref !== 'activity-comparison') return undefined;
    if (this.#closed || this.#recorder?.failed() === true || this.context.signal.aborted || request?.signal.aborted === true) return errorBody('unavailable');
    try {
      if (ref === 'activity-comparison') return this.#comparison(request);
      const value = ref === 'activity-labels' ?
        this.store.labels(request?.query ?? {}, this.context.clock.now(), this.timeZone, this.config, this.#recorder?.map()) :
        this.store.document(request?.query ?? {}, this.timeZone, this.config?.singleOccupant ?? false);
      const bytes = Buffer.from(JSON.stringify(value));
      if (bytes.length > 4 * 1024 * 1024) fail('capacity');
      return {type: 'application/json', bytes};
    } catch (error) {return refusal(error);}
  }

  stage(request: ModuleUploadRequest): ModuleStagedUpload | ErrorBody {
    if (this.#closed || this.context.signal.aborted || request.signal.aborted) return errorBody('unavailable');
    if (request.target !== 'activity' || request.name !== 'activity.json' || !id(request.requestId) || request.bytes.length > 8192) return errorBody('invalid-request');
    try {
      let value: unknown;
      try {value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(request.bytes));} catch {fail('invalid-request');}
      const input = inputOf(value), now = this.context.clock.now();
      this.#stages.expireStages(now);
      if (this.#stages.receipt(request.requestId) !== undefined) fail('duplicate-conflict');
      const prior = this.#stages.inputFor(request.requestId);
      if (prior && digest(prior.input) !== digest(input)) fail('duplicate-conflict');
      if (!prior && this.#stages.stagedCount() >= 8) fail('capacity');
      const stage = prior ?? {ref: randomUUID(), requestId: request.requestId, input, expires: now + CONTROL_MS};
      if (!prior) this.#stages.stage(stage);
      return {data: {inputRef: stage.ref}, finish: reply => {
        if ('error' in reply && reply.error.code !== 'uncertain-result') this.#stages.discard(stage.ref);
      }};
    } catch (error) {return refusal(error);}
  }

  async #edit(command: Command<AssistantInput>): Promise<Reply> {
    if (this.#closed || this.context.signal.aborted) return errorBody('unavailable');
    if (command.source !== 'bunny/core' || command.subject !== 'activity') return errorBody('forbidden');
    const now = this.context.clock.now();
    const checked = this.#validator.validate(command, {nowMs: now});
    if (!checked.ok) return {error: checked.error};
    if (now - Date.parse(command.time) >= CONTROL_MS) return errorBody('expired');
    try {
      const edited = await this.outbox.transaction(add => {
        const {requestId, inputRef} = command.data;
        const fingerprint = digest(command.data), previous = this.#stages.receipt(requestId);
        if (previous !== undefined) {
          if (previous !== fingerprint) fail('duplicate-conflict');
          return undefined;
        }
        const staged = this.#stages.input(inputRef) ?? fail('invalid-request');
        if (staged.requestId !== requestId || staged.ref !== inputRef) fail('invalid-request');
        if (staged.expires <= now) fail('expired');
        const input = inputOf(staged.input);
        if (input.action === 'label') {
          const map = this.#recorder?.map();
          if (!map || !this.config || this.#recorder?.failed() === true) fail('unavailable');
          this.store.label(input, now, this.config, map);
        } else this.store.edit(input, now);
        this.store.changed();
        add('bunny.state.activity-label-state.activity', activityLabelDraft(this.inspect()), {parent: command});
        this.#stages.discard(inputRef);
        this.#stages.remember(requestId, fingerprint);
        add('bunny.event.assistant-input.activity', {kind: 'outcome', type: 'org.bunny.assistant.input.completed', subject: 'activity',
          dataschema: 'https://bunny.invalid/events/outcome/2.0', data: {requestId, result: Outcome.succeeded, evidence: Outcome.observed}}, {parent: command});
        return staged.input.id;
      });
      if (edited !== undefined) this.#recorder?.edited(edited, now);
      return {status: 'accepted'};
    } catch (error) {return refusal(error);}
  }
}
