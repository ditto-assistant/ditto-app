import { describe, expect, it } from "vitest";
import type { ReviewRun } from "@heyditto/api-client";
import {
  draftFromRepository,
  ranRepairs,
  republishRetry,
  retryKind,
  reviewSaveFields,
  reviewSaveProblem,
  spendLines,
  spendWindow,
  validateDraft,
} from "./model";

const run = (overrides: Partial<ReviewRun> = {}): ReviewRun =>
  ({
    id: "r",
    repositoryId: "repo",
    prNumber: 1,
    headSha: "abc1234",
    status: "completed",
    error: "",
    reviewUrl: "",
    createdAt: "2026-09-20T10:00:00Z",
    finishedAt: "2026-09-20T10:05:00Z",
    chargedCredits: 0,
    creditsPerDollar: 1e9,
    result: {},
    summary: {},
    ...overrides,
  }) as ReviewRun;

describe("round 9 M4: only what is known is itemized", () => {
  // 7 replaced attempts, 5 itemized at $0.10, $1.20 charged in all.
  const attempts = Array.from({ length: 5 }, (_, i) => ({
    attempt: i + 3,
    status: "failed",
    chargedCredits: 100_000_000,
    startedAt: `2026-09-20T09:0${i}:00Z`,
    finishedAt: `2026-09-20T09:0${i}:30Z`,
  }));
  const retried = (result: ReviewRun["result"], extra: Partial<ReviewRun> = {}) =>
    run({
      chargedCredits: 1_200_000_000,
      attempts: 7 as never,
      result,
      ...extra,
    });

  it("never counts a finished attempt's unknown share as waste", () => {
    // A v1 row: no costUsd of its own.
    const lines = spendLines([retried({})], {}, { r: attempts as never }, 0);
    const rest = lines.filter((l) => l.current);
    expect(rest).toHaveLength(1);
    expect(rest[0]).toMatchObject({
      unitemized: { count: 2, withCurrent: true },
      wasted: false,
      approximate: true,
    });
    expect(rest[0]!.costUsd).toBeCloseTo(0.7, 10);
    // Nothing shows $0 for the current attempt.
    expect(lines.some((l) => l.current && l.costUsd === 0)).toBe(false);
  });

  it("with the attempt's own cost, splits it out and keeps replaced attempts as waste", () => {
    const lines = spendLines([retried({ costUsd: 0.3 })], {}, { r: attempts as never }, 0);
    const current = lines.find((l) => l.current)!;
    const older = lines.find((l) => l.unitemized && !l.unitemized.withCurrent)!;
    expect(current.costUsd).toBeCloseTo(0.3, 10);
    expect(older).toMatchObject({ wasted: true, unitemized: { count: 2 } });
    expect(older.costUsd).toBeCloseTo(0.4, 10);
  });

  it("labels CI-repair spend it cannot itemize, and does not call it waste", () => {
    const repaired = {
      state: "ci_repair_proposed",
      commits: [{ sha: "s", findings: [], reason: "", pullNumber: 9 }],
    };
    expect(ranRepairs({ autofix: repaired as never })).toBe(true);
    expect(ranRepairs({ autofix: { state: "pushed", commits: [] } as never })).toBe(false);
    const lines = spendLines(
      [retried({ costUsd: 0.3 }, { autofix: repaired as never })],
      {},
      { r: attempts as never },
      0,
    );
    const older = lines.find((l) => l.unitemized)!;
    expect(older).toMatchObject({ includesRepairs: true, wasted: false });
    // Without unitemized attempts, repair spend is in the current attempt's
    // line. Round 13 (intended change, copy D20): said only when the charge
    // holds more than the review's own cost; unknown parts claim nothing.
    const withRepair = (costUsd?: number) =>
      spendLines(
        [
          run({
            chargedCredits: 500_000_000,
            autofix: repaired as never,
            ...(costUsd === undefined ? {} : { result: { costUsd } as never }),
          }),
        ],
        {},
        {},
        0,
      )[0];
    expect(withRepair(0.3)).toMatchObject({ current: true, includesRepairs: true });
    expect(withRepair(0.5)).toMatchObject({ current: true, includesRepairs: false });
    expect(withRepair()).toMatchObject({ current: true, includesRepairs: false });
  });
});

describe("round 9 L3: the spend page is UTC, and says so", () => {
  it("labels calendar ranges UTC, and a UTC+10 morning of Oct 1 is September", () => {
    const now = Date.parse("2026-10-15T00:00:00Z");
    const last = spendWindow({ kind: "last-month" }, now);
    expect(last.label).toBe("last month (Sep 2026, UTC)");
    const billed = Date.parse("2026-10-01T08:00:00+10:00");
    expect(billed >= last.since && billed <= last.until).toBe(true);
    expect(
      spendWindow({ kind: "custom", from: "2026-10-01", to: "2026-10-02" }, now).label,
    ).toMatch(/\(UTC days\)$/);
  });
});

describe("round 9 L4: a republish retry costs nothing", () => {
  // Main-shaped: the detail's `run` carries no result; it is the top-level
  // `result`, passed on its own.
  const failed = (error: string, result: ReviewRun["result"]) =>
    [run({ status: "failed", error, result: undefined as never }), result] as const;
  const text =
    "GitHub was unavailable for the 10 attempts to post this review (or refused it). Retry the run to post it: Ditto reuses the finished review and does not pay for it again.";
  it("is recognised from backend main's text and a stored review", () => {
    expect(republishRetry(...failed(text, { findings: [] }))).toBe(true);
    expect(republishRetry(...failed(text, { summary: { title: "t" } } as never))).toBe(true);
    // A failure that overwrote the result takes the normal, paid retry.
    expect(republishRetry(...failed(text, {}))).toBe(false);
    expect(
      republishRetry(...failed("The review reached 90% of its $1.00 budget.", { findings: [] })),
    ).toBe(false);
    // Another failure with a stored review: the outcome isn't known up front.
    expect(retryKind(...failed("Something else broke.", { findings: [] }))).toBe("maybe");
  });
});

describe("round 9 L5: field-level save problems", () => {
  const draft = {
    ...draftFromRepository({ fullName: "o/r", endpointId: "e", monthlyBudgetUsd: null }),
    budget: "2.00",
  };

  it("requires a monthly budget of at least the budget per run", () => {
    expect(validateDraft({ ...draft, monthlyBudget: "1.50" }).monthlyBudget).toMatch(
      /at least the budget per run \(\$2\.00\)/,
    );
    expect(validateDraft({ ...draft, monthlyBudget: "2" }).monthlyBudget).toBeUndefined();
  });

  it("reads fields and params.field from a 400 (backend#3080), and keeps main's generic 400", () => {
    const withFields = Object.assign(new Error("invalid Ditto Review configuration"), {
      status: 400,
      fields: { monthlyBudgetUsd: "must be at least the per-review budget" },
    });
    expect(reviewSaveFields(withFields)).toEqual({
      monthlyBudget: "must be at least the per-review budget",
    });
    expect(reviewSaveProblem(withFields)).toBe(
      "Ditto couldn't save these settings: monthly review budget: must be at least the per-review budget.",
    );
    const withParams = Object.assign(new Error("x"), {
      status: 400,
      params: { field: "pathFilters.2", problem: "Braces are not supported." },
    });
    expect(reviewSaveFields(withParams)).toEqual({ pathFilters: "Braces are not supported." });
    const plain = Object.assign(new Error("invalid Ditto Review configuration"), {
      status: 400,
      ref: "req-1",
    });
    expect(reviewSaveFields(plain)).toEqual({});
    expect(reviewSaveProblem(plain)).toMatch(
      /^Ditto couldn't save these settings\. .*Reference req-1\.$/,
    );
  });

  it("shows backend main's duplicate-repository 409 as it is", () => {
    const main = Object.assign(
      new Error("This repository already has an active Ditto Review configuration."),
      { status: 409, code: "conflict" },
    );
    expect(reviewSaveProblem(main)).toBe(
      "This repository already has an active Ditto Review configuration.",
    );
  });
});
