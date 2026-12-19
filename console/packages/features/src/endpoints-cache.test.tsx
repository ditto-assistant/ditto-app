/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EndpointProviderStat, InferenceEndpoint, InferenceTrace } from "@heyditto/api-client";
import { EndpointProviders, SessionTraces } from "./endpoints/EndpointsPanels";

const mocks = vi.hoisted(() => ({ stats: vi.fn(), traces: vi.fn() }));

// The budget panel scopes the viewer's own keys by account.
vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return { ...actual, useAuth: () => ({ user: () => ({ userID: "user-1" }) }) };
});

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    inferenceAPI: { ...actual.inferenceAPI, stats: mocks.stats, traces: mocks.traces },
  };
});

const endpoint: InferenceEndpoint = {
  id: "endpoint-1",
  codeMode: false,
  providerKeyIds: [],
  clientApprovals: false,
  companyId: "",
  slug: "coding",
  name: "Coding",
  model: "anthropic/claude-opus-5",
  kgId: "",
  systemPrompt: "",
  streamGranularity: "tool",
  failoverPolicy: {},
  failoverReturn: "session",
  spendPeriod: "never",
  spendLimitTokens: null,
  spentTokens: 0,
  tools: [],
  // Match normalizeInferenceEndpoint's defaults for an endpoint the gate is not
  // configured on, so this fixture keeps describing a plain endpoint rather
  // than quietly becoming a gated one.
  toolApprovalMode: "off",
  autoApproveTools: [],
  requiredConnections: [],
  aliases: {},
  modelRoutes: {},
  kindRoutes: {},
  subagentRoutes: {},
  modelMode: "passthrough",
  billingMode: "byok",
  routingMode: "balanced",
  createdByUid: "pat",
  serviceAccountId: "",
  serviceAccountName: "",
  status: "active",
  activation: null,
  accessPolicy: null,
  access: null,
  providerOptions: {},
  contextCompaction: "balanced",
  speculativeCompaction: "auto",
  memoryDepth: 5,
  maxToolRounds: 8,
  recallEnabled: true,
  recordEnabled: true,
  recordTrace: true,
  recordAttachments: true,
  createdAt: "",
  updatedAt: "",
};

function stat(over: Partial<EndpointProviderStat>): EndpointProviderStat {
  return {
    provider: "gm",
    providerModel: "claude-opus-5",
    calls: 0,
    errors: 0,
    p50TtftMs: 0,
    p95TtftMs: 0,
    p50TokensPerS: 0,
    avgCostMillicentsPer1k: 0,
    promptTokens: 0,
    completionTokens: 0,
    costMillicents: 0,
    cachedTokens: 0,
    cachedTokensCalls: 0,
    cachedTokensPromptTokens: 0,
    costCalls: 0,
    durationSamples: 0,
    p50DurationMs: 0,
    p95DurationMs: 0,
    ...over,
  };
}

function trace(over: Partial<InferenceTrace>): InferenceTrace {
  return {
    id: crypto.randomUUID(),
    sessionId: "session-1",
    model: "anthropic/claude-opus-5",
    requestedModel: "claude-opus-5",
    provider: "gm",
    finishReason: "stop",
    kind: "chat",
    api: "messages",
    bytes: 1_000,
    promptTokens: 0,
    completionTokens: 0,
    dittoTokenCost: 0,
    turnIndex: 1,
    toolCalls: 0,
    memoryInjected: 0,
    createdAt: new Date("2026-09-12T18:51:18Z").toISOString(),
    ...over,
  };
}

function renderProviders() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(() => (
    <QueryClientProvider client={client}>
      <EndpointProviders endpoint={endpoint} />
    </QueryClientProvider>
  ));
}

function renderTraces() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(() => (
    <QueryClientProvider client={client}>
      <SessionTraces sessionId="session-1" />
    </QueryClientProvider>
  ));
}

describe("EndpointProviders cache columns", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("splits input into uncached and cached and shows the hit rate alone, denominator in the tooltip", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "gm",
        calls: 412,
        promptTokens: 38_400_000,
        completionTokens: 820_000,
        cachedTokens: 37_900_000,
        cachedTokensCalls: 405,
        cachedTokensPromptTokens: 37_980_000,
        costMillicents: 41_300,
        costCalls: 412,
        avgCostMillicentsPer1k: 1_050,
      }),
    ]);
    renderProviders();
    await waitFor(() => expect(document.body.textContent ?? "").toContain("cached"));
    const text = document.body.textContent ?? "";
    // Only calls that report cache usage can be split into cached and uncached.
    expect(text).toContain("80,000 uncached");
    expect(text).toContain("420,000 input · cache unknown");
    expect(text).toContain("37,900,000 cached");
    // The hit rate is the number; what it is a share of is one hover away.
    expect(text).toContain("99.8%");
    expect(text).not.toContain("of 37,980,000");
    const hit = [...document.querySelectorAll("td")].find((td) =>
      td.textContent?.trim().startsWith("99.8%"),
    );
    expect(hit?.getAttribute("title")).toBe(
      "37,900,000 of 37,980,000 input tokens read from the cache.",
    );
    expect(text).toContain("405 of 412 calls reported");
    // Upstream cost, kept distinct from anything billed. 41,300 millicents.
    expect(text).toContain("$0.41");
    // No recorded turn for this pair: no breakdown card, and no card of zeros.
    expect(document.querySelector('[data-testid="cost-breakdown"]')).toBeNull();
  });

  it("breaks the upstream cost into components from recorded turns, reconciled against the provider's figure", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "gm",
        providerModel: "claude-opus-5",
        calls: 23_091,
        promptTokens: 8_332_692_821,
        completionTokens: 17_706_986,
        cachedTokens: 8_002_578_011,
        cachedTokensCalls: 22_900,
        cachedTokensPromptTokens: 8_336_000_000,
        costMillicents: 561_881_000,
        costCalls: 23_056,
        avgCostMillicentsPer1k: 74,
        // The 7-day aggregate read off production on 2026-09-13.
        costBreakdown: {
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
        },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="cost-breakdown"]')).not.toBeNull(),
    );
    const card = document.querySelector('[data-testid="cost-breakdown"]')!;
    const text = card.textContent ?? "";
    expect(text).toContain("gm · claude-opus-5");
    expect(text).toContain("477 valued turns");
    // Every component with tokens, each with its own effective rate.
    expect(text).toContain("Fresh input");
    expect(text).toContain("$4.25 / 1M");
    expect(text).toContain("Cache reads");
    expect(text).toContain("$0.425 / 1M");
    expect(text).toContain("Cache writes");
    expect(text).toContain("at input rate");
    expect(text).toContain("Output");
    expect(text).toContain("$21.25 / 1M");
    // Nothing was unsplit, so no line claims it.
    expect(card.querySelector('[data-component="unsplit"]')).toBeNull();
    // The total is the lines summed, and the provider's figure is beside it, not folded in.
    expect(text).toContain("$191.57");
    expect(text).toContain("Provider reported");
    expect(text).toContain("$210.32");
    const gap = card.querySelector('[data-testid="cost-unattributed"]');
    expect(gap?.textContent).toContain("+$18.75");
    expect(gap?.textContent).toContain("9.8%");
  });

  it("omits the provider comparison when no turn reported a provider cost, and flags reads valued at the input rate", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "openrouter",
        providerModel: "openai/gpt-5.6-sol",
        calls: 8,
        promptTokens: 479_456,
        cachedTokens: 413_138,
        cachedTokensCalls: 8,
        cachedTokensPromptTokens: 479_456,
        costBreakdown: {
          turns: 8,
          pricedTurns: 8,
          freshInputTokens: 66_318,
          cachedInputTokens: 413_138,
          cacheWriteInputTokens: 0,
          unsplitInputTokens: 20_000,
          outputTokens: 9_327,
          freshInputUsd: 0.066318,
          cachedInputUsd: 0.413138,
          cacheWriteUsd: 0,
          unsplitInputUsd: 0.02,
          outputUsd: 0.046635,
          cachedAtInputRateTurns: 8,
          providerCostTurns: 0,
          providerCostUsd: 0,
        },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="cost-breakdown"]')).not.toBeNull(),
    );
    const card = document.querySelector('[data-testid="cost-breakdown"]')!;
    const text = card.textContent ?? "";
    expect(text).not.toContain("Provider reported");
    expect(card.querySelector('[data-testid="cost-unattributed"]')).toBeNull();
    expect(card.querySelector('[data-component="cached"]')?.textContent).toContain("at input rate");
    expect(card.querySelector('[data-component="written"]')).toBeNull();
    // The table row exists (8 calls), so no unknown dashes in its token cells.
    expect(document.body.textContent).toContain("66,318 uncached");
    expect(card.querySelector('[data-component="unsplit"]')?.textContent).toContain(
      "Input, cache not reported",
    );
  });

  it("reports unknown rather than 0% when no call reported cache usage", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "vercel_ai_gateway",
        calls: 41,
        promptTokens: 1_240_000,
        completionTokens: 62_000,
        cachedTokens: 0,
        cachedTokensCalls: 0,
        cachedTokensPromptTokens: 0,
        costMillicents: 0,
        costCalls: 0,
      }),
    ]);
    renderProviders();
    await waitFor(() => expect(document.body.textContent ?? "").toContain("cached"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("cache not reported");
    // The whole of a window with no cache data is input we cannot split, and
    // the hit rate must not read as a real zero.
    expect(text).toContain("1,240,000 input · cache not reported");
    expect(text).not.toContain("1,240,000 uncached");
    expect(text).not.toContain("0.0% of");
  });
});

describe("EndpointProviders appended and mixed rows", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("renders a recorded pair telemetry never saw with unknown token cells, not zeros", async () => {
    mocks.stats.mockResolvedValue([
      // The backend appends a trace group no telemetry row claimed as a
      // zero-call row so the recorded cost stays visible.
      stat({
        provider: "vercel_ai_gateway",
        providerModel: "anthropic/claude-sonnet-4",
        calls: 0,
        costBreakdown: {
          turns: 4,
          pricedTurns: 4,
          freshInputTokens: 1_000,
          cachedInputTokens: 250_000_000,
          cacheWriteInputTokens: 0,
          unsplitInputTokens: 0,
          outputTokens: 5_000,
          freshInputUsd: 0.003,
          cachedInputUsd: 75,
          cacheWriteUsd: 0,
          unsplitInputUsd: 0,
          outputUsd: 0.075,
          cachedAtInputRateTurns: 0,
          providerCostTurns: 0,
          providerCostUsd: 0,
        },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="cost-breakdown"]')).not.toBeNull(),
    );
    const cells = [...document.querySelectorAll("table.table tbody td")].map((td) =>
      td.textContent?.trim(),
    );
    expect(cells).toContain("—");
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("0 uncached");
    expect(text).not.toContain("0 fresh");
    expect(document.querySelector('[data-testid="cost-breakdown"]')?.textContent).toContain(
      "250M tokens",
    );
  });

  it("does not call a blended cache-read rate 'at input rate' when only some turns lacked a read rate", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "gm",
        calls: 500,
        promptTokens: 1_000,
        cachedTokensCalls: 500,
        cachedTokensPromptTokens: 1_000,
        cachedTokens: 900,
        costBreakdown: {
          turns: 500,
          pricedTurns: 500,
          freshInputTokens: 0,
          cachedInputTokens: 500_000,
          cacheWriteInputTokens: 0,
          unsplitInputTokens: 0,
          outputTokens: 0,
          freshInputUsd: 0,
          // 499 turns at $0.425 and one at the $4.25 input rate: a blend.
          cachedInputUsd: (499_000 * 0.425 + 1_000 * 4.25) / 1e6,
          cacheWriteUsd: 0,
          unsplitInputUsd: 0,
          outputUsd: 0,
          cachedAtInputRateTurns: 1,
          providerCostTurns: 0,
          providerCostUsd: 0,
        },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="cost-breakdown"]')).not.toBeNull(),
    );
    const cached = document.querySelector('[data-component="cached"]')!;
    expect(cached.textContent).not.toContain("at input rate");
    expect(cached.querySelector(".label")?.getAttribute("title")).toContain(
      "1 of 500 turns published no cache-read rate",
    );
  });
});

describe("SessionTraces cache breakdown", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  const session = {
    id: "session-1",
    endpointId: "endpoint-1",
    sessionKey: "client:4c5a901b",
    systemPromptHash: "",
    model: "anthropic/claude-opus-5",
    traceBytes: 1_000,
    turnCount: 4,
    threadId: "",
    harness: "claude-code",
    grouping: "harness",
    firstSeenAt: "",
    lastSeenAt: "",
  };

  it("breaks a turn into fresh, cached and written input, with the components in the cost tooltip and a session card", async () => {
    mocks.traces.mockResolvedValue({
      session,
      traces: [
        // Production turn #618: 976,745 input of which 974,424 were cache reads
        // and 2,048 cache writes, valued at GM's card for claude-opus-5.
        trace({
          turnIndex: 618,
          promptTokens: 976_745,
          completionTokens: 865,
          cachedInputTokens: 974_424,
          cacheWriteInputTokens: 2_048,
          dittoTokenCost: 520_442_000,
          costBasis: "byok_estimate",
          inputPerMillion: 4.25,
          cachedInputPerMillion: 0.425,
          outputPerMillion: 21.25,
          providerCostUsd: 0.45007,
        }),
      ],
    });
    renderTraces();
    await waitFor(() => expect(document.body.textContent ?? "").toContain("fresh"));
    const text = document.body.textContent ?? "";
    // Fresh is what neither the reads nor the writes account for.
    expect(text).toContain("273 fresh"); // 976,745 - 974,424 - 2,048
    expect(text).toContain("974,424 cached");
    expect(text).toContain("2,048 written");
    // A BYOK figure is an estimate and must say so rather than imply spend.
    expect(text).toContain("estimated (BYOK)");
    // The per-turn cost cell explains itself component by component.
    const cell = [...document.querySelectorAll("td span[title]")].find((el) =>
      el.getAttribute("title")?.includes("Cache reads"),
    );
    const title = cell?.getAttribute("title") ?? "";
    expect(title).toContain("Fresh input: 273 × $4.25 / 1M = $0.00116");
    expect(title).toContain("Cache reads: 974,424 × $0.425 / 1M = $0.41");
    expect(title).toContain("Cache writes (at input rate): 2,048 × $4.25 / 1M = $0.0087");
    expect(title).toContain("Output: 865 × $21.25 / 1M = $0.0184");
    expect(title).toContain("At the recorded rate card: $0.44");
    expect(title).toContain("Provider reported $0.45 (+$0.00769 not attributed to a line)");
    // And the session card carries the same figures.
    const card = document.querySelector('[data-testid="cost-breakdown"]');
    expect(card?.textContent).toContain("Upstream cost by component");
    expect(card?.textContent).toContain("$0.44");
    expect(card?.textContent).toContain("$0.45");
    // The old coverage sentence is gone.
    expect(text).not.toMatch(/turns reported/);
  });

  it("marks a turn with no reported cache usage as unknown, and excludes it from the session hit rate", async () => {
    mocks.traces.mockResolvedValue({
      session,
      traces: [
        trace({
          turnIndex: 3,
          promptTokens: 1_000,
          completionTokens: 10,
          cachedInputTokens: 900,
          dittoTokenCost: 1_000,
          costBasis: "byok_estimate",
        }),
        // Reported nothing about the cache. Counting it as uncached would drag
        // a genuine 90% hit rate down to ~0.09%.
        trace({
          turnIndex: 4,
          promptTokens: 1_000_000,
          completionTokens: 10,
          dittoTokenCost: 5_000_000,
          costBasis: "byok_estimate",
        }),
      ],
    });
    renderTraces();
    await waitFor(() => expect(document.body.textContent ?? "").toContain("fresh"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("cache not reported");
    // The silent turn's input is shown whole, never as "fresh".
    expect(text).toContain("1,000,000 input");
    // Session aggregate: hit rate over the reporting turn only, as a number;
    // the coverage sentence is gone and the denominator is in the tooltip.
    expect(text).toContain("90.0%");
    expect(text).not.toContain("of 1,000");
    expect(text).not.toMatch(/turns reported/);
    // No turn carried a rate card, so there is no breakdown — not a card of zeros.
    expect(document.querySelector('[data-testid="cost-breakdown"]')).toBeNull();
  });

  it("reports an unknown session hit rate when nothing reported, never 0%", async () => {
    mocks.traces.mockResolvedValue({
      session,
      traces: [
        trace({ turnIndex: 1, promptTokens: 5_000, completionTokens: 10, dittoTokenCost: 25_000 }),
      ],
    });
    renderTraces();
    await waitFor(() => expect(document.body.textContent ?? "").toContain("fresh"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("cache not reported");
    expect(text).not.toContain("0.0%");
    // Provenance was never recorded for this turn; do not claim one.
    expect(text).toContain("unlabelled");
  });

  it("values a session's turns at each turn's own card and withholds the provider comparison when it covers only some", async () => {
    mocks.traces.mockResolvedValue({
      session,
      traces: [
        trace({
          turnIndex: 1,
          promptTokens: 1_000,
          completionTokens: 100,
          cachedInputTokens: 0,
          dittoTokenCost: 1,
          costBasis: "list_price",
          inputPerMillion: 1,
          cachedInputPerMillion: 0.1,
          outputPerMillion: 5,
          providerCostUsd: 0.002,
        }),
        // The catalog moved: same shape, five times the card, and no provider figure.
        trace({
          turnIndex: 2,
          promptTokens: 3_000,
          completionTokens: 100,
          cachedInputTokens: 0,
          dittoTokenCost: 1,
          costBasis: "list_price",
          inputPerMillion: 5,
          cachedInputPerMillion: 0.5,
          outputPerMillion: 25,
        }),
      ],
    });
    renderTraces();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="cost-breakdown"]')).not.toBeNull(),
    );
    const card = document.querySelector('[data-testid="cost-breakdown"]')!;
    // (1,000 × $1 + 3,000 × $5) / 4,000 = $4 / 1M: the token-weighted blend, not the mean card.
    expect(card.querySelector('[data-component="fresh"]')?.textContent).toContain("$4 / 1M");
    expect(card.querySelector('[data-component="output"]')?.textContent).toContain("$15 / 1M");
    expect(card.textContent).toContain("Provider reported");
    expect(card.querySelector('[data-testid="cost-unattributed"]')).toBeNull();
  });
});

describe("private Impala cost reporting", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  const report = {
    reportedCostUsd: null,
    reportedSavingsUsd: null,
    openRouterUsd: 0.088,
    calls: 2,
    usageCalls: 2,
    reportedCostCalls: 0,
    tierSelectionAvailable: false,
    quoteSource: "Example quote.pdf",
    quoteDate: "2025-06-12",
    scenarios: [
      {
        tier: "standard",
        inputPerMillion: 0.5,
        cachedInputPerMillion: 0.1,
        outputPerMillion: 1.5,
        estimatedCostUsd: 0.043625,
        estimatedSavingsUsd: 0.044375,
      },
    ],
  };

  it("shows historical quote scenarios without calling missing receipts actual savings", async () => {
    mocks.stats.mockResolvedValue([
      stat({ provider: "impala", providerModel: "glm-5.3-flash", calls: 2, impalaCosts: report }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="impala-costs"]')).not.toBeNull(),
    );
    const text = document.querySelector('[data-testid="impala-costs"]')!.textContent;
    expect(text).toContain("Not reported");
    expect(text).toContain("impala · glm-5.3-flash");
    expect(text).toContain("Actual savings are unknown");
    expect(text).toContain("Estimated saving vs OpenRouter");
    expect(text).toContain("standard");
    expect(text).toContain("2025-06-12");
  });

  it("keeps a reported zero distinct from missing receipts", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "impala",
        calls: 2,
        impalaCosts: { ...report, reportedCostUsd: 0, reportedCostCalls: 2, openRouterUsd: null },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="impala-costs"]')).not.toBeNull(),
    );
    const text = document.querySelector('[data-testid="impala-costs"]')!.textContent;
    expect(text).not.toContain("Not reported");
    expect(text).toContain("2 of 2");
    expect(text).toContain("unavailable");
  });

  it("shows a complete receipt comparison without a tier selector, including a genuine zero expense", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "impala",
        providerModel: "glm-5.3-flash",
        calls: 2,
        impalaCosts: {
          ...report,
          reportedCostUsd: 0,
          reportedCostCalls: 2,
          reportedSavingsUsd: 0.088,
        },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="impala-reported-saving"]')).not.toBeNull(),
    );
    const text = document.querySelector('[data-testid="impala-costs"]')!.textContent;
    expect(text).not.toContain("Actual savings are unknown");
    expect(text).toContain("Saving based on reported expense vs OpenRouter");
    expect(text).toContain("Tier selection is not available");
    expect(document.querySelector('table[aria-label="Impala quoted cost scenarios"]')).toBeNull();
  });

  const standard = {
    estimatedCostUsd: 0.043625,
    estimatedSavingsUsd: 0.044375,
    billingStartsAt: "2025-06-26T04:00:00Z",
    billingTimezone: "America/New_York",
    sourceUrl: "https://pricing.example.test/standard",
    waivedCalls: 1,
    billableCalls: 1,
    billableUsageCalls: 1,
    inputPerMillion: 0.5,
    cachedInputPerMillion: 0.1,
    outputPerMillion: 1.5,
  };
  it("uses confirmed Standard estimates and separates free usage from missing receipts", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "impala",
        providerModel: "glm-5.3-flash",
        impalaCosts: { ...report, quoteDate: "2025-06-26", standardEstimate: standard },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="impala-estimated-cost"]')).not.toBeNull(),
    );
    const text = document.querySelector('[data-testid="impala-costs"]')!.textContent;
    expect(text).toContain("Estimated supplier expense");
    expect(text).toContain("Pat's confirmed Standard rates");
    expect(text).toContain("Tier selection is not available");
    expect(text).toContain("Not reported");
    expect(text).toContain("Free usage: 1 calls before 2025-06-26");
    expect(text).toContain("exact provider cutoff remains unconfirmed");
    expect(text).toContain("including reasoning");
    expect(document.querySelector('table[aria-label="Impala quoted cost scenarios"]')).toBeNull();
  });
  it("uses the supplied timezone and tier availability", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "impala",
        impalaCosts: {
          ...report,
          tierSelectionAvailable: true,
          standardEstimate: { ...standard, billingTimezone: "Pacific/Honolulu" },
        },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(document.querySelector('[data-testid="impala-free-usage"]')?.textContent).toContain(
        "2025-06-25 at 18:00 Pacific/Honolulu",
      ),
    );
    expect(document.querySelector('[data-testid="impala-costs"]')?.textContent).not.toContain(
      "Tier selection is not available",
    );
  });
  it("keeps incomplete billable estimates unknown and free-only estimates at zero", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "impala",
        impalaCosts: {
          ...report,
          standardEstimate: {
            ...standard,
            estimatedCostUsd: null,
            estimatedSavingsUsd: null,
            billableUsageCalls: 0,
          },
        },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="impala-estimated-cost"]')?.textContent,
      ).toContain("Unavailable"),
    );
    cleanup();
    mocks.stats.mockResolvedValue([
      stat({
        provider: "impala",
        impalaCosts: {
          ...report,
          standardEstimate: {
            ...standard,
            estimatedCostUsd: 0,
            waivedCalls: 2,
            billableCalls: 0,
            billableUsageCalls: 0,
          },
        },
      }),
    ]);
    renderProviders();
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="impala-estimated-cost"]')?.textContent,
      ).toContain("$0"),
    );
    expect(
      document.querySelector('[data-testid="impala-estimated-cost"]')?.textContent,
    ).not.toContain("Unavailable");
    expect(document.querySelector('[data-testid="impala-costs"]')?.textContent).toContain(
      "Not reported",
    );
  });

  it("does not add a private cost panel when the API omits it", async () => {
    mocks.stats.mockResolvedValue([stat({ provider: "impala", calls: 2 })]);
    renderProviders();
    await waitFor(() => expect(document.querySelector("table")).not.toBeNull());
    expect(document.querySelector('[data-testid="impala-costs"]')).toBeNull();
  });
});

describe("Endpoint provider attempt coverage", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("shows upstream attempts separately from local deferrals and sample coverage", async () => {
    mocks.stats.mockResolvedValue([
      stat({
        provider: "impala",
        providerModel: "glm-5.3-flash",
        calls: 8,
        durationSamples: 8,
        p50DurationMs: 3400,
        p95DurationMs: 12000,
        attempts: {
          attempts: 11,
          failures: 2,
          rateLimited: 1,
          timeouts: 1,
          localAdmissionsDenied: 3,
          ttftSamples: 7,
          p50TtftMs: 240,
          p95TtftMs: 950,
          bufferedSamples: 5,
          p50BufferedMs: 2500,
          p95BufferedMs: 9000,
        },
      }),
    ]);
    renderProviders();
    await waitFor(() => expect(document.body.textContent ?? "").toContain("7 samples"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("11 / 2");
    expect(text).toContain("3,400 / 12,000 ms");
    expect(text).toContain("1 rate limited");
    expect(text).toContain("1 timed out");
    expect(text).toContain("240 ms");
    expect(text).toContain("950 ms");
    expect(text).toContain("2,500 / 9,000 ms");
    expect(text).toContain("5 samples");
    expect(text).toContain("local deferrals did not reach the provider");
  });
});
