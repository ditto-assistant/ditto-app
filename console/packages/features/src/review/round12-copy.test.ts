import { describe, expect, it } from "vitest";
import type { ReviewRun } from "@heyditto/api-client";
import {
  costLabel,
  disagreements,
  findingLife,
  findingsCsv,
  findingsView,
  fixCommandCost,
  normalizeFinding,
  normalizeFindings,
  PAUSED_TEXT,
  previousWindow,
  publicPreview,
  repositoryNoise,
  runCounts,
  columnMoney,
  spendWindow,
  weekOverWeek,
  weekRows,
  weeklySummaryCsv,
  weeklySummaryMarkdown,
} from "./model";
import { reviewTime, reviewUtcTime } from "./ui";

const NOW = Date.parse("2026-01-15T12:00:00Z");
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
const f = (o: Record<string, unknown>) => ({
  id: "f",
  path: "a.go",
  line: 3,
  body: "b",
  severity: "high",
  confidence: 90,
  verification: { kind: "verified" },
  status: "posted",
  ...o,
});

describe("round 12 copy H2: a superseded run posted nothing", () => {
  it("would have posted, never posted, and not on GitHub", () => {
    const superseded = run({
      status: "superseded",
      result: { findings: [f({ id: "s" })] } as never,
    });
    const finding = normalizeFindings(superseded.result)[0]!;
    expect(findingLife(finding, { unpublished: true })).toBe("would_post");
    const counts = runCounts(superseded);
    expect(counts).toMatchObject({ posted: 0, wouldPost: 1, criticalHigh: 0 });
    const rows = findingsView([superseded], NOW, {
      days: null,
      minSeverity: "low",
      state: "every",
    });
    expect(rows[0]!.onGitHub).toBe(false);
    expect(publicPreview([finding], null, true).unpublished).toBe(true);
  });
});

describe("round 12 copy H3: a dismissal leaves the comment on GitHub", () => {
  it("counts it as posted (said), never as open or worst", () => {
    const r = run({
      result: {
        findings: [
          f({
            id: "c",
            severity: "critical",
            dismissed: true,
            dismissedBy: { name: "Jo" },
            dismissReason: "dup",
          }),
          f({ id: "m", severity: "medium", title: "Other" }),
        ],
      } as never,
    });
    const counts = runCounts(r);
    expect(counts).toMatchObject({
      posted: 2,
      postedDismissed: 1,
      dismissed: 1,
      maxSeverity: "medium",
      criticalHigh: 0,
    });
  });
});

describe("round 12 copy H1: one vocabulary, and the summary rules of render.go", () => {
  it("builds what's public on GitHub from findingLife", () => {
    const findings = normalizeFindings({
      findings: [
        f({ id: "inline" }),
        f({ id: "cap", status: "withheld", withheldReason: "comment_limit", confidence: 30 }),
        f({ id: "add", status: "withheld", withheldReason: "not_on_changed_line", confidence: 80 }),
        f({ id: "low", status: "withheld", withheldReason: "below_confidence", confidence: 40 }),
      ],
    } as never);
    const p = publicPreview(findings, { minConfidence: 70, postSummary: false });
    expect(p.inline.map((x) => x.id)).toEqual(["inline"]);
    expect(p.overLimit.map((x) => x.id)).toEqual(["cap"]);
    expect(p.additional.map((x) => x.id)).toEqual(["add"]);
    expect(p.notOnGitHub.map((x) => x.id)).toEqual(["low"]);
    expect(p.walkthrough).toBe(false);
    // Without the run's settings, the confidence-gated one is "maybe".
    expect(publicPreview(findings, null).maybeAdditional.map((x) => x.id)).toEqual(["add"]);
  });
});

describe("round 12 copy H4/H5: one statement for @ditto fix and for paused", () => {
  it("says the fix costs nothing, and what reviews its push, by trigger", () => {
    expect(fixCommandCost("auto", "at most $1.50")).toContain("The fix itself costs nothing");
    expect(fixCommandCost("auto", "at most $1.50")).toContain(
      "reviews it like any push: at most $1.50",
    );
    expect(fixCommandCost("mention", "at most $1.50")).toContain(
      "isn't reviewed unless someone comments @ditto review",
    );
    expect(PAUSED_TEXT).toContain("@ditto review and @ditto fix comments are ignored");
  });
});

describe("round 12 copy H9: rows add up to their total, and the total is the CSV's", () => {
  it("always shows cents, and says when the rows as shown don't add up", () => {
    // $0.02 + $0.15 is not $0.16: still cents, flagged as rounded.
    const t = columnMoney([0.0155, 0.146], 0.1615);
    expect([t.format(0.0155), t.format(0.146), t.total]).toEqual(["$0.02", "$0.15", "$0.16"]);
    expect(t.rounded).toBe(true);
    expect(columnMoney([1, 0.5], 1.5)).toMatchObject({ digits: 2, total: "$1.50", rounded: false });
    expect(columnMoney([18.590015], 18.590015).total).toBe("$18.59");
  });
});

describe("round 12 copy H10: month windows at the boundary", () => {
  it.each([
    ["2026-01-31T23:59:59.999Z", "2026-01-01T00:00:00.000Z", "2025-12-01T00:00:00.000Z"],
    ["2026-02-01T00:00:00.000Z", "2026-02-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z"],
  ])("at %s this month starts %s, last month %s", (now, thisStart, lastStart) => {
    const at = Date.parse(now);
    expect(new Date(spendWindow({ kind: "this-month" }, at).since).toISOString()).toBe(thisStart);
    const last = spendWindow({ kind: "last-month" }, at);
    expect(new Date(last.since).toISOString()).toBe(lastStart);
    expect(last.until).toBe(Date.parse(thisStart) - 1);
  });

  it("dates both rolling windows, and the previous one never overlaps", () => {
    const current = spendWindow({ kind: "7" }, NOW);
    const previous = previousWindow({ kind: "7" }, NOW);
    expect(current.dates).toMatch(/UTC$/);
    expect(previous.until).toBeLessThan(current.since);
    expect(previous.label).toMatch(/^the 7 days before \(.+ UTC\)$/);
  });
});

describe("round 12 copy H11 / L: one time format with the zone, one cost spelling", () => {
  it("shows the year and zone, and UTC for tooltips", () => {
    // The reader's zone: the year is always there, and so is the zone name.
    expect(reviewTime("2026-01-01T12:00:00Z")).toMatch(
      /\b202[56]\b.* (GMT[+-]?\d*|UTC|[A-Z]{2,5})$/,
    );
    expect(reviewUtcTime("2025-12-31T23:43:00Z")).toBe("Dec 31, 2025, 23:43 UTC");
  });
  it("spells no cost one way", () => {
    expect(costLabel(null, "completed")).toBe("not recorded");
    expect(costLabel(0, "queued")).toBe("no spend yet");
    expect(costLabel(0, "running")).toBe("no spend yet");
    expect(costLabel(0.05, "completed")).toBe("$0.05");
  });
});

describe("round 12 lead: the week, disagreements, noise, and the summary", () => {
  const day = 86_400_000;
  const runs = [
    run({
      id: "now",
      createdAt: new Date(NOW - day).toISOString(),
      chargedCredits: 500_000_000,
      creditsPerDollar: 1_000_000_000,
      result: {
        findings: [
          f({ id: "a", issueKey: "k_a" }),
          f({
            id: "b",
            issueKey: "k_b",
            dismissed: true,
            dismissedBy: { name: "Jo" },
            dismissedAt: new Date(NOW - day).toISOString(),
            dismissReason: "not a bug",
          }),
          f({ id: "c", issueKey: "k_c", path: "c.go" }),
          f({ id: "d", issueKey: "k_d", path: "d.go" }),
        ],
        coverage: {
          coverage: { selected: [], completed: ["a.go", "x.go"], failed: [], waived: [] },
        },
      } as never,
    }),
    run({
      id: "before",
      createdAt: new Date(NOW - 9 * day).toISOString(),
      status: "failed",
      result: { findings: [f({ id: "x", issueKey: "k_x", path: "x.go" })] } as never,
    }),
  ];

  it("counts this week against last week with the page's own functions", () => {
    const week = weekOverWeek(runs, {}, NOW);
    expect(week.this).toMatchObject({
      reviews: 1,
      failures: 0,
      onGitHub: 4,
      dismissed: 1,
      feedback: null,
    });
    expect(week.last).toMatchObject({ reviews: 1, failures: 1 });
    // "before" had x.go's finding; "now" finished x.go and didn't find it: fixed.
    expect(week.this.fixed).toBe(1);
    expect(week.this.costUsd).toBeCloseTo(0.5, 10);
    const labels = weekRows(week).map((r) => r.label);
    expect(labels).toContain("Dismissed");
    expect(labels).not.toContain("Feedback given");
  });

  it("lists who dismissed what, and why, newest first", () => {
    const list = disagreements(runs);
    expect(list.map((d) => [d.finding.id, d.dismissed?.by, d.dismissed?.reason])).toEqual([
      ["b", "Jo", "not a bug"],
    ]);
  });

  it("flags a repository people push back on", () => {
    const noise = repositoryNoise(runs, NOW);
    expect(noise).toMatchObject({ onGitHub: 4, pushback: 1, noisy: true });
    expect(noise.share).toBeCloseTo(0.25, 10);
  });

  it("exports the week as Markdown and CSV, and who/when/why in the findings CSV", () => {
    const week = weekOverWeek(runs, {}, NOW);
    const md = weeklySummaryMarkdown({
      workspace: "Acme",
      week,
      top: disagreements(runs),
      names: { "repo-1": "o/r" },
    });
    expect(md).toContain("# Ditto Review: Acme, 2026-01-08 to 2026-01-15 (UTC)");
    expect(md).toContain("| Dismissed | 1 | 0 | +1 |");
    // Round 13 (intended change, flow D5): user text is an inert code span.
    expect(md).toContain("dismissed by `Jo` (`not a bug`)");
    const csv = weeklySummaryCsv(week).split("\n");
    // Round 13 (intended change, copy D18): rolling windows, named as such.
    expect(csv[0]).toBe("figure,last_7_days,previous_7_days,change");
    expect(csv).toContain('"Reviews run",1,1,0');
    const findings = findingsCsv(
      findingsView(runs, NOW, { days: null, minSeverity: "low", state: "dismissed" }),
      {},
    );
    expect(findings.split("\n")[0]).toContain("dismissed_by,dismissed_utc,dismiss_reason");
    expect(findings).toContain('"Jo"');
    expect(findings).toContain('"not a bug"');
  });
});

describe("round 12 code H1 again: fail closed on unknown statuses", () => {
  it("never counts a future status as posted in the week either", () => {
    const r = run({ result: { findings: [f({ status: "posted_later_maybe" })] } as never });
    expect(normalizeFinding(f({ status: "posted_later_maybe" }) as never, 0).status).toBe(
      "withheld",
    );
    expect(weekOverWeek([r], {}, NOW).this.onGitHub).toBe(0);
  });
});
