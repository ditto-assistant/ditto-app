import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchDitto } from "@heyditto/console-core";
import { inferenceAPI } from "./inference";

vi.mock("@heyditto/console-core", () => ({ fetchDitto: vi.fn() }));

describe("inferenceAPI.savings settlement coverage", () => {
  beforeEach(() => vi.mocked(fetchDitto).mockReset());

  it("preserves the actual, estimated and unpriced breakdown from the API", async () => {
    const coverage = {
      actualRequests: 3,
      estimatedRequests: 2,
      unpricedRequests: 1,
      actualUsd: 0.012345678,
      estimatedUsd: 0.01,
    };
    vi.mocked(fetchDitto).mockResolvedValue({ requests: 6, ...coverage });
    expect(await inferenceAPI.savings("endpoint", 7)).toMatchObject(coverage);
    expect(fetchDitto).toHaveBeenCalledWith("/api/v5/inference/endpoints/endpoint/savings?days=7");
  });

  it("keeps reported zero distinct from absent legacy coverage", async () => {
    const coverage = {
      actualRequests: 1,
      estimatedRequests: 0,
      unpricedRequests: 0,
      actualUsd: 0,
      estimatedUsd: 0,
    };
    vi.mocked(fetchDitto).mockResolvedValue(coverage);
    expect(await inferenceAPI.savings("endpoint")).toMatchObject(coverage);
    vi.mocked(fetchDitto).mockResolvedValue({ requests: 1, usdBilled: 0.02 });
    const legacy = await inferenceAPI.savings("endpoint");
    for (const field of Object.keys(coverage) as (keyof typeof coverage)[]) {
      expect(legacy[field]).toBeUndefined();
    }
  });
});
