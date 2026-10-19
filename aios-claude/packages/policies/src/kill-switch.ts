export interface KillSwitchState {
  engaged: boolean;
  reason: string | null;
  since: number | null;
}

type Listener = (state: KillSwitchState) => void;

/** Global stop. Engaging it aborts every running task and blocks all new execution. */
export class KillSwitch {
  private state: KillSwitchState = { engaged: false, reason: null, since: null };
  private readonly listeners = new Set<Listener>();

  get engaged(): boolean {
    return this.state.engaged;
  }

  snapshot(): KillSwitchState {
    return { ...this.state };
  }

  engage(reason = 'Engaged by owner'): KillSwitchState {
    if (!this.state.engaged) {
      this.state = { engaged: true, reason, since: Date.now() };
      this.emit();
    }
    return this.snapshot();
  }

  release(): KillSwitchState {
    if (this.state.engaged) {
      this.state = { engaged: false, reason: null, since: null };
      this.emit();
    }
    return this.snapshot();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const listener of this.listeners) listener(snap);
  }
}
