/**
 * Prompt-cache accounting arithmetic, kept out of the components so the
 * unknown-vs-zero rules are testable on their own.
 *
 * The one rule everything here exists to enforce: a missing cache figure means
 * the provider reported nothing, which is UNKNOWN. Treating it as zero prints a
 * confident 0% hit rate over traffic that is typically ~99% cached, and that is
 * exactly how a ~10x cost overstatement went unnoticed on this screen.
 */

/** The cache-relevant fields of one recorded turn. */
export type TurnCacheUsage = {
  /** TOTAL input, cache reads and writes included. */
  promptTokens: number;
  completionTokens?: number;
  /** Absent/null = the provider reported no cache figure for this turn. */
  cachedInputTokens?: number | null;
  cacheWriteInputTokens?: number | null;
};

/** True when the provider told us anything about this turn's cache usage. */
export function cacheReported(turn: TurnCacheUsage): boolean {
  return (
    (turn.cachedInputTokens !== undefined && turn.cachedInputTokens !== null) ||
    (turn.cacheWriteInputTokens !== undefined && turn.cacheWriteInputTokens !== null)
  );
}

/**
 * Input tokens that were NOT served from the cache, i.e. charged at the full
 * input rate. Unknown cache usage means we cannot split the input, so the whole
 * of it is reported as uncached — the conservative direction.
 */
export function uncachedInputTokens(turn: TurnCacheUsage): number {
  const cached = turn.cachedInputTokens ?? 0;
  return Math.max(0, turn.promptTokens - Math.max(0, cached));
}

/**
 * Share of input served from the prompt cache, in [0,1], or `null` when the
 * provider reported nothing. `null` must render as "—"/unknown, never as 0%.
 */
export function cacheHitRate(turn: TurnCacheUsage): number | null {
  if (turn.cachedInputTokens === undefined || turn.cachedInputTokens === null) return null;
  if (turn.promptTokens <= 0) return null;
  const cached = Math.min(Math.max(turn.cachedInputTokens, 0), turn.promptTokens);
  return cached / turn.promptTokens;
}

export type CacheSummary = {
  /** Totals over every turn, reported or not. */
  promptTokens: number;
  completionTokens: number;
  /** Totals over the turns that REPORTED cache usage only. */
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  /** Input neither read from the cache: fresh input PLUS cache writes. */
  uncachedInputTokens: number;
  /** Input neither read from nor written to the cache (uncached minus writes). */
  freshInputTokens: number;
  /** Input tokens belonging to the reporting turns: the hit-rate denominator. */
  reportedPromptTokens: number;
  reportedTurns: number;
  totalTurns: number;
  /** Fraction of turns that reported cache usage, in [0,1]. */
  coverage: number;
  /** Hit rate over the REPORTING turns, or null when none reported. */
  hitRate: number | null;
};

/**
 * Aggregates a session's turns. Cache totals deliberately sum only the turns
 * that reported, and `reportedPromptTokens` is carried so a hit rate is never
 * computed against input the cache figures do not cover.
 */
export function summarizeCache(turns: readonly TurnCacheUsage[]): CacheSummary {
  const out: CacheSummary = {
    promptTokens: 0,
    completionTokens: 0,
    cachedInputTokens: 0,
    cacheWriteInputTokens: 0,
    uncachedInputTokens: 0,
    freshInputTokens: 0,
    reportedPromptTokens: 0,
    reportedTurns: 0,
    totalTurns: turns.length,
    coverage: 0,
    hitRate: null,
  };
  for (const turn of turns) {
    out.promptTokens += Math.max(0, turn.promptTokens);
    out.completionTokens += Math.max(0, turn.completionTokens ?? 0);
    if (!cacheReported(turn)) continue;
    out.reportedTurns += 1;
    if (turn.cachedInputTokens == null) {
      out.cacheWriteInputTokens += Math.min(
        Math.max(0, turn.cacheWriteInputTokens ?? 0),
        Math.max(0, turn.promptTokens),
      );
      continue;
    }
    out.reportedPromptTokens += Math.max(0, turn.promptTokens);
    const cached = Math.min(
      Math.max(turn.cachedInputTokens ?? 0, 0),
      Math.max(turn.promptTokens, 0),
    );
    const uncached = Math.max(0, turn.promptTokens - cached);
    // Writes are a subset of the uncached input, so they cannot exceed it.
    const written = Math.min(Math.max(0, turn.cacheWriteInputTokens ?? 0), uncached);
    out.cachedInputTokens += cached;
    out.cacheWriteInputTokens += written;
    out.uncachedInputTokens += uncached;
    out.freshInputTokens += uncached - written;
  }
  if (out.totalTurns > 0) out.coverage = out.reportedTurns / out.totalTurns;
  if (out.reportedTurns > 0 && out.reportedPromptTokens > 0) {
    out.hitRate = out.cachedInputTokens / out.reportedPromptTokens;
  }
  return out;
}

/** How a cost figure came to be, for labelling it honestly. */
export type CostProvenance = {
  label: string;
  /** True when the figure is a computed estimate, not money that moved. */
  estimated: boolean;
  detail: string;
};

/**
 * Labels `costBasis`. The distinction that matters: a BYOK estimate is priced
 * at list and debited from nothing, so presenting it as spend is wrong; an
 * exact_cost figure is what a provider actually charged.
 */
export function costProvenance(basis: string | undefined | null): CostProvenance {
  switch (basis) {
    case "exact_cost":
      return {
        label: "provider cost",
        estimated: false,
        detail: "The provider reported this exact amount for the call.",
      };
    case "services_row":
    case "list_price":
      return {
        label: "billed",
        estimated: false,
        detail: "Debited from the Ditto balance at list price.",
      };
    case "byok_estimate":
      return {
        label: "estimated (BYOK)",
        estimated: true,
        detail:
          "List-price estimate. This endpoint uses your own provider key, so nothing was debited from a Ditto balance and the provider billed you directly.",
      };
    case "app_spend":
      return { label: "app credits", estimated: false, detail: "Charged to the app's allowance." };
    case "org_credits":
      return {
        label: "organization credits",
        estimated: false,
        detail: "Debited from the organization's balance.",
      };
    case "unpriced":
      return {
        label: "unpriced",
        estimated: true,
        detail: "Nothing could price this call, so no cost was recorded.",
      };
    default:
      return {
        label: "unlabelled",
        estimated: true,
        detail:
          "Recorded before cost provenance was tracked, so which ledger produced it is unknown.",
      };
  }
}

/** `99.8%`, or the fallback for an unknown rate. Never prints `0.0%` for null. */
export function formatCacheHitRate(rate: number | null, fallback = "—") {
  if (rate === null || Number.isNaN(rate)) return fallback;
  return `${(rate * 100).toFixed(1)}%`;
}

/**
 * The sentence behind a hit rate: `974,424 of 976,745 input tokens read from
 * the cache`. Kept out of the cell and in its tooltip.
 */
export function cacheHitTitle(
  cached: number,
  denominator: number,
  unknown = "No call reported cache usage, so the hit rate is unknown — not zero.",
) {
  if (denominator <= 0) return unknown;
  const n = new Intl.NumberFormat("en-US");
  return `${n.format(cached)} of ${n.format(denominator)} input tokens read from the cache.`;
}
