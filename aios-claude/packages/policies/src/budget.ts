export interface BudgetSnapshot {
  capUsd: number;
  spentUsd: number;
  reservedUsd: number;
  remainingUsd: number;
}

/**
 * Session spend ceiling for cloud models. Reserve before a call (worst case),
 * settle with the actual usage afterwards. Local inference never touches it.
 */
export class SessionBudget {
  private spent = 0;
  private reserved = 0;

  constructor(private readonly capUsd: number) {}

  snapshot(): BudgetSnapshot {
    return {
      capUsd: this.capUsd,
      spentUsd: round(this.spent),
      reservedUsd: round(this.reserved),
      remainingUsd: round(Math.max(0, this.capUsd - this.spent - this.reserved)),
    };
  }

  /** Returns a settle function, or null when the reservation would exceed the cap. */
  reserve(estimateUsd: number): ((actualUsd: number) => void) | null {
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
