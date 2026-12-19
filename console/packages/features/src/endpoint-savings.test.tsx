/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InferenceEndpoint, InferenceSavings } from "@heyditto/api-client";
import {
  EndpointSavings,
  formatSavingsUsd,
  formatSignedUsd,
  splitSavings,
} from "./endpoints/EndpointSavings";

const mocks = vi.hoisted(() => ({ savings: vi.fn() }));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return { ...actual, inferenceAPI: { ...actual.inferenceAPI, savings: mocks.savings } };
});

const endpoint = { id: "endpoint-1", slug: "klyro", name: "Klyro" } as InferenceEndpoint;

const longevity: InferenceSavings["sessionLongevity"] = {
  reclaimedContextTokens: 395_600_000,
  estimatedTurnsAdded: 1539.3,
  tokensPerTurn: 257_000,
  estTokensPerTurn: 20_000,
  observedTokensPerTurn: 257_000,
  usingObserved: true,
  observedTurns: 17_100,
  observedSessions: 412,
  tracedTurns: 16_300,
  percentLonger: 9.0,
};

/** The report behind the ditto-app screenshot the panel was ported from. */
const report: InferenceSavings = {
  windowDays: 30,
  trackedSince: new Date(Date.now() - 2 * 24 * 60 * 60 * 1_000).toISOString(),
  requests: 9_909,
  tokensSaved: 418_684_000,
  usdSaved: 2_223.31,
  usdBilled: 4_483.7,
  savedShare: 0.3315,
  byStrategy: [
    { strategy: "provider_discount", requests: 2_099, tokensSaved: 12_400_000, usdSaved: 1_889.75 },
    { strategy: "kind_route", requests: 178, tokensSaved: 9_800_000, usdSaved: 160.83 },
    { strategy: "context_compaction", requests: 5_139, tokensSaved: 262_000_000, usdSaved: 129.55 },
    { strategy: "tool_compression", requests: 7_472, tokensSaved: 41_200_000, usdSaved: 39.64 },
    { strategy: "result_compression", requests: 7_587, tokensSaved: 88_400_000, usdSaved: 2.6 },
    { strategy: "memory_ledger", requests: 2_189, tokensSaved: 4_884_000, usdSaved: 0.937 },
  ],
  sessionLongevity: longevity,
  cacheKeepalive: null,
};

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(() => (
    <QueryClientProvider client={client}>
      <EndpointSavings endpoint={endpoint} />
    </QueryClientProvider>
  ));
}

afterEach(() => {
  cleanup();
  mocks.savings.mockReset();
});

describe("splitSavings", () => {
  it("keeps the provider discount out of the headline share", () => {
    const split = splitSavings(report);
    expect(split.provider?.strategy).toBe("provider_discount");
    expect(split.saved).toBeCloseTo(333.56, 2);
    expect(split.wouldBe).toBeCloseTo(4_817.26, 2);
    expect(Math.round(split.share * 100)).toBe(7);
    expect(split.optimizations.map((l) => l.strategy)).toEqual([
      "kind_route",
      "context_compaction",
      "tool_compression",
      "result_compression",
      "memory_ledger",
    ]);
  });

  it("formats dollars with grouping and sub-dollar lines with three decimals", () => {
    expect(formatSavingsUsd(4_817.26)).toBe("$4,817.26");
    expect(formatSavingsUsd(0.937)).toBe("$0.937");
    expect(formatSavingsUsd(0)).toBe("$0.00");
  });
});

describe("EndpointSavings", () => {
  it("distinguishes actual charges from estimates and unknown costs", async () => {
    mocks.savings.mockResolvedValue({
      ...report,
      actualRequests: 8_000,
      estimatedRequests: 1_908,
      unpricedRequests: 1,
      actualUsd: 4_000,
      estimatedUsd: 483.7,
    });
    renderPanel();
    const coverage = await screen.findByTestId("router-cost-coverage");
    expect(coverage.textContent).toContain("8,000 requests with actual costs");
    expect(coverage.textContent).toContain("1,908 estimated ($483.70)");
    expect(coverage.textContent).toContain("1 without a known cost; total is incomplete");
    expect(screen.getAllByText("Spend (incomplete)").length).toBeGreaterThan(0);
    expect(coverage.textContent).toContain("Savings are estimates");
    expect(coverage.textContent).toContain("Keep-warm requests are shown separately");
  });

  it("labels fully settled spend as actual and keeps older data qualified", async () => {
    mocks.savings.mockResolvedValue({
      ...report,
      actualRequests: report.requests,
      estimatedRequests: 0,
      unpricedRequests: 0,
      actualUsd: report.usdBilled,
      estimatedUsd: 0,
    });
    renderPanel();
    await screen.findByTestId("router-cost-coverage");
    expect(screen.getAllByText("Actual cost (tracked)").length).toBeGreaterThan(0);
    expect(screen.getByTestId("router-cost-coverage").textContent).not.toContain("estimated (");
  });

  it("renders the hero, one bar per optimization, the discount apart and the longevity line", async () => {
    mocks.savings.mockResolvedValue(report);
    renderPanel();
    const saved = await screen.findByTestId("router-savings-saved");
    expect(screen.getByTestId("router-cost-coverage").textContent).toContain(
      "Older costs may be estimates",
    );
    expect(saved.textContent).toBe("$333.56");
    expect(screen.getByTestId("router-savings-summary").textContent).toContain("$4,817.26");
    expect(screen.getByTestId("router-savings-summary").textContent).toContain("7%");
    expect(screen.getByTestId("router-savings-summary").textContent).toContain("recorded since");

    const lines = screen.getByTestId("router-savings-lines");
    expect(lines.querySelectorAll("li")).toHaveLength(5);
    expect(lines.textContent).toContain("Rerouted to a cheaper model");
    expect(lines.textContent).toContain("$160.83");
    expect(lines.textContent).toContain("178×");
    expect(lines.textContent).toContain("$0.937");
    expect(lines.textContent).not.toContain("Provider discount");

    const discount = screen.getByTestId("router-provider-discount");
    expect(discount.textContent).toContain("Provider discount vs list price");
    expect(discount.textContent).toContain("$1,889.75");
    expect(discount.textContent).toContain("Wholesale pricing, shown separately");

    const longevityLine = screen.getByTestId("router-session-longevity");
    expect(longevityLine.textContent).toContain("Sessions run about 9% longer");
    expect(longevityLine.textContent).toContain("1,539 more turns of headroom");
    expect(longevityLine.textContent).toContain("~257k tokens each");
    expect(mocks.savings).toHaveBeenCalledWith("endpoint-1", 30);
  });

  it("refetches for the chosen window", async () => {
    mocks.savings.mockImplementation(async (_id: string, days: number) => ({
      ...report,
      windowDays: days,
      trackedSince: null,
    }));
    renderPanel();
    await screen.findByTestId("router-savings-saved");
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() => expect(mocks.savings).toHaveBeenCalledWith("endpoint-1", 7));
    await waitFor(() =>
      expect(screen.getByTestId("router-savings-summary").textContent).toContain("last 7 days"),
    );
  });

  it("explains an idle window instead of showing zeros", async () => {
    mocks.savings.mockResolvedValue({
      ...report,
      requests: 0,
      usdSaved: 0,
      usdBilled: 0,
      tokensSaved: 0,
      byStrategy: [],
      sessionLongevity: { ...longevity, estimatedTurnsAdded: 0, percentLonger: 0 },
    });
    renderPanel();
    await screen.findByText(/No traffic in the last 30 days/);
    expect(screen.queryByTestId("router-savings-saved")).toBeNull();
    expect(screen.queryByTestId("router-session-longevity")).toBeNull();
  });

  it("shows billed traffic with nothing removed as a plain sentence", async () => {
    mocks.savings.mockResolvedValue({
      ...report,
      requests: 61,
      usdSaved: 0,
      usdBilled: 2.9,
      tokensSaved: 0,
      byStrategy: [],
      sessionLongevity: { ...longevity, estimatedTurnsAdded: 0, percentLonger: 0 },
    });
    renderPanel();
    expect((await screen.findByTestId("router-savings-saved")).textContent).toBe("$0.00");
    expect(screen.getByText(/Nothing to remove yet/)).toBeTruthy();
    expect(screen.queryByTestId("router-savings-lines")).toBeNull();
    expect(screen.queryByTestId("router-provider-discount")).toBeNull();
  });

  it("shows the keepalive ledger with its gains, replay cost and net", async () => {
    mocks.savings.mockResolvedValue({
      ...report,
      byStrategy: [
        ...report.byStrategy,
        { strategy: "cache_keepalive", requests: 64, tokensSaved: 11_900_000, usdSaved: 41.2 },
      ],
      cacheKeepalive: {
        episodes: 64,
        resumed: 47,
        rescued: 39,
        replays: 151,
        gainUsd: 52.6,
        replayUsd: 11.4,
        netUsd: 41.2,
      },
    });
    renderPanel();
    const ledger = await screen.findByTestId("router-cache-keepalive");
    expect(ledger.textContent).toContain("Kept 64 idle sessions warm");
    expect(ledger.textContent).toContain("39 came back after their cache would have expired");
    expect(ledger.textContent).toContain("8 before");
    expect(ledger.textContent).toContain("17 never came back");
    expect(ledger.textContent).toContain("$52.60");
    expect(ledger.textContent).toContain("−$11.40");
    expect(screen.getByTestId("router-cache-keepalive-net").textContent).toBe("$41.20");
    expect(screen.getByTestId("router-savings-lines").textContent).toContain(
      "Idle sessions kept warm",
    );
  });

  it("shows a keepalive that lost money as a loss, netted out of the headline", async () => {
    mocks.savings.mockResolvedValue({
      ...report,
      usdSaved: report.usdSaved - 0.42,
      byStrategy: [
        ...report.byStrategy,
        { strategy: "cache_keepalive", requests: 3, tokensSaved: 0, usdSaved: -0.42 },
      ],
      cacheKeepalive: {
        episodes: 3,
        resumed: 0,
        rescued: 0,
        replays: 7,
        gainUsd: 0,
        replayUsd: 0.42,
        netUsd: -0.42,
      },
    });
    renderPanel();
    const net = await screen.findByTestId("router-cache-keepalive-net");
    expect(net.textContent).toBe("−$0.420");
    expect(net.parentElement?.classList.contains("loss")).toBe(true);
    expect(screen.getByTestId("router-savings-saved").textContent).toBe("$333.14");
    // A losing line has no bar of its own; the ledger carries it.
    expect(screen.getByTestId("router-savings-lines").textContent).not.toContain(
      "Idle sessions kept warm",
    );
  });

  it("formats a signed net", () => {
    expect(formatSignedUsd(-0.42)).toBe("−$0.420");
    expect(formatSignedUsd(41.2)).toBe("$41.20");
    expect(formatSignedUsd(0)).toBe("$0.00");
    expect(formatSignedUsd(-0.0004)).toBe("$0.00");
  });
});
