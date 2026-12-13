import { expect, it } from "vitest";
import type { ReviewRun, ReviewRunAttempt } from "@heyditto/api-client";
import { attemptCostUsd, attemptsUsd, runTotalCostUsd, spendLines, sumUsd } from "./model";

const run: ReviewRun = {
  id: "byok-run",
  repositoryId: "repo",
  prNumber: 3328,
  headSha: "d0d752a",
  status: "partial",
  error: "Incomplete coverage",
  reviewUrl: "",
  createdAt: "2026-10-15T20:40:28Z",
  chargedCredits: 0,
  creditsPerDollar: 1e9,
  attempts: 2,
  result: { costUsd: 0.10689672, findings: [] },
};
const history: ReviewRunAttempt[] = [
  {
    attempt: 1,
    status: "partial",
    chargedCredits: 0,
    startedAt: "2026-10-15T20:29:53Z",
    result: { costUsd: 0.18328946, findings: [] },
  },
  {
    attempt: 2,
    status: "partial",
    chargedCredits: 0,
    startedAt: "2026-10-15T20:35:41Z",
    result: { costUsd: 0.16021512, findings: [] },
  },
];

it("counts archived BYOK inference without inventing Ditto credit charges", () => {
  expect(attemptCostUsd(run, history[0]!)).toBeCloseTo(0.18328946, 10);
  expect(attemptsUsd(run, history)).toBeCloseTo(0.34350458, 10);
  expect(runTotalCostUsd(run, history)).toBeCloseTo(0.4504013, 10);
  const lines = spendLines([run], {}, { [run.id]: history }, 0, Infinity);
  expect(lines).toHaveLength(3);
  expect(sumUsd(lines)).toBeCloseTo(0.4504013, 6);
  [0.18328946, 0.16021512, 0.10689672].forEach((cost, i) =>
    expect(lines[i]!.costUsd).toBeCloseTo(cost, 10),
  );
  expect(run.chargedCredits).toBe(0);
  expect(history.map((attempt) => attempt.chargedCredits)).toEqual([0, 0]);
});

it("preserves paid-credit precedence and counts mixed payer attempts once", () => {
  const paid = [{ ...history[0]!, chargedCredits: 200_000_000 }];
  // A discounted $0.10 credit remainder stays authoritative even when the
  // provider reports $0.10689672; the difference is not proof of BYOK spend.
  expect(runTotalCostUsd({ ...run, attempts: 1, chargedCredits: 300_000_000 }, paid)).toBeCloseTo(
    0.3,
    10,
  );
  expect(runTotalCostUsd({ ...run, attempts: 1, chargedCredits: 200_000_000 }, paid)).toBeCloseTo(
    0.30689672,
    10,
  );
  expect(
    runTotalCostUsd({ ...run, attempts: 1, chargedCredits: 200_000_000 }, [history[0]!]),
  ).toBeCloseTo(0.38328946, 10);
});

it("keeps unrecorded or truncated BYOK inference totals unknown", () => {
  const missing = [{ ...history[0]!, result: { inputTokens: 100 } }];
  expect(attemptCostUsd(run, missing[0]!)).toBeNull();
  expect(runTotalCostUsd({ ...run, attempts: 1 }, missing)).toBeNull();
  expect(runTotalCostUsd({ ...run, attempts: 7 }, history)).toBeNull();
  // A paid ledger aggregate still accounts for unitemized paid attempts.
  expect(runTotalCostUsd({ ...run, attempts: 7, chargedCredits: 1e9 }, history)).toBeCloseTo(
    1.34350458,
    10,
  );
});

it("does not count republished results as new inference", () => {
  const republish = { ...history[0]!, republished: true, republishOf: 1 };
  expect(runTotalCostUsd(run, [...history, republish])).toBeCloseTo(0.4504013, 10);
});

it("keeps an ambiguous legacy charge separate from a paid aggregate", () => {
  const ambiguous = [{ ...history[0]!, chargedCredits: undefined }];
  expect(
    runTotalCostUsd({ ...run, attempts: 1, chargedCredits: 200_000_000 }, ambiguous),
  ).toBeNull();
});

it("keeps a recorded current cost when older BYOK history is unknown", () => {
  const incomplete = { ...run, attempts: 7 };
  expect(runTotalCostUsd(incomplete, history)).toBeNull();
  const lines = spendLines([incomplete], {}, { [run.id]: history }, 0, Infinity);
  const current = lines.find((line) => line.current)!;
  expect(current.costKnown).toBe(true);
  expect(current.costUsd).toBeCloseTo(0.10689672, 10);
  expect(sumUsd(lines)).toBeCloseTo(0.4504013, 6);
});

it("retains a known current BYOK cost with hidden zero-charge attempts", () => {
  const paid = [{ ...history[0]!, chargedCredits: 200_000_000 }];
  expect(runTotalCostUsd({ ...run, attempts: 7, chargedCredits: 200_000_000 }, paid)).toBeCloseTo(
    0.30689672,
    10,
  );
});
