import type {Cancel, ModuleContext, SyncedCopy} from '@jimmie-potts/sdk';

/** Follow a single owner. Never serve a stale snapshot through a sync gap. */
export class OwnerCopy<T extends object> {
  #copy: SyncedCopy<T> | undefined;
  #work: Promise<void> | undefined;
  #retry: Cancel | undefined;
  #delay = 1000;
  #fresh = false;
  #closed = false;
  constructor(private readonly context: ModuleContext, private readonly owner: string,
    private readonly family: string, private readonly changed?: () => void) {}

  start(): void {this.#work = this.#follow();}
  records(): readonly T[] | undefined {
    return this.#fresh ? this.#copy?.states().map(record => record.data) : undefined;
  }
  async close(): Promise<void> {
    this.#closed = true;
    this.#retry?.();
    await this.#work;
    await this.#copy?.close();
  }

  async #follow(): Promise<void> {
    await this.#copy?.close();
    this.#copy = undefined;
    if (this.#closed) return;
    let replacing = false;
    try {
      const result = await this.context.sdk.sync<T>([this.family], change => {
        if (change.type === 'failed') {replacing = true; this.#resync();}
        if (change.type === 'synced') {
          replacing = false;
          this.#fresh = this.#copy !== undefined;
        }
        if (this.#fresh) this.changed?.();
      }, {owner: this.owner, timeoutMs: 5000, onRestarted: () => {replacing = true; this.#fresh = false; this.changed?.();}});
      if (result.status !== 'synced') {this.#resync(); return;}
      if (this.#closed) {await result.copy.close(); return;}
      this.#copy = result.copy;
      this.#fresh = !replacing;
      this.#delay = 1000;
      if (this.#fresh) this.changed?.();
    } catch {this.#resync();}
  }
  #resync(): void {
    this.#fresh = false;
    if (this.#closed || this.#retry !== undefined) return;
    this.changed?.();
    this.#retry = this.context.scheduler.after(this.#delay, () => {this.#retry = undefined; this.start();});
    this.#delay = Math.min(this.#delay * 2, 30_000);
  }
}
