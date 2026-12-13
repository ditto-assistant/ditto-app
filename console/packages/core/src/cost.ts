/**
 * Upstream cost by component, from genuine evidence only.
 *
 * Every dollar here is a token count the provider reported multiplied by a
 * rate the provider published, recorded on the turn when it ran. Nothing is
 * derived from a provider's total: an opaque "$210.32" is shown next to the
 * components, not carved into them, and whatever the components do not
 * explain is reported as unattributed rather than spread across them.
 *
 * Components sum to `totalUsd` by construction. `providerCostUsd` is the
 * provider's own figure for the same turns and may legitimately differ — a
 * cache-write premium the card does not carry, rounding, a discount.
 */
import { type TurnCacheUsage, cacheReported } from "./cache";

export type CostComponentKey = "fresh" | "cached" | "written" | "unsplit" | "output";

export type CostComponent = {
  key: CostComponentKey;
  tokens: number;
  usd: number;
  /**
   * Effective USD per million tokens, `usd / tokens`. Equals the published
   * rate when one card covered every token and is the token-weighted blend
   * when the price moved between turns. `null` when there were no tokens.
   */
  ratePerMillion: number | null;
  /**
   * True when the WHOLE component was valued at the INPUT rate for want of
   * one of its own: cache writes always (the card carries no write rate),
   * cache reads when no turn published a read rate.
   */
  atInputRate: boolean;
  /**
   * For cache reads valued at the input rate on SOME turns only: how many of
   * the priced turns, so the line can say so without claiming the blended
   * effective rate is the input rate.
   */
  atInputRateTurns?: number;
};

export type CostBreakdown = {
  components: CostComponent[];
  /** Sum of the components: what the recorded rate cards say the turns cost. */
  totalUsd: number;
  /** Turns in scope, and how many of them carried a rate card (the population every figure covers). */
  turns: number;
  pricedTurns: number;
  /** What the provider reported charging for `providerCostTurns` of the priced turns; null when none did. */
  providerCostUsd: number | null;
  providerCostTurns: number;
  /**
   * `providerCostUsd - totalUsd`, only when EVERY priced turn reported a
   * provider figure so the two totals cover the same turns. Otherwise null:
   * a partial provider total against a full component total is not a gap.
   */
  unattributedUsd: number | null;
};

/** The rate card a recorded turn carries. Absent input or output rate = no card. */
export type TurnRateCard = {
  inputPerMillion?: number | null;
  cachedInputPerMillion?: number | null;
  outputPerMillion?: number | null;
};

export type InputSplit = {
  /** Read from neither the cache nor written to it. */
  fresh: number;
  cached: number;
  written: number;
  /** Input of a turn whose provider reported nothing about the cache: cannot be split, never called fresh. */
  unsplit: number;
};

/** Splits a turn's input, clamping reads and writes to what the prompt can hold. */
export function splitInputTokens(turn: TurnCacheUsage): InputSplit {
  const prompt = Math.max(0, turn.promptTokens);
  if (!cacheReported(turn)) return { fresh: 0, cached: 0, written: 0, unsplit: prompt };
  const cached = Math.min(Math.max(turn.cachedInputTokens ?? 0, 0), prompt);
  const written = Math.min(Math.max(turn.cacheWriteInputTokens ?? 0, 0), prompt - cached);
  return { fresh: prompt - cached - written, cached, written, unsplit: 0 };
}

function isRate(value: number | null | undefined): value is number {
  return value !== null && value !== undefined && Number.isFinite(value) && value >= 0;
}

/** True when the turn recorded both an input and an output rate. */
export function turnHasRateCard(turn: TurnRateCard): boolean {
  return isRate(turn.inputPerMillion) && isRate(turn.outputPerMillion);
}

const ORDER: readonly CostComponentKey[] = ["fresh", "cached", "written", "unsplit", "output"];

type Figures = Record<CostComponentKey, { tokens: number; usd: number }>;

function emptyFigures(): Figures {
  return {
    fresh: { tokens: 0, usd: 0 },
    cached: { tokens: 0, usd: 0 },
    written: { tokens: 0, usd: 0 },
    unsplit: { tokens: 0, usd: 0 },
    output: { tokens: 0, usd: 0 },
  };
}

function toComponents(
  f: Figures,
  cachedAtInputRateTurns: number,
  pricedTurns: number,
): CostComponent[] {
  return ORDER.map((key) => {
    const component: CostComponent = {
      key,
      tokens: f[key].tokens,
      usd: f[key].usd,
      ratePerMillion: f[key].tokens > 0 ? (f[key].usd / f[key].tokens) * 1_000_000 : null,
      atInputRate:
        key === "written" ||
        key === "unsplit" ||
        (key === "cached" && cachedAtInputRateTurns > 0 && cachedAtInputRateTurns === pricedTurns),
    };
    if (key === "cached" && cachedAtInputRateTurns > 0 && cachedAtInputRateTurns < pricedTurns) {
      component.atInputRateTurns = cachedAtInputRateTurns;
    }
    return component;
  });
}

function finish(
  f: Figures,
  scope: {
    turns: number;
    pricedTurns: number;
    cachedAtInputRateTurns: number;
    providerCostUsd: number;
    providerCostTurns: number;
  },
): CostBreakdown {
  const components = toComponents(f, scope.cachedAtInputRateTurns, scope.pricedTurns);
  const totalUsd = components.reduce((sum, c) => sum + c.usd, 0);
  const reported = scope.providerCostTurns > 0;
  return {
    components,
    totalUsd,
    turns: scope.turns,
    pricedTurns: scope.pricedTurns,
    providerCostUsd: reported ? scope.providerCostUsd : null,
    providerCostTurns: scope.providerCostTurns,
    unattributedUsd:
      reported && scope.pricedTurns > 0 && scope.providerCostTurns === scope.pricedTurns
        ? scope.providerCostUsd - totalUsd
        : null,
  };
}

/**
 * One turn's components at its own card, or null when it carries none. Cache
 * reads take the read rate when published and the input rate otherwise, which
 * is how the platform values them too; writes take the input rate.
 */
export function turnCostBreakdown(
  turn: TurnCacheUsage & TurnRateCard & { providerCostUsd?: number | null },
): CostBreakdown | null {
  return summarizeTurnCosts([turn], { total: 1 });
}

/**
 * Aggregates recorded turns component by component, each at its own rate
 * card. Turns without a card count towards `turns` and nothing else.
 * Returns null when no turn could be valued.
 */
export function summarizeTurnCosts(
  turns: readonly (TurnCacheUsage & TurnRateCard & { providerCostUsd?: number | null })[],
  options: { total?: number } = {},
): CostBreakdown | null {
  const f = emptyFigures();
  let pricedTurns = 0;
  let cachedAtInputRateTurns = 0;
  let providerCostUsd = 0;
  let providerCostTurns = 0;
  for (const turn of turns) {
    if (!turnHasRateCard(turn)) continue;
    pricedTurns += 1;
    const input = turn.inputPerMillion as number;
    const output = turn.outputPerMillion as number;
    const readRate = isRate(turn.cachedInputPerMillion) ? turn.cachedInputPerMillion : null;
    const split = splitInputTokens(turn);
    f.fresh.tokens += split.fresh;
    f.fresh.usd += (split.fresh * input) / 1_000_000;
    f.cached.tokens += split.cached;
    f.cached.usd += (split.cached * (readRate ?? input)) / 1_000_000;
    if (split.cached > 0 && readRate === null) cachedAtInputRateTurns += 1;
    f.written.tokens += split.written;
    f.written.usd += (split.written * input) / 1_000_000;
    f.unsplit.tokens += split.unsplit;
    f.unsplit.usd += (split.unsplit * input) / 1_000_000;
    const completion = Math.max(0, turn.completionTokens ?? 0);
    f.output.tokens += completion;
    f.output.usd += (completion * output) / 1_000_000;
    if (turn.providerCostUsd !== undefined && turn.providerCostUsd !== null) {
      providerCostTurns += 1;
      providerCostUsd += turn.providerCostUsd;
    }
  }
  if (pricedTurns === 0) return null;
  return finish(f, {
    turns: options.total ?? turns.length,
    pricedTurns,
    cachedAtInputRateTurns,
    providerCostUsd,
    providerCostTurns,
  });
}

/** The server-side aggregate over an endpoint's recorded turns, as the stats API returns it. */
export type TraceCostFigures = {
  turns: number;
  pricedTurns: number;
  freshInputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  unsplitInputTokens: number;
  outputTokens: number;
  freshInputUsd: number;
  cachedInputUsd: number;
  cacheWriteUsd: number;
  unsplitInputUsd: number;
  outputUsd: number;
  cachedAtInputRateTurns: number;
  providerCostTurns: number;
  providerCostUsd: number;
};

/** The same breakdown from the server's aggregate; null when no turn was priced. */
export function breakdownFromFigures(
  figures: TraceCostFigures | null | undefined,
): CostBreakdown | null {
  if (!figures || figures.pricedTurns <= 0) return null;
  const f = emptyFigures();
  f.fresh = { tokens: figures.freshInputTokens, usd: figures.freshInputUsd };
  f.cached = { tokens: figures.cachedInputTokens, usd: figures.cachedInputUsd };
  f.written = { tokens: figures.cacheWriteInputTokens, usd: figures.cacheWriteUsd };
  f.unsplit = { tokens: figures.unsplitInputTokens, usd: figures.unsplitInputUsd };
  f.output = { tokens: figures.outputTokens, usd: figures.outputUsd };
  return finish(f, {
    turns: figures.turns,
    pricedTurns: figures.pricedTurns,
    cachedAtInputRateTurns: figures.cachedAtInputRateTurns,
    providerCostUsd: figures.providerCostUsd,
    providerCostTurns: figures.providerCostTurns,
  });
}

/** Label and one-line explanation for each component, for the UI. */
export function describeCostComponent(key: CostComponentKey): { label: string; hint: string } {
  switch (key) {
    case "fresh":
      return {
        label: "Fresh input",
        hint: "Input the provider processed in full: neither read from the prompt cache nor written to it.",
      };
    case "cached":
      return {
        label: "Cache reads",
        hint: "Input served from the prompt cache at the published cache-read rate.",
      };
    case "written":
      return {
        label: "Cache writes",
        hint: "Input written into the prompt cache. Valued at the input rate — the recorded card carries no write rate — so the provider's write premium is in the unattributed remainder, not here.",
      };
    case "unsplit":
      return {
        label: "Input, cache not reported",
        hint: "Turns whose provider said nothing about the cache. Their input cannot be split into fresh and cached, so it is shown whole at the input rate rather than called fresh.",
      };
    case "output":
      return { label: "Output", hint: "Tokens the model generated, at the output rate." };
  }
}
