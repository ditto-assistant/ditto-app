import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReviewResult, ReviewRun, ReviewRunDetail } from "@heyditto/api-client";
import {
  findingLife,
  findingsView,
  normalizeFinding,
  normalizeFindings,
  repositoryHealth,
  healthLine,
  reviewUsd,
  runCounts,
  spendCsv,
  sumUsd,
  usd6,
  usdMicros,
  whatChanged,
} from "./model";
import * as pending from "./pendingPosts";

const NOW = Date.parse("2026-09-29T12:00:00Z");
const run = (o: Partial<ReviewRun> = {}): ReviewRun =>
  ({
    id: "run-1",
    repositoryId: "repo-1",
    prNumber: 7,
    headSha: "abcdef1234567",
    status: "completed",
    error: "",
    reviewUrl: "",
    createdAt: new Date(NOW - 3_600_000).toISOString(),
    result: {},
    ...o,
  }) as ReviewRun;
const raw = (o: Record<string, unknown>) => ({
  id: "f",
  path: "a.go",
  line: 3,
  body: "b",
  severity: "high",
  confidence: 80,
  verification: { kind: "verified" },
  ...o,
});

describe("round 12 H1: an unknown status is never posted", () => {
  it("reads marker_conflict as withheld, linked, and out of every posted count", () => {
    const f = normalizeFinding(
      raw({
        status: "marker_conflict",
        withheldReason: "below_severity",
        commentUrl: "https://github.com/o/r/pull/7#discussion_r1",
      }) as never,
      0,
    );
    expect(f).toMatchObject({
      status: "withheld",
      markerConflict: true,
      withheldReason: "below_severity",
    });
    expect(f.commentUrl).toContain("#discussion_r1");
    expect(findingLife(f)).toBe("held");
    const counts = runCounts({
      summary: undefined as never,
      result: {
        findings: [raw({ status: "marker_conflict", withheldReason: "below_severity" })] as never,
      },
    });
    expect(counts).toMatchObject({ posted: 0, criticalHigh: 0, withheld: 1, maxSeverity: "" });
  });

  it("fails closed on a status this console has never seen", () => {
    const f = normalizeFinding(raw({ status: "published_elsewhere" }) as never, 0);
    expect(f.status).toBe("withheld");
    expect(f.unknownStatus).toBe(true);
    expect(findingLife(f)).not.toBe("posted");
    const counts = runCounts({
      summary: undefined as never,
      result: { findings: [raw({ status: "published_elsewhere" })] as never },
    });
    expect(counts.posted).toBe(0);
    expect(counts.criticalHigh).toBe(0);
  });

  it("reads a v1 row with no status as backend main does: posted only when reproduced", () => {
    expect(
      normalizeFinding(
        {
          path: "a.go",
          line: 1,
          body: "x",
          verification: "passed on base abc and failed on head def",
        } as never,
        0,
      ).status,
    ).toBe("posted");
    expect(
      normalizeFinding(
        { path: "a.go", line: 1, body: "x", verification: "looked at it" } as never,
        0,
      ).status,
    ).toBe("withheld");
    expect(normalizeFinding({ path: "a.go", line: 1, body: "x" } as never, 0).status).toBe(
      "withheld",
    );
  });
});

describe("round 12 M2: one status function, with the run's own settings", () => {
  // Below the minimum severity, at 80% confidence: the summary lists it
  // under Additional findings when the run's threshold is at most 80%.
  const listed = raw({ status: "withheld", withheldReason: "below_severity", severity: "low" });
  it("says 'maybe in the summary' without the run's settings, and decides with them", () => {
    const f = normalizeFinding(listed as never, 0);
    expect(findingLife(f)).toBe("summary_unknown");
    expect(findingLife(f, { settings: { minConfidence: 70, postSummary: true } })).toBe("summary");
    expect(findingLife(f, { settings: { minConfidence: 90, postSummary: true } })).toBe("held");
    // main lists them whatever postSummary says (it only drops the walkthrough).
    expect(findingLife(f, { settings: { minConfidence: 70, postSummary: false } })).toBe("summary");
    // Over the comment limit: listed, with or without the run's settings.
    const capped = normalizeFinding(
      raw({ status: "withheld", withheldReason: "comment_limit", confidence: 20 }) as never,
      0,
    );
    expect(findingLife(capped)).toBe("summary");
    // Below confidence: never listed.
    const low = normalizeFinding(
      raw({ status: "withheld", withheldReason: "below_confidence", confidence: 20 }) as never,
      0,
    );
    expect(findingLife(low, { settings: { minConfidence: 10 } })).toBe("held");
  });

  it("counts the run page from the detail's settings snapshot", () => {
    const detail = run({
      result: { findings: [listed] } as never,
      settings: { minConfidence: 70, postSummary: true } as never,
    });
    expect(runCounts(detail).summary).toBe(1);
    expect(runCounts({ ...detail, settings: undefined }).summary).toBe(0);
  });

  it("never claims 'in the summary' on the list, which has no settings on main", () => {
    const rows = findingsView([run({ result: { findings: [listed] } as never })], NOW, {
      days: null,
      minSeverity: "low",
      state: "held",
    });
    expect(rows.map((r) => r.life)).toEqual(["summary_unknown"]);
    expect(
      findingsView([run({ result: { findings: [listed] } as never })], NOW, {
        days: null,
        minSeverity: "low",
        state: "open",
      }),
    ).toEqual([]);
  });
});

describe("round 12 M2/M3: What changed, from evidence", () => {
  const earlier = normalizeFindings({
    findings: [
      raw({ id: "x", path: "x.go", issueKey: "k_x", status: "posted" }),
      raw({
        id: "h",
        path: "h.go",
        issueKey: "k_h",
        status: "withheld",
        withheldReason: "below_confidence",
        confidence: 40,
      }),
    ],
  } as never);
  const heldAgain = normalizeFindings({
    findings: [
      raw({
        id: "h2",
        path: "h.go",
        issueKey: "k_h",
        status: "withheld",
        withheldReason: "below_confidence",
        confidence: 40,
      }),
    ],
  } as never);

  it("keeps a finding withheld both times out of Still open", () => {
    const d = whatChanged(heldAgain, earlier, new Set(), {
      coverage: { coverage: { selected: [], completed: ["x.go", "h.go"], failed: [], waived: [] } },
    } as never);
    expect(d.stillOpen).toEqual([]);
    expect(d.stillKeptOff.map((c) => [c.finding.id, c.tag])).toEqual([["h2", "withheld"]]);
    expect(d.notFound.map((c) => c.finding.id)).toEqual(["x"]);
  });

  it("calls a finding not found only when the review finished its file, full or incremental", () => {
    const cov = (completed: string[], failed: string[] = []): ReviewResult => ({
      coverage: { coverage: { selected: ["x.go"], completed, failed, waived: [] } },
    });
    // A full but partial run that never reached x.go.
    expect(
      whatChanged(heldAgain, earlier, new Set(), {
        complete: false,
        ...cov([]),
      } as never).notRechecked.map((c) => c.finding.id),
    ).toEqual(["x"]);
    // Selected but failed.
    expect(
      whatChanged(heldAgain, earlier, new Set(), {
        incrementalFrom: "abc",
        ...cov(["x.go"], ["x.go"]),
      } as never).notRechecked.map((c) => c.finding.id),
    ).toEqual(["x"]);
    // No coverage recorded at all.
    expect(
      whatChanged(heldAgain, earlier, new Set(), {} as never).notRechecked.map((c) => c.finding.id),
    ).toEqual(["x"]);
    // Finished, incremental or not.
    expect(
      whatChanged(heldAgain, earlier, new Set(), {
        incrementalFrom: "abc",
        ...cov(["x.go"]),
      } as never).notFound.map((c) => c.finding.id),
    ).toEqual(["x"]);
    expect(
      whatChanged(heldAgain, earlier, new Set(), cov(["x.go"])).notFound.map((c) => c.finding.id),
    ).toEqual(["x"]);
  });
});

describe("round 12 M4: every total is the sum of the rows as written", () => {
  const line = (costUsd: number) =>
    ({
      runId: "r",
      repositoryId: "x",
      date: "2026-09-01T00:00:00Z",
      approximate: false,
      repository: "o/r",
      prNumber: 1,
      attempt: 1,
      trigger: "Push",
      startedBy: "",
      status: "completed",
      model: "m",
      inputTokens: 1,
      outputTokens: 1,
      reviewInputTokens: null,
      reviewOutputTokens: null,
      verifyModel: "",
      reviewCostUsd: null,
      verifyCostUsd: null,
      verifyInputTokens: null,
      verifyOutputTokens: null,
      costUsd,
      costKnown: true,
      wasted: false,
    }) as never;
  const reconcile = (costs: number[]) => {
    const csv = spendCsv(costs.map(line), "x").trim().split("\n");
    const at = csv[0]!.split(",").indexOf("cost_usd");
    const cell = (row: string) =>
      row.match(/("[^"]*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, ""))[at]!;
    const rows = csv.slice(1, -2).reduce((sum, row) => sum + usdMicros(cell(row)), 0);
    return {
      rows,
      total: usdMicros(cell(csv.at(-2)!)),
      sum: Math.round(sumUsd(costs.map(line)) * 1e6),
    };
  };

  it("uses the written cell for half values and negatives", () => {
    expect(usd6(0.0012345)).toBe("0.001234");
    for (const costs of [
      [0.0012345, 0.0012345],
      [0.1234565, 0.0000005],
      [-0.0000025, 0.1],
      [-0.12, 0.3],
    ]) {
      const r = reconcile(costs);
      expect(r.total).toBe(r.rows);
      expect(r.sum).toBe(r.rows);
    }
    expect(usdMicros("-0.000003")).toBe(-3);
    expect(usdMicros("12.5")).toBe(12_500_000);
  });

  it("holds for 1000 random lists of 10-decimal costs", () => {
    let seed = 42;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
    for (let n = 0; n < 1000; n += 1) {
      const costs = Array.from(
        { length: 1 + Math.floor(next() * 12) },
        () => Math.round((next() * 4 - 0.5) * 1e10) / 1e10,
      );
      const r = reconcile(costs);
      expect(r.total).toBe(r.rows);
      expect(r.sum).toBe(r.rows);
    }
  });
});

describe("round 12 M5/M6: pending posts settle in one checker, from the current attempt", () => {
  afterEach(() => pending.resetPendingPosts());
  const detail = (finding: Record<string, unknown> | null): ReviewRunDetail =>
    ({ run: run(), result: { findings: finding ? [finding] : [] }, attempts: [] }) as never;

  it("settles a post from the overview with no run page, on the backend's word only", async () => {
    let answer = detail(raw({ id: "p", status: "withheld", canPost: true }));
    pending.setPendingReader(async () => answer);
    const settled: string[] = [];
    const stop = pending.onPostSettled((runId, id) => settled.push(`${runId}:${id}`));
    pending.markPostPending("c", "run-1", "p", { retryMs: 1_000 });
    const since = pending.pendingPosts()["run-1:p"]!.since;
    // The view from before the post still says postable: no answer yet.
    await pending.checkPending(since + 1_000);
    expect(pending.isPostPending("run-1", "p")).toBe(true);
    // A read shows it pending, then posted: settled once.
    answer = detail(raw({ id: "p", status: "withheld", postPending: true }));
    await pending.checkPending(since + 2_000);
    expect(pending.isPostPending("run-1", "p")).toBe(true);
    answer = detail(raw({ id: "p", status: "posted", postedBy: { name: "Pat" } }));
    await pending.checkPending(since + 3_000);
    expect(pending.isPostPending("run-1", "p")).toBe(false);
    expect(settled).toEqual(["run-1:p"]);
    stop();
  });

  it("reads the run's current attempt by id, whatever attempt a page shows", async () => {
    // The finding is posted in the current attempt; an earlier attempt on
    // view (without it) is not what is read.
    const reader = vi.fn(async () => detail(raw({ id: "p", status: "posted" })));
    pending.setPendingReader(reader);
    pending.markPostPending("c", "run-1", "p", { retryMs: 1_000, flagged: true });
    const since = pending.pendingPosts()["run-1:p"]!.since;
    await pending.checkPending(since + 1_000);
    expect(reader).toHaveBeenCalledWith("c", "run-1");
    expect(pending.isPostPending("run-1", "p")).toBe(false);
  });

  it("expires a post even when its run read never returns", async () => {
    pending.setPendingReader(() => new Promise<ReviewRunDetail>(() => {}));
    pending.markPostPending("c", "run-1", "p", { retryMs: 1_000 });
    const entry = pending.pendingPosts()["run-1:p"]!;
    void pending.checkPending(entry.nextAt);
    await pending.checkPending(entry.until + 1);
    expect(pending.isPostPending("run-1", "p")).toBe(false);
  });

  it("stops at the deadline after one last read, and never calls it not posted without the backend", async () => {
    pending.setPendingReader(async () =>
      detail(raw({ id: "p", status: "withheld", postPending: true })),
    );
    pending.markPostPending("c", "run-1", "p", { retryMs: 1_000 });
    const entry = pending.pendingPosts()["run-1:p"]!;
    expect(entry.until - entry.since).toBe(24_000);
    await pending.checkPending(entry.until + 1);
    expect(pending.isPostPending("run-1", "p")).toBe(false);
  });
});

describe("round 12 L10: one money format", () => {
  it.each([
    [0, "$0.00"],
    [0.00004, "<$0.0001"],
    [0.00005, "$0.0001"],
    [0.0039, "$0.0039"],
    [0.009999, "$0.01"],
    [0.01, "$0.01"],
    [0.14555, "$0.15"],
    [0.935, "$0.94"],
    [1.005, "$1.01"],
    [1234.5, "$1,234.50"],
    [-0.5, "-$0.50"],
    [-0.00002, "-<$0.0001"],
  ])("%s → %s", (usd, text) => {
    expect(reviewUsd(usd)).toBe(text);
  });
});

describe("round 12 L11: a retry still running is not 'a retry finished'", () => {
  it("buckets by the run's status now", () => {
    const failed = [
      { attempt: 1, status: "failed", finishedAt: new Date(NOW - 60_000).toISOString() },
    ] as never;
    const running = run({
      id: "r",
      status: "running",
      startedAt: new Date(NOW - 60_000).toISOString(),
    });
    const done = run({ id: "d", status: "completed" });
    const health = repositoryHealth([running, done], NOW, 7, { r: failed, d: failed });
    expect(health).toMatchObject({ failedThenRetried: 1, failedRetrying: 1 });
    expect(healthLine(health)).toContain("1 failed in the last 7 days, then a retry finished");
    expect(healthLine(health)).toContain("1 failed in the last 7 days, retrying now");
  });
});
