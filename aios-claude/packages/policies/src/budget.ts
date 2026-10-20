export interface BudgetSnapshot {
  capUsd: number;
  spentUsd: number;
  reservedUsd: number;
  remainingUsd: number;
}

/**
 * Session spend ceiling for cloud models. Reserve before a call (worst case),
 * settle with the actual usage afterwards. Local inference never touches it.
 * A server that runs for weeks (the hosted HQ) uses `daily`: the cap applies per
 * local calendar day instead of per process.
 */
export class SessionBudget {
  private spent = 0;
  private reserved = 0;
  private day: string;

  constructor(private readonly capUsd: number, private readonly options: { daily?: boolean; now?: () => Date } = {}) {
    this.day = this.today();
  }

  private today(): string {
    const d = (this.options.now ?? (() => new Date()))();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  /** A new day starts with nothing spent (reservations in flight still settle). */
  private roll(): void {
    if (!this.options.daily) return;
    const day = this.today();
    if (day !== this.day) {
      this.day = day;
      this.spent = 0;
    }
  }

  snapshot(): BudgetSnapshot {
    this.roll();
    return {
      capUsd: this.capUsd,
      spentUsd: round(this.spent),
      reservedUsd: round(this.reserved),
      remainingUsd: round(Math.max(0, this.capUsd - this.spent - this.reserved)),
    };
  }

  /** Returns a settle function, or null when the reservation would exceed the cap. */
  reserve(estimateUsd: number): ((actualUsd: number) => void) | null {
    this.roll();
    const estimate = Math.max(0, estimateUsd);
    if (this.spent + this.reserved + estimate > this.capUsd + 1e-12) return null;
    this.reserved += estimate;
    let settled = false;
    return (actualUsd: number) => {
      if (settled) return;
      settled = true;
      this.reserved = Math.max(0, this.reserved - estimate);
      this.spent += Math.max(0, actualUsd);
    };
  }
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}
