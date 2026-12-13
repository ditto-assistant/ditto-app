import { describe, expect, it } from "vitest";
import type { ReviewRun } from "@heyditto/api-client";
import { limitState } from "./limits";
import {
  budgetEstimate,
  draftFromRepository,
  draftWarnings,
  findingsView,
  formatSpendUsd,
  globProblem,
  pushCapText,
  reviewSaveProblem,
  DUPLICATE_REPOSITORY_TEXT,
  validateDraft,
  REVIEW_LIST_LIMIT,
  reviewBound,
  spendCsv,
  type SpendLine,
  spendRangeFromSearch,
  spendRangeToSearch,
  spendTruncation,
  spendWindow,
  startedByLabel,
} from "./model";

const line = (overrides: Partial<SpendLine> = {}): SpendLine => ({
  runId: "r1",
  repositoryId: "repo",
  date: "2026-09-20T10:00:00Z",
  approximate: false,
  repository: "acme/api",
  prNumber: 7,
  attempt: 1,
  trigger: "Push",
  status: "completed",
  model: "m",
  inputTokens: 100,
  outputTokens: 10,
  reviewInputTokens: null,
  reviewOutputTokens: null,
  verifyModel: "",
  reviewCostUsd: null,
  verifyCostUsd: null,
  verifyInputTokens: null,
  verifyOutputTokens: null,
  costUsd: 0.25,
  costKnown: true,
  wasted: false,
  current: true,
  startedBy: "automatic (new push)",
  ...overrides,
});

const parse = (csv: string) => csv.trim().split("\n");

describe("round 8: one money formatter", () => {
  it("rounds half up at the shown precision, the same way everywhere", () => {
    // Round 11: one format everywhere, cents, four places only under a cent.
    expect(formatSpendUsd(0.14555)).toBe("$0.15");
    expect(formatSpendUsd(0.004555)).toBe("$0.0046");
    expect(formatSpendUsd(1.005)).toBe("$1.01");
    expect(formatSpendUsd(1234.5)).toBe("$1,234.50");
    expect(formatSpendUsd(-0.5)).toBe("-$0.50");
    expect(formatSpendUsd(Number.NaN)).toBe("—");
  });
});

describe("round 8: spend CSV (ops #5, #6, D6)", () => {
  it("exports a missing charge as 'not recorded', leaves it out of the total and counts it", () => {
    const csv = parse(
      spendCsv(
        [line(), line({ runId: "r2", costKnown: false, costUsd: 0, inputTokens: null })],
        "last 7 days",
      ),
    );
    const header = csv[0]!.split(",");
    const cost = header.indexOf("cost_usd");
    const rows = csv.slice(1, 3).map((row) => row.split(","));
    expect(rows[1]![cost]).toBe("not recorded");
    expect(rows[1]![header.indexOf("total_input_tokens_all_models")]).toBe("—");
    const total = csv.find((row) => row.startsWith('"Total'))!;
    expect(total).toContain("(1 without a recorded cost, not included)");
    // Only the recorded charge is summed (the quoted label holds commas, so match the field).
    expect(total).toMatch(/,0\.250000,/);
    expect(cost).toBeGreaterThan(0);
  });

  it("splits tokens per model when the result does, and names the unsplit sum honestly", () => {
    const header = parse(spendCsv([line()], "x"))[0]!.split(",");
    expect(header).toEqual(
      expect.arrayContaining([
        "review_input_tokens",
        "verify_input_tokens",
        "total_input_tokens_all_models",
        "total_output_tokens_all_models",
        "started_by",
        "date_approximate",
      ]),
    );
    expect(header).not.toContain("input_tokens");
    const split = parse(
      spendCsv(
        [line({ reviewInputTokens: 58_000, verifyInputTokens: 46_000, inputTokens: 104_000 })],
        "x",
      ),
    )[1]!.split(",");
    expect(split[header.indexOf("review_input_tokens")]).toBe("58000");
    expect(split[header.indexOf("verify_input_tokens")]).toBe("46000");
    expect(split[header.indexOf("total_input_tokens_all_models")]).toBe("104000");
  });

  it("adds the truncation note when the list is at its limit", () => {
    const csv = spendCsv([line()], "x", { note: "the oldest reviews are not in this export" });
    expect(parse(csv).at(-1)).toBe('"Note: the oldest reviews are not in this export"');
  });
});

describe("round 8: who started a review (ops #6)", () => {
  it("names a person when the backend sends requestedBy, else says automatic or —", () => {
    expect(startedByLabel({ requestedBy: { name: "Pat Lee", githubLogin: "pat-lee" } })).toBe(
      "Pat Lee (GitHub user @pat-lee)",
    );
    expect(startedByLabel({ requestedBy: { githubLogin: "@pat" }, trigger: "manual" })).toBe(
      "GitHub user @pat",
    );
    expect(startedByLabel({ trigger: "poll" })).toBe("automatic (new push)");
    expect(startedByLabel({})).toBe("automatic (new push)");
    expect(startedByLabel({ trigger: "manual" })).toBe("not recorded");
    expect(startedByLabel({ trigger: "mention" })).toBe("not recorded");
  });
});

describe("round 8: spend ranges (ops: This month / Last month, range in the URL)", () => {
  const now = Date.parse("2026-03-15T12:00:00Z");

  it("uses UTC calendar months, as billing periods do", () => {
    const month = spendWindow({ kind: "this-month" }, now);
    expect(new Date(month.since).toISOString()).toBe("2026-03-01T00:00:00.000Z");
    expect(month.file).toBe("2026-03");
    const last = spendWindow({ kind: "last-month" }, now);
    expect(new Date(last.since).toISOString()).toBe("2026-02-01T00:00:00.000Z");
    expect(new Date(last.until).toISOString()).toBe("2026-02-28T23:59:59.999Z");
    // January: last month is December of the year before.
    const jan = spendWindow({ kind: "last-month" }, Date.parse("2026-01-10T00:00:00Z"));
    expect(new Date(jan.since).toISOString()).toBe("2025-12-01T00:00:00.000Z");
  });

  it("swaps a reversed custom range and says so", () => {
    const range = spendWindow({ kind: "custom", from: "2026-03-10", to: "2026-03-01" }, now);
    expect(range.swapped).toBe(true);
    expect(new Date(range.since).toISOString()).toBe("2026-03-01T00:00:00.000Z");
    expect(new Date(range.until).toISOString()).toBe("2026-03-10T23:59:59.999Z");
  });

  it("round-trips through the URL, leaving the default out", () => {
    for (const range of [
      { kind: "30" as const },
      { kind: "last-month" as const },
      { kind: "custom" as const, from: "2026-01-01", to: "2026-01-31" },
    ])
      expect(spendRangeFromSearch(spendRangeToSearch(range))).toEqual(range);
    expect(spendRangeToSearch({ kind: "7" })).toEqual({});
    expect(spendRangeFromSearch({ spend: "bogus" })).toEqual({ kind: "7" });
    expect(spendRangeFromSearch({ spend: "custom", spendFrom: "01/01/2026" })).toEqual({
      kind: "custom",
      from: undefined,
      to: undefined,
    });
  });

  it("flags truncation only at the list limit and when the window starts before the oldest review", () => {
    const runs = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        createdAt: new Date(now - i * 3_600_000).toISOString(),
      }));
    expect(spendTruncation(runs(REVIEW_LIST_LIMIT - 1), 0)).toBeNull();
    const full = runs(REVIEW_LIST_LIMIT);
    expect(spendTruncation(full, 0)).toMatchObject({ count: REVIEW_LIST_LIMIT, before: true });
    // A window inside what the list holds still can miss an older run's
    // later retry or repair (spend is dated by billing, the list by creation).
    expect(spendTruncation(full, now - 3_600_000)).toMatchObject({ before: false });
  });
});

describe("round 8: one cost bound, one push cap (D1, D2, D3)", () => {
  it("states CI repair pull requests count against the push limit", () => {
    expect(pushCapText(4)).toBe(
      "Set to 4: at most 4 pushes and CI repair pull requests together per pull request; CI repair pull requests count against the same limit.",
    );
    expect(pushCapText("1")).toMatch(
      /^Set to 1: at most 1 push or CI repair pull request per pull request/,
    );
  });

  // Fixtures from backend main's rules, not from reviewBound's own formula:
  // codereview runKey caps every review and CI-repair key at budgetCents;
  // inference reserveSpend skips every cap for a byok-only route and, for a
  // model without a price, estimateSpend reserves a single token.
  it.each([
    ["priced model, Ditto billing", 1, { priced: true, billingMode: "ditto" }, 1],
    [
      "priced model, both billing (fallback legs bill Ditto)",
      2.5,
      { priced: true, billingMode: "both" },
      2.5,
    ],
    ["BYOK endpoint (no Ditto cap applies)", 1, { priced: true, billingMode: "byok" }, null],
    ["model without a published price", 1, { priced: false, billingMode: "ditto" }, null],
  ] as const)("bounds one review on a %s", (_route, budget, route, expected) => {
    const bound = reviewBound(budget, route);
    expect(bound.usd).toBe(expected);
    expect(bound.capped).toBe(expected !== null);
    if (expected !== null)
      expect(bound.label).toBe(`Ditto stops this review at $${budget.toFixed(2)}`);
    // Never the old "one call in flight" story, and never above the budget.
    expect(`${bound.text} ${bound.label}`).not.toMatch(/in flight|at most about/);
  });

  it("says why a BYOK or unpriced review has no figure", () => {
    expect(reviewBound(1, { priced: true, billingMode: "byok" }).label).toMatch(
      /own provider key: the Router's spend caps apply only to Ditto credit/,
    );
    expect(reviewBound(1, { priced: false }).label).toMatch(/can take a review past it/);
  });
});

describe("round 8: recommended budget (D4, D5)", () => {
  const prices = { inputPerMillion: 1, outputPerMillion: 5 };
  const run = (usd: number, extra: Partial<ReviewRun> = {}) =>
    ({
      status: "completed",
      chargedCredits: Math.round(usd * 1e9),
      creditsPerDollar: 1e9,
      result: { inputTokens: 10_000, outputTokens: 1_000, models: { review: "m" } },
      ...extra,
    }) as ReviewRun;

  it("covers the 90th percentile with headroom once there is enough history", () => {
    const e = budgetEstimate(
      [run(0.05), run(0.06), run(0.05), run(0.16), run(0.13)],
      prices,
      0.1,
      "m",
    );
    expect(e.reliable).toBe(true);
    expect(e.p90Usd).toBeCloseTo(0.16, 10);
    // What the budget lets a review spend (90%) is above p90, with a quarter to spare.
    expect(e.recommendedUsd * 0.9).toBeGreaterThanOrEqual(0.16 * 1.25 - 1e-9);
  });

  it("does not recommend from too little history", () => {
    expect(budgetEstimate([run(0.05)], prices, 0.1, "m").reliable).toBe(false);
  });

  it("counts a retried run at its latest attempt's own cost, so a retry moves the estimate", () => {
    const before = budgetEstimate([run(0.05), run(0.05), run(0.05), run(0.05)], prices, 1, "m");
    const retried = run(0.3, {
      attempts: [{ attempt: 1, status: "failed", chargedCredits: 170_000_000 }],
      result: {
        inputTokens: 20_000,
        outputTokens: 2_000,
        costUsd: 0.1288,
        models: { review: "m" },
      },
    } as Partial<ReviewRun>);
    const after = budgetEstimate([retried, run(0.05), run(0.05), run(0.05)], prices, 1, "m");
    // Round 12: "about" is the median of what reviews billed (0.05, 0.05,
    // 0.05, and the retried run's own 0.1288): one costly run doesn't lead it.
    expect(after.perReviewUsd).toBeCloseTo(0.05, 10);
    expect(after.p90Usd).toBeCloseTo(0.1288, 10);
    expect(after.p90Usd).not.toBeCloseTo(before.p90Usd ?? 0, 6);
  });
});

describe("round 8: path rule checks (D9, D10)", () => {
  it("rejects ***, backslashes and a trailing slash", () => {
    expect(globProblem("***")).toMatch(/three or more \*/);
    expect(globProblem("docs\\**")).toMatch(/Use \/ between folders/);
    expect(globProblem("services/billing/")).toBe(
      "A trailing / matches nothing: write services/billing/** for everything under the folder.",
    );
    expect(globProblem("services/billing/**")).toBeNull();
  });

  it("warns when an exclude would leave nothing to review", () => {
    const draft = { ...draftFromRepository({}), pathFilters: ["src/**", "!**"] };
    expect(draftWarnings(draft)["pathFilters.1"]).toMatch(/excludes every file \(\*\*\)/);
    expect(draftWarnings({ ...draft, pathFilters: ["!docs/**"] })["pathFilters.0"]).toBeUndefined();
  });
});

describe("round 8: cross-repository findings view", () => {
  const now = Date.parse("2026-09-28T12:00:00Z");
  const finding = (id: string, severity: string, status = "posted") => ({
    id,
    severity,
    status,
    title: id,
    path: `${id}.ts`,
    line: 1,
    body: "b",
    category: "bug",
    confidence: 0.9,
  });
  const runs = [
    {
      id: "a",
      repositoryId: "r1",
      prNumber: 1,
      headSha: "h1",
      status: "completed",
      createdAt: "2026-09-27T00:00:00Z",
      result: { findings: [finding("crit", "critical"), finding("low", "low")] },
      autofix: { state: "pushed", commits: [{ sha: "c", findings: ["crit"] }] },
    },
    {
      id: "b",
      repositoryId: "r2",
      prNumber: 2,
      headSha: "h2",
      status: "completed",
      createdAt: "2026-08-01T00:00:00Z",
      result: { findings: [finding("old-high", "high"), finding("held", "high", "withheld")] },
    },
  ] as unknown as ReviewRun[];

  it("filters by range, severity and state across repositories", () => {
    const ids = (options: Parameters<typeof findingsView>[2]) =>
      findingsView(runs, now, options).map((f) => f.finding.id);
    expect(ids({ days: 7 })).toEqual(["crit", "low"]);
    expect(ids({ days: null, minSeverity: "high" })).toEqual(["crit", "old-high"]);
    expect(ids({ days: null, state: "open" })).toEqual(["old-high", "low"]);
    expect(ids({ days: null, state: "fixed" })).toEqual(["crit"]);
    expect(ids({ days: null, minSeverity: "high", includeHeld: true })).toEqual([
      "crit",
      "old-high",
      "held",
    ]);
  });
});

describe("round 8: spend limits (ops #1, #2)", () => {
  const endpoint = {
    id: "ep",
    name: "Ditto Review",
    spendLimitTokens: 20_000_000_000,
    spentTokens: 21_000_000_000,
    spendPeriod: "monthly",
  };

  it("reads the endpoint's own balance on backend main", () => {
    const state = limitState({ endpointId: "ep" }, endpoint);
    expect(state).toMatchObject({ reached: true, scope: "endpoint", limitUsd: 20, spentUsd: 21 });
    expect(limitState({ endpointId: "ep" }, { ...endpoint, spentTokens: 1e9 })?.reached).toBe(
      false,
    );
    expect(
      limitState({ endpointId: "ep" }, { ...endpoint, spendLimitTokens: null, spentTokens: 5e12 }),
    ).toBeNull();
  });

  it("prefers the spend block when the backend sends one, and a reached monthly cap first", () => {
    const state = limitState(
      {
        endpointId: "ep",
        spend: {
          endpointLimitUsd: 20,
          endpointSpentUsd: 3,
          periodResetsAt: "2026-10-01T00:00:00Z",
          limitReached: false,
          monthlyBudgetUsd: 5,
          monthSpentUsd: 5.2,
        },
      },
      { ...endpoint, spentTokens: 0 },
    );
    expect(state).toMatchObject({ reached: true, scope: "repository", limitUsd: 5 });
    expect(state?.resetsAt).toBe("2026-10-01T00:00:00Z");
  });
});

describe("spend controls contract (backend#3075, feature-detected)", () => {
  it("names who asked from the contract's requestedBy shapes", () => {
    expect(
      startedByLabel({ requestedBy: { kind: "github", login: "sam" }, trigger: "mention" }),
    ).toBe("GitHub user @sam");
    expect(
      startedByLabel({
        requestedBy: { kind: "ditto", userId: "u1", name: "Pat Lee" },
        trigger: "manual",
      }),
    ).toBe("Pat Lee (in Ditto)");
    expect(
      startedByLabel({ requestedBy: { kind: "ditto", userId: "u1", name: "" }, trigger: "manual" }),
    ).toBe("someone in Ditto (no name on their profile)");
  });

  it("renders the duplicate-repository 409 from params, never from the message", () => {
    const refusal = (params?: Record<string, unknown>) =>
      Object.assign(new Error(DUPLICATE_REPOSITORY_TEXT), {
        status: 409,
        code: "review_repository_elsewhere",
        params: params ?? {},
      });
    expect(reviewSaveProblem(refusal({ workspace: "Omni Aura" }))).toBe(
      "This repository is already reviewed in Omni Aura. Remove it there first: one GitHub repository is reviewed by one workspace.",
    );
    // Not a member there: no name, the fixed text.
    expect(reviewSaveProblem(refusal())).toBe(DUPLICATE_REPOSITORY_TEXT);
    // A message that happens to contain a name is not parsed.
    expect(
      reviewSaveProblem(
        Object.assign(new Error("already reviewed in Secret Org"), {
          status: 409,
          code: "review_repository_elsewhere",
        }),
      ),
    ).toBe(DUPLICATE_REPOSITORY_TEXT);
  });

  it("shows a generic line and the reference for a server 400 (its detail stays server-side)", () => {
    const text = reviewSaveProblem(
      Object.assign(new Error("invalid Ditto Review configuration"), {
        status: 400,
        ref: "req-123",
      }),
    );
    expect(text).toMatch(/^Ditto couldn't save these settings\./);
    expect(text).toContain("Reference req-123.");
    expect(text).not.toContain("invalid Ditto Review configuration");
  });

  it("validates the monthly review budget client-side: $1 to $100,000, or empty", () => {
    const draft = draftFromRepository({ fullName: "o/r", endpointId: "e", monthlyBudgetUsd: null });
    expect(draft.monthlyBudget).toBe("");
    expect(validateDraft({ ...draft, monthlyBudget: "0.5" }).monthlyBudget).toMatch(
      /\$1 and \$100,000/,
    );
    expect(validateDraft({ ...draft, monthlyBudget: "100001" }).monthlyBudget).toBeDefined();
    expect(validateDraft({ ...draft, monthlyBudget: "1" }).monthlyBudget).toBeUndefined();
    expect(validateDraft({ ...draft, monthlyBudget: "" }).monthlyBudget).toBeUndefined();
    // Absent from the repository (backend main): no field, nothing sent.
    expect(draftFromRepository({ fullName: "o/r", endpointId: "e" }).monthlyBudget).toBeUndefined();
  });
});
