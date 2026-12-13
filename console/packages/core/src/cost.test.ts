import { describe, expect, it } from "vitest";

import {
  breakdownFromFigures,
  describeCostComponent,
  splitInputTokens,
  summarizeTurnCosts,
  turnCostBreakdown,
  turnHasRateCard,
  type TraceCostFigures,
} from "./cost";

// GM's published card for claude-opus-5 as recorded on production turns
// (2026-09-13): input 4.25, cache read 0.425, output 21.25 USD per million.
const gmOpus = { inputPerMillion: 4.25, cachedInputPerMillion: 0.425, outputPerMillion: 21.25 };

// Turn #618 of the production session: 976,745 input of which 974,424 were
// cache reads and 2,048 cache writes, 865 output, provider reported $0.45007.
const turn618 = {
  promptTokens: 976_745,
  completionTokens: 865,
  cachedInputTokens: 974_424,
  cacheWriteInputTokens: 2_048,
  providerCostUsd: 0.45007,
  ...gmOpus,
};

const byKey = (b: NonNullable<ReturnType<typeof turnCostBreakdown>>) =>
  Object.fromEntries(b.components.map((c) => [c.key, c]));

describe("splitInputTokens", () => {
  it("takes fresh input as what is left after cache reads AND writes", () => {
    expect(splitInputTokens(turn618)).toEqual({
      fresh: 273,
      cached: 974_424,
      written: 2_048,
      unsplit: 0,
    });
  });

  it("clamps reads to the prompt and writes to what the reads leave", () => {
    expect(
      splitInputTokens({ promptTokens: 1_000, cachedInputTokens: 5_000, cacheWriteInputTokens: 9 }),
    ).toEqual({ fresh: 0, cached: 1_000, written: 0, unsplit: 0 });
    expect(
      splitInputTokens({ promptTokens: 1_000, cachedInputTokens: 900, cacheWriteInputTokens: 500 }),
    ).toEqual({ fresh: 0, cached: 900, written: 100, unsplit: 0 });
  });

  it("keeps the input of a cache-silent turn whole and unsplit, never fresh", () => {
    expect(splitInputTokens({ promptTokens: 1_000 })).toEqual({
      fresh: 0,
      cached: 0,
      written: 0,
      unsplit: 1_000,
    });
  });

  it("treats a reported zero as a real split, not as silence", () => {
    expect(splitInputTokens({ promptTokens: 1_000, cachedInputTokens: 0 })).toEqual({
      fresh: 1_000,
      cached: 0,
      written: 0,
      unsplit: 0,
    });
  });
});

describe("turnHasRateCard", () => {
  it("needs both an input and an output rate", () => {
    expect(turnHasRateCard(gmOpus)).toBe(true);
    expect(turnHasRateCard({ inputPerMillion: 4.25 })).toBe(false);
    expect(turnHasRateCard({ inputPerMillion: null, outputPerMillion: 1 })).toBe(false);
    expect(turnHasRateCard({})).toBe(false);
  });
});

describe("turnCostBreakdown", () => {
  it("values every component at the turn's own card and sums them exactly", () => {
    const b = turnCostBreakdown(turn618);
    expect(b).not.toBeNull();
    const c = byKey(b!);
    expect(c.fresh.usd).toBeCloseTo((273 * 4.25) / 1e6, 12);
    expect(c.cached.usd).toBeCloseTo((974_424 * 0.425) / 1e6, 12);
    expect(c.written.usd).toBeCloseTo((2_048 * 4.25) / 1e6, 12);
    expect(c.output.usd).toBeCloseTo((865 * 21.25) / 1e6, 12);
    expect(c.unsplit.tokens).toBe(0);
    // The total IS the components: nothing else may feed it.
    const sum = b!.components.reduce((s, x) => s + x.usd, 0);
    expect(b!.totalUsd).toBe(sum);
    expect(b!.totalUsd).toBeCloseTo(0.4423757, 7);
  });

  it("shows the published rate as the effective rate when one card covered the turn", () => {
    const c = byKey(turnCostBreakdown(turn618)!);
    expect(c.fresh.ratePerMillion).toBeCloseTo(4.25, 9);
    expect(c.cached.ratePerMillion).toBeCloseTo(0.425, 9);
    expect(c.written.ratePerMillion).toBeCloseTo(4.25, 9);
    expect(c.output.ratePerMillion).toBeCloseTo(21.25, 9);
    expect(c.cached.atInputRate).toBe(false);
    expect(c.written.atInputRate).toBe(true);
  });

  it("reports the provider's figure beside the total and the gap as unattributed, not distributed", () => {
    const b = turnCostBreakdown(turn618)!;
    expect(b.providerCostUsd).toBe(0.45007);
    expect(b.providerCostTurns).toBe(1);
    // $0.45007 - $0.4423757: the write premium the card does not carry.
    expect(b.unattributedUsd).toBeCloseTo(0.0076943, 7);
    // And the components did not move to absorb it.
    expect(b.totalUsd).toBeCloseTo(0.4423757, 7);
  });

  it("values cache reads at the input rate when the model publishes no read rate, and says so", () => {
    const b = turnCostBreakdown({
      promptTokens: 1_000,
      completionTokens: 0,
      cachedInputTokens: 600,
      inputPerMillion: 2,
      outputPerMillion: 10,
    })!;
    const c = byKey(b);
    expect(c.cached.usd).toBeCloseTo((600 * 2) / 1e6, 12);
    expect(c.cached.atInputRate).toBe(true);
    expect(c.fresh.usd).toBeCloseTo((400 * 2) / 1e6, 12);
  });

  it("puts a cache-silent turn's input in the unsplit component at the input rate", () => {
    const c = byKey(
      turnCostBreakdown({
        promptTokens: 1_000,
        completionTokens: 10,
        inputPerMillion: 2,
        outputPerMillion: 10,
      })!,
    );
    expect(c.fresh.tokens).toBe(0);
    expect(c.unsplit.tokens).toBe(1_000);
    expect(c.unsplit.usd).toBeCloseTo((1_000 * 2) / 1e6, 12);
    expect(c.unsplit.atInputRate).toBe(true);
  });

  it("returns null for a turn with no rate card rather than a breakdown of zeros", () => {
    expect(
      turnCostBreakdown({ promptTokens: 1_000, completionTokens: 10, cachedInputTokens: 900 }),
    ).toBeNull();
  });
});

describe("summarizeTurnCosts", () => {
  const cheap = { inputPerMillion: 1, cachedInputPerMillion: 0.1, outputPerMillion: 5 };
  const dear = { inputPerMillion: 5, cachedInputPerMillion: 0.5, outputPerMillion: 25 };

  it("prices each turn at its own card, so the effective rate is the token-weighted blend", () => {
    const b = summarizeTurnCosts([
      { promptTokens: 1_000, completionTokens: 100, cachedInputTokens: 0, ...cheap },
      { promptTokens: 3_000, completionTokens: 100, cachedInputTokens: 0, ...dear },
    ])!;
    const c = byKey(b);
    // (1,000 × $1 + 3,000 × $5) / 4,000 tokens = $4 / 1M — not the mean of the two cards.
    expect(c.fresh.ratePerMillion).toBeCloseTo(4, 9);
    expect(c.fresh.usd).toBeCloseTo((1_000 * 1 + 3_000 * 5) / 1e6, 12);
    expect(c.output.ratePerMillion).toBeCloseTo(15, 9);
  });

  it("agrees with the platform's own valuation formula over a mixed set of turns", () => {
    // Independent restatement of billing.EstimateTokens: uncached input (fresh
    // AND written) at the input rate, reads at the read rate or the input rate,
    // output at the output rate — with no split into components at all.
    type Turn = {
      promptTokens: number;
      completionTokens: number;
      cachedInputTokens?: number;
      cacheWriteInputTokens?: number;
      inputPerMillion: number;
      cachedInputPerMillion?: number;
      outputPerMillion: number;
    };
    const turns: Turn[] = [
      {
        promptTokens: 976_745,
        completionTokens: 865,
        cachedInputTokens: 974_424,
        cacheWriteInputTokens: 2_048,
        ...gmOpus,
      },
      {
        promptTokens: 120_000,
        completionTokens: 4_000,
        cachedInputTokens: 90_000,
        cacheWriteInputTokens: 25_000,
        ...dear,
      },
      {
        promptTokens: 50_000,
        completionTokens: 900,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 49_000,
        ...cheap,
      },
      {
        promptTokens: 7_000,
        completionTokens: 300,
        cachedInputTokens: 6_000,
        inputPerMillion: 2,
        outputPerMillion: 8,
      },
      { promptTokens: 9_000, completionTokens: 100, inputPerMillion: 3, outputPerMillion: 9 },
    ];
    let expected = 0;
    for (const t of turns) {
      const cached = Math.min(t.cachedInputTokens ?? 0, t.promptTokens);
      const read = t.cachedInputPerMillion ?? t.inputPerMillion;
      expected +=
        ((t.promptTokens - cached) * t.inputPerMillion +
          cached * read +
          t.completionTokens * t.outputPerMillion) /
        1e6;
    }
    const b = summarizeTurnCosts(turns)!;
    expect(b.totalUsd).toBeCloseTo(expected, 12);
    expect(b.components.reduce((s, c) => s + c.usd, 0)).toBe(b.totalUsd);
    expect(b.pricedTurns).toBe(5);
    expect(b.turns).toBe(5);
    // Tokens reconcile too: every input token lands in exactly one bucket.
    const c = byKey(b);
    const prompt = turns.reduce((s, t) => s + t.promptTokens, 0);
    expect(c.fresh.tokens + c.cached.tokens + c.written.tokens + c.unsplit.tokens).toBe(prompt);
  });

  it("counts turns without a read rate individually, so one such turn among many is a note, not a label", () => {
    const b = summarizeTurnCosts([
      { promptTokens: 1_000, completionTokens: 0, cachedInputTokens: 1_000, ...cheap },
      {
        promptTokens: 1_000,
        completionTokens: 0,
        cachedInputTokens: 1_000,
        inputPerMillion: 1,
        outputPerMillion: 5,
      },
    ])!;
    expect(byKey(b).cached.atInputRate).toBe(false);
    expect(byKey(b).cached.atInputRateTurns).toBe(1);
  });

  it("counts a turn without a card but does not value it", () => {
    const b = summarizeTurnCosts([
      {
        promptTokens: 1_000,
        completionTokens: 10,
        cachedInputTokens: 900,
        ...cheap,
        providerCostUsd: 0.001,
      },
      { promptTokens: 5_000_000, completionTokens: 50_000, cachedInputTokens: 4_900_000 },
    ])!;
    expect(b.turns).toBe(2);
    expect(b.pricedTurns).toBe(1);
    expect(byKey(b).cached.tokens).toBe(900);
    // Every priced turn reported a provider figure, so the gap is meaningful.
    expect(b.providerCostTurns).toBe(1);
    expect(b.unattributedUsd).not.toBeNull();
  });

  it("withholds the unattributed gap when the provider figure covers only some priced turns", () => {
    const b = summarizeTurnCosts([
      {
        promptTokens: 1_000,
        completionTokens: 10,
        cachedInputTokens: 900,
        ...cheap,
        providerCostUsd: 0.001,
      },
      { promptTokens: 1_000, completionTokens: 10, cachedInputTokens: 900, ...cheap },
    ])!;
    expect(b.providerCostUsd).toBe(0.001);
    expect(b.providerCostTurns).toBe(1);
    expect(b.unattributedUsd).toBeNull();
  });

  it("has no provider figure at all when no turn reported one", () => {
    const b = summarizeTurnCosts([
      { promptTokens: 1_000, completionTokens: 10, cachedInputTokens: 900, ...cheap },
    ])!;
    expect(b.providerCostUsd).toBeNull();
    expect(b.unattributedUsd).toBeNull();
  });

  it("is null when nothing could be valued", () => {
    expect(summarizeTurnCosts([{ promptTokens: 1_000, completionTokens: 10 }])).toBeNull();
    expect(summarizeTurnCosts([])).toBeNull();
  });
});

describe("breakdownFromFigures", () => {
  // The 7-day aggregate read off production for gm × anthropic/claude-opus-5
  // on 2026-09-13, valued at GM's card.
  const figures: TraceCostFigures = {
    turns: 22_619,
    pricedTurns: 477,
    freshInputTokens: 16_908,
    cachedInputTokens: 251_681_636,
    cacheWriteInputTokens: 15_988_591,
    unsplitInputTokens: 0,
    outputTokens: 780_438,
    freshInputUsd: 0.071859,
    cachedInputUsd: 106.964695,
    cacheWriteUsd: 67.951512,
    unsplitInputUsd: 0,
    outputUsd: 16.584308,
    cachedAtInputRateTurns: 0,
    providerCostTurns: 477,
    providerCostUsd: 210.3223,
  };

  it("mirrors the server aggregate and totals its components", () => {
    const b = breakdownFromFigures(figures)!;
    const c = byKey(b);
    expect(c.cached.tokens).toBe(251_681_636);
    expect(c.cached.ratePerMillion).toBeCloseTo(0.425, 3);
    expect(c.written.ratePerMillion).toBeCloseTo(4.25, 3);
    expect(c.written.atInputRate).toBe(true);
    expect(b.totalUsd).toBeCloseTo(191.572374, 6);
    expect(b.turns).toBe(22_619);
    expect(b.pricedTurns).toBe(477);
    // GM reported $210.32 for the same turns; the ~$18.75 gap is the cache-write
    // premium the card does not carry. It is named, not spread over the lines.
    expect(b.unattributedUsd).toBeCloseTo(18.749926, 6);
  });

  it("flags cache reads as at the input rate only when EVERY turn lacked a read rate", () => {
    const all = byKey(breakdownFromFigures({ ...figures, cachedAtInputRateTurns: 477 })!).cached;
    expect(all.atInputRate).toBe(true);
    expect(all.atInputRateTurns).toBeUndefined();
    // A mixed set is a blend: say how many turns, do not call the line "at input rate".
    const some = byKey(breakdownFromFigures({ ...figures, cachedAtInputRateTurns: 3 })!).cached;
    expect(some.atInputRate).toBe(false);
    expect(some.atInputRateTurns).toBe(3);
    const none = byKey(breakdownFromFigures(figures)!).cached;
    expect(none.atInputRate).toBe(false);
    expect(none.atInputRateTurns).toBeUndefined();
  });

  it("is null when no turn was priced, and for an absent aggregate", () => {
    expect(breakdownFromFigures({ ...figures, pricedTurns: 0 })).toBeNull();
    expect(breakdownFromFigures(undefined)).toBeNull();
    expect(breakdownFromFigures(null)).toBeNull();
  });
});

describe("describeCostComponent", () => {
  it("labels every component", () => {
    for (const key of ["fresh", "cached", "written", "unsplit", "output"] as const) {
      expect(describeCostComponent(key).label.length).toBeGreaterThan(0);
      expect(describeCostComponent(key).hint.length).toBeGreaterThan(0);
    }
    expect(describeCostComponent("written").hint).toMatch(/input rate/);
  });
});
