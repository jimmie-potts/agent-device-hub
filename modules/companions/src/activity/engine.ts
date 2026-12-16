import {createHash, randomUUID} from 'node:crypto';
import {errorBody, type ErrorBody} from '@jimmie-potts/event-contracts/v2';
import type {AssistantInput} from '@jimmie-potts/event-contracts/v2/assistant';
import {coreValidator} from '@jimmie-potts/event-contracts/v2/families';
import {Outcome, fullDisk, type Command, type ModuleContent, type ModuleContentRequest, type ModuleContext,
  type ModuleStagedUpload, type ModuleUploadRequest, type Outbox, type Reply, type Subscription} from '@jimmie-potts/sdk';
import {PreferenceFault, fail, id} from '../preferences/validation.js';
import {StagedInputs} from '../staged-inputs.js';
import {ActivityRecorder} from './recorder.js';
import type {ActivityConfig, ActivityEdit} from './contract.js';
import {ActivityStore, editOf} from './store.js';

const CONTROL_MS = 5000;
const digest = (value: object) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const refusal = (error: unknown) => errorBody(error instanceof PreferenceFault ? error.code : fullDisk(error) ? 'capacity' : 'unavailable');

/** Existing authenticated content and staged operator input. Never used by the model or opportunity planner. */
export class ActivityHistory {
  readonly store: ActivityStore;
  readonly #stages: StagedInputs<ActivityEdit>;
  readonly #recorder: ActivityRecorder | undefined;
  readonly #validator = coreValidator();
  #subscription: Subscription | undefined;
  #closed = false;
  constructor(readonly context: ModuleContext, readonly outbox: Outbox, readonly timeZone: string, readonly config?: ActivityConfig) {
    this.store = new ActivityStore(context.database());
    if (config && config.areas.length > 0) this.#recorder = new ActivityRecorder(context, outbox, this.store, config);
    this.#stages = new StagedInputs(context.database(), 'activity');
  }
  async start(): Promise<void> {
    this.#recorder?.start();
    this.#subscription = await this.context.sdk.respond<AssistantInput>('bunny.cmd.assistant-input.activity', command => this.#edit(command));
  }
  async stop(): Promise<void> {this.#closed = true; await this.#subscription?.close(); await this.#recorder?.stop();}

  content(ref: string, request?: ModuleContentRequest): ModuleContent | ErrorBody | undefined {
    if (ref !== 'activity-history') return undefined;
    if (this.#closed || this.#recorder?.failed() === true || this.context.signal.aborted || request?.signal.aborted === true) return errorBody('unavailable');
    try {
      const value = this.store.document(request?.query ?? {}, this.timeZone, this.config?.singleOccupant ?? false);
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
      const input = editOf(value), now = this.context.clock.now();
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
        this.store.edit(editOf(staged.input), now);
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
