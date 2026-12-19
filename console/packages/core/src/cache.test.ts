import { describe, expect, it } from "vitest";

import {
  cacheHitRate,
  cacheHitTitle,
  cacheReported,
  costProvenance,
  formatCacheHitRate,
  summarizeCache,
  uncachedInputTokens,
} from "./cache";

// Turn #618 of the production session that prompted this work: 976,745 total
// input of which 974,424 were prompt-cache reads.
const warmTurn = { promptTokens: 976_745, completionTokens: 865, cachedInputTokens: 974_424 };

describe("cacheReported", () => {
  it("is false when the provider reported no cache figure", () => {
    expect(cacheReported({ promptTokens: 1000 })).toBe(false);
    expect(cacheReported({ promptTokens: 1000, cachedInputTokens: null })).toBe(false);
  });

  it("is true for a reported zero, which is data rather than absence", () => {
    expect(cacheReported({ promptTokens: 1000, cachedInputTokens: 0 })).toBe(true);
  });

  it("is true when only a cache write was reported", () => {
    expect(cacheReported({ promptTokens: 1000, cacheWriteInputTokens: 500 })).toBe(true);
  });
});

describe("cacheHitRate", () => {
  it("reports the share of input served from the cache", () => {
    expect(cacheHitRate(warmTurn)).toBeCloseTo(0.99762, 5);
  });

  it("returns null — not zero — when the provider reported nothing", () => {
    expect(cacheHitRate({ promptTokens: 976_745 })).toBeNull();
  });

  it("returns a real zero for a reported cache miss", () => {
    expect(cacheHitRate({ promptTokens: 1000, cachedInputTokens: 0 })).toBe(0);
  });

  it("clamps a cached count that exceeds total input", () => {
    expect(cacheHitRate({ promptTokens: 1000, cachedInputTokens: 5000 })).toBe(1);
  });

  it("has no rate to report without input", () => {
    expect(cacheHitRate({ promptTokens: 0, cachedInputTokens: 0 })).toBeNull();
  });
});

describe("uncachedInputTokens", () => {
  it("is total input minus the cached subset", () => {
    expect(uncachedInputTokens(warmTurn)).toBe(2_321);
  });

  it("treats unknown cache usage as entirely uncached, the conservative way", () => {
    expect(uncachedInputTokens({ promptTokens: 976_745 })).toBe(976_745);
  });

  it("never goes negative on an over-reported cached count", () => {
    expect(uncachedInputTokens({ promptTokens: 100, cachedInputTokens: 900 })).toBe(0);
  });
});

describe("summarizeCache", () => {
  it("aggregates a session and keeps the reporting subset as the denominator", () => {
    const summary = summarizeCache([
      warmTurn,
      { promptTokens: 977_721, completionTokens: 1_029, cachedInputTokens: 976_743 },
      { promptTokens: 979_851, completionTokens: 256, cachedInputTokens: 978_843 },
    ]);
    expect(summary.totalTurns).toBe(3);
    expect(summary.reportedTurns).toBe(3);
    expect(summary.coverage).toBe(1);
    expect(summary.promptTokens).toBe(2_934_317);
    expect(summary.cachedInputTokens).toBe(2_930_010);
    expect(summary.uncachedInputTokens).toBe(4_307);
    expect(summary.completionTokens).toBe(2_150);
    // 2,930,010 / 2,934,317
    expect(summary.hitRate).toBeCloseTo(0.99853, 5);
  });

  it("excludes unreported turns from the cache totals AND the denominator", () => {
    const summary = summarizeCache([
      { promptTokens: 1000, cachedInputTokens: 900 },
      { promptTokens: 1_000_000 }, // reported nothing
    ]);
    expect(summary.reportedTurns).toBe(1);
    expect(summary.coverage).toBe(0.5);
    expect(summary.promptTokens).toBe(1_001_000);
    // The denominator is the reporting turn's input only, so one unreported
    // million-token turn cannot dilute a genuine 90% down to ~0.09%.
    expect(summary.reportedPromptTokens).toBe(1000);
    expect(summary.hitRate).toBeCloseTo(0.9, 10);
  });

  it("reports an unknown hit rate when nothing reported", () => {
    const summary = summarizeCache([{ promptTokens: 1000 }, { promptTokens: 2000 }]);
    expect(summary.hitRate).toBeNull();
    expect(summary.coverage).toBe(0);
    expect(summary.reportedTurns).toBe(0);
  });

  it("excludes write-only turns from the hit rate", () => {
    const write = { promptTokens: 100, cacheWriteInputTokens: 20 };
    expect(summarizeCache([write])).toMatchObject({
      hitRate: null,
      cacheWriteInputTokens: 20,
      uncachedInputTokens: 100,
      freshInputTokens: 80,
    });
    expect(summarizeCache([write, { promptTokens: 100, cachedInputTokens: 50 }]).hitRate).toBe(0.5);
  });
  it("keeps cache writes separate from cache reads", () => {
    const summary = summarizeCache([
      { promptTokens: 1000, cachedInputTokens: 200, cacheWriteInputTokens: 700 },
    ]);
    expect(summary.cachedInputTokens).toBe(200);
    expect(summary.cacheWriteInputTokens).toBe(700);
    // A write is dearer than fresh input, so it must never be folded into the
    // read total and shown as a saving.
    expect(summary.cachedInputTokens).not.toBe(
      summary.cachedInputTokens + summary.cacheWriteInputTokens,
    );
  });

  it("summarizes an empty session without dividing by zero", () => {
    const summary = summarizeCache([]);
    expect(summary.totalTurns).toBe(0);
    expect(summary.coverage).toBe(0);
    expect(summary.hitRate).toBeNull();
  });
});

describe("costProvenance", () => {
  it("marks a BYOK figure as an estimate that was never debited", () => {
    const p = costProvenance("byok_estimate");
    expect(p.estimated).toBe(true);
    expect(p.label).toContain("estimated");
    expect(p.detail).toContain("nothing was debited");
  });

  it("marks a provider-reported cost as actual", () => {
    expect(costProvenance("exact_cost").estimated).toBe(false);
  });

  it("marks list-price billing as actual spend", () => {
    expect(costProvenance("list_price").estimated).toBe(false);
    expect(costProvenance("services_row").estimated).toBe(false);
  });

  it("does not claim a basis it was never told", () => {
    for (const basis of [undefined, null, "", "something_new"]) {
      const p = costProvenance(basis);
      expect(p.estimated).toBe(true);
      expect(p.label).not.toContain("billed");
    }
  });
});

describe("formatCacheHitRate", () => {
  it("prints the rate alone; the denominator belongs in the tooltip", () => {
    expect(formatCacheHitRate(0.99762)).toBe("99.8%");
    expect(cacheHitTitle(974_424, 976_745)).toBe(
      "974,424 of 976,745 input tokens read from the cache.",
    );
  });

  it("renders unknown as the fallback rather than 0%", () => {
    expect(formatCacheHitRate(null)).toBe("—");
    expect(formatCacheHitRate(null, "unknown")).toBe("unknown");
    expect(cacheHitTitle(0, 0)).toMatch(/unknown — not zero/);
  });

  it("renders a genuine miss as 0%", () => {
    expect(formatCacheHitRate(0)).toBe("0.0%");
  });
});
