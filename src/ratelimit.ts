/** Per-Identity sliding-window limit on tool calls. Owners are never limited. */
import type { Identity } from "./identity.js";

export class RateLimiter {
  private readonly calls = new Map<string, number[]>();

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now
  ) {}

  /** Throws a readable error when a Guest is over the limit. */
  check(identity: Identity): void {
    if (identity.tier === "owner") return;
    const t = this.now();
    const recent = (this.calls.get(identity.subject) ?? []).filter((c) => t - c < 60_000);
    if (recent.length >= this.perMinute) {
      const waitS = Math.ceil((60_000 - (t - recent[0]!)) / 1000);
      throw new Error(`Rate limit reached (${this.perMinute} calls per minute). Try again in ${waitS} seconds.`);
    }
    recent.push(t);
    this.calls.set(identity.subject, recent);
    if (this.calls.size > 10_000) this.sweep(t);
  }

  private sweep(t: number): void {
    for (const [k, v] of this.calls) if (v.every((c) => t - c >= 60_000)) this.calls.delete(k);
  }
}
