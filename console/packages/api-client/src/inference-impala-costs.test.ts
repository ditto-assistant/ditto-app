import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchDitto } from "@heyditto/console-core";
import { inferenceAPI } from "./inference";
vi.mock("@heyditto/console-core", () => ({ fetchDitto: vi.fn() }));
describe("private provider costs", () => {
  beforeEach(() => vi.mocked(fetchDitto).mockReset());
  it("preserves explicit unknown/zero costs and omits reports absent from the API", async () => {
    const report = {
      reportedCostUsd: null,
      reportedSavingsUsd: null,
      openRouterUsd: 0,
      scenarios: [],
      calls: 1,
      usageCalls: 1,
      reportedCostCalls: 0,
      quoteSource: "quote",
      quoteDate: "2025-06-12",
      tierSelectionAvailable: false,
    };
    vi.mocked(fetchDitto).mockResolvedValue({
      rows: [{ provider: "impala", impalaCosts: report }, { provider: "openrouter" }],
    });
    const rows = await inferenceAPI.stats("ep");
    expect(rows[0].impalaCosts).toEqual(report);
    expect(rows[1].impalaCosts).toBeUndefined();
    vi.mocked(fetchDitto).mockResolvedValue({
      rows: [
        {
          provider: "impala",
          impalaCosts: {
            ...report,
            standardEstimate: {
              estimatedCostUsd: 0,
              billingStartsAt: "2025-06-26T04:00:00Z",
              billingTimezone: "America/New_York",
              sourceUrl: "https://pricing.example.test/standard",
              waivedCalls: 0,
              billableCalls: 1,
              billableUsageCalls: 1,
              inputPerMillion: 0.5,
              cachedInputPerMillion: 0.1,
              outputPerMillion: 1.5,
            },
          },
        },
      ],
    });
    const estimate = (await inferenceAPI.stats("ep"))[0].impalaCosts?.standardEstimate;
    expect(estimate?.estimatedCostUsd).toBe(0);
    expect(estimate?.estimatedSavingsUsd).toBeNull();
    for (const malformed of [
      { estimatedCostUsd: 0 },
      { ...estimate, billingStartsAt: "invalid" },
      { ...estimate, billingTimezone: "invalid/timezone" },
      { ...estimate, billableCalls: undefined },
      { ...estimate, inputPerMillion: NaN },
      { ...estimate, estimatedCostUsd: -1 },
    ]) {
      vi.mocked(fetchDitto).mockResolvedValue({
        rows: [{ provider: "impala", impalaCosts: { ...report, standardEstimate: malformed } }],
      });
      expect((await inferenceAPI.stats("ep"))[0].impalaCosts?.standardEstimate).toBeUndefined();
    }
    vi.mocked(fetchDitto).mockResolvedValue({
      rows: [
        {
          provider: "impala",
          impalaCosts: { ...report, standardEstimate: { ...estimate, estimatedSavingsUsd: -1 } },
        },
      ],
    });
    expect(
      (await inferenceAPI.stats("ep"))[0].impalaCosts?.standardEstimate?.estimatedSavingsUsd,
    ).toBe(-1);
    const { reportedSavingsUsd: _old, ...legacy } = report;
    vi.mocked(fetchDitto).mockResolvedValue({
      rows: [{ provider: "impala", impalaCosts: legacy }],
    });
    expect((await inferenceAPI.stats("ep"))[0].impalaCosts?.reportedSavingsUsd).toBeNull();
  });
});
