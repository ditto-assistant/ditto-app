import { describe, expect, it } from "vitest";
import type { ReviewRun } from "@heyditto/api-client";
import {
  LIFE_LABEL,
  REVIEW_LIST_LIMIT,
  SUMMARY_LIST_CAP,
  STUCK,
  STUCK_LABEL,
  disagreements,
  displayStatus,
  emptyRunFilters,
  facetStatus,
  filterRuns,
  findingLife,
  findingStanding,
  findingsView,
  normalizeFindings,
  postedMarkers,
  publicPreview,
  repositoryNoise,
  reviewKpis,
  runCounts,
  spendLines,
  summaryHeadlineCount,
  usdChange,
  weekOverWeek,
  weekRows,
  whatChanged,
  withheldExplanation,
} from "./model";

/** QA round 13, batch 1 (code audit of 7f0b4b0..5810538). */
const NOW = Date.parse("2026-09-29T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const run = (o: Partial<ReviewRun> = {}): ReviewRun =>
  ({
    id: "run-1",
    repositoryId: "repo-1",
    prNumber: 7,
    headSha: "abcdef1234567",
    status: "completed",
    error: "",
    reviewUrl: "",
    createdAt: new Date(NOW - HOUR).toISOString(),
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
  status: "posted",
  verification: { kind: "verified" },
  ...o,
});

describe("round 13 M1: a summary-only publication is in the PR summary, not inline", () => {
  const result = {
    publishMode: "summary_only",
    findings: [
      raw({
        id: "a",
        issueKey: "a",
        suggestion: "fix()",
        downgraded: true,
        commentUrl: "https://github.com/o/r/pull/7#pullrequestreview-99",
      }),
      // Its link was lost (fillCommentURLs failed): publishMode still says so.
      raw({ id: "b", issueKey: "b", suggestion: "fix()", commentUrl: "" }),
    ],
  };

  it("reads publishMode and the summary link: life, counts, facet, preview, CSV wording", () => {
    const findings = normalizeFindings(result as never);
    expect(findings.map((f) => f.inBody)).toEqual([true, true]);
    expect(findings.map((f) => findingLife(f))).toEqual(["in_body", "in_body"]);
    expect(findings.map((f) => facetStatus(f))).toEqual(["withheld", "withheld"]);
    const counts = runCounts({ result } as never);
    // Reached GitHub (the summary and a follow-up comment), but no inline
    // comment and no one-click suggestion.
    expect(counts).toMatchObject({ posted: 2, inline: 0, fileLevel: 0, inBody: 2, suggestions: 0 });
    const preview = publicPreview(findings, { minConfidence: 70 });
    expect(preview.inline).toHaveLength(0);
    expect(preview.inBody.map((f) => f.id)).toEqual(["a", "b"]);
    expect(LIFE_LABEL.in_body).toContain("in the PR summary");
    expect(findingStanding({ run: run(), finding: findings[0]!, life: "in_body" })).toContain(
      "in the PR summary",
    );
  });

  it("a follow-up comment link, or a downgraded inline fix, is never counted as a suggestion", () => {
    const followUp = normalizeFindings({
      publishMode: "downgraded",
      findings: [
        raw({
          id: "file",
          anchor: "file",
          commentUrl: "https://github.com/o/r/pull/7#issuecomment-5",
        }),
        // Posted inline, but as a plain fenced fix (suggestion anchor refused).
        raw({
          id: "plain",
          suggestion: "fix()",
          downgraded: true,
          commentUrl: "https://github.com/o/r/pull/7#discussion_r3",
        }),
      ],
    } as never);
    expect(followUp.map((f) => findingLife(f))).toEqual(["in_body", "posted"]);
    const counts = runCounts({ result: { findings: [] } } as never, followUp);
    expect(counts).toMatchObject({ posted: 2, inline: 1, fileLevel: 0, inBody: 1, suggestions: 0 });
    const kpis = reviewKpis(
      [
        run({
          result: {
            publishMode: "downgraded",
            findings: [
              raw({
                id: "plain",
                suggestion: "fix()",
                downgraded: true,
                commentUrl: "https://github.com/o/r/pull/7#discussion_r3",
              }),
            ],
          } as never,
        }),
      ],
      NOW,
    );
    expect(kpis.fixesSuggested).toBe(0);
  });

  it("an inline publication is unchanged (the negative control)", () => {
    const findings = normalizeFindings({
      publishMode: "inline",
      findings: [raw({ commentUrl: "https://github.com/o/r/pull/7#discussion_r1" })],
    } as never);
    expect(findingLife(findings[0]!)).toBe("posted");
    expect(facetStatus(findings[0]!)).toBe("posted");
  });
});

describe("round 13 M2: a superseded run never claims GitHub", () => {
  it("What changed tags would-be posts as superseded", () => {
    const current = normalizeFindings({ findings: [raw({ id: "x", issueKey: "k" })] } as never);
    const earlier = normalizeFindings({ findings: [raw({ id: "y", issueKey: "k" })] } as never);
    const live = whatChanged(current, earlier, new Set(), undefined, null);
    expect(live.stillOpen[0]?.tag).toBe("posted");
    const superseded = whatChanged(current, earlier, new Set(), undefined, null, true);
    expect(superseded.stillOpen).toHaveLength(0);
    expect(superseded.stillKeptOff[0]?.tag).toBe("would have been posted (superseded)");
  });

  it("a withheld reason on a superseded run says nothing is on the pull request", () => {
    const [f] = normalizeFindings({
      findings: [
        raw({ status: "withheld", withheldReason: "not_on_changed_line", confidence: 90 }),
      ],
    } as never);
    const settings = { minConfidence: 70, postSummary: true };
    expect(withheldExplanation(f!, settings)).toContain("listed under Additional findings");
    const text = withheldExplanation(f!, settings, true);
    expect(text).not.toContain("listed under Additional findings");
    expect(text).not.toContain("on the pull request, just not");
    expect(text).toContain("superseded before it published");
  });
});

describe("round 13 M3: #3084's publication dismissal survives a later review", () => {
  // #3084's shapes: the dismissal written into the first run's result, and
  // publication's withheld `dismissed` with a `dismissal` link on the second.
  const by = { userId: "uid-pat", name: "Pat Lee" };
  const at = new Date(NOW - 20 * HOUR).toISOString();
  const first = run({
    id: "r1",
    createdAt: new Date(NOW - 30 * HOUR).toISOString(),
    result: {
      findings: [
        raw({
          id: "f1",
          issueKey: "k",
          commentUrl: "https://github.com/o/r/pull/7#discussion_r1",
          dismissed: true,
          dismissedBy: by,
          dismissedAt: at,
          dismissReason: "Not a bug",
        }),
      ],
    } as never,
  });
  const second = run({
    id: "r2",
    headSha: "bbbbbbb",
    createdAt: new Date(NOW - 6 * HOUR).toISOString(),
    result: {
      findings: [
        raw({
          id: "f1",
          issueKey: "k",
          status: "withheld",
          withheldReason: "dismissed",
          dismissal: {
            id: "d1",
            runId: "r1",
            findingId: "f1",
            dismissedBy: by,
            dismissedAt: at,
            reason: "Not a bug",
          },
        }),
      ],
    } as never,
  });

  it("the later row reads as dismissed, by whom and why, in every list view", () => {
    for (const runs of [[first], [first, second]]) {
      const list = disagreements(runs);
      expect(list).toHaveLength(1);
      expect(list[0]!.dismissed).toEqual({ by: "Pat Lee", at, reason: "Not a bug" });
      expect(weekOverWeek(runs, {}, NOW).this.dismissed).toBe(1);
      const rows = findingsView(runs, NOW, { days: 7, minSeverity: "low", state: "dismissed" });
      expect(rows).toHaveLength(1);
      // Its earlier comment is still on GitHub.
      expect(rows[0]!.onGitHub).toBe(true);
      expect(reviewKpis(runs, NOW).dismissed).toBe(1);
      expect(repositoryNoise(runs, NOW).pushback).toBe(1);
    }
  });

  it("without the link (the negative control) the later row would not be dismissed", () => {
    const bare = structuredClone(second);
    delete (bare.result!.findings![0] as { dismissal?: unknown }).dismissal;
    (bare.result!.findings![0] as { withheldReason?: string }).withheldReason = "below_severity";
    expect(disagreements([first, bare])).toHaveLength(0);
  });
});

describe("round 13 M4: the weekly panel says when the list cuts last week short", () => {
  it("100 runs all this week: last week is incomplete and no change is claimed", () => {
    const runs = Array.from({ length: REVIEW_LIST_LIMIT }, (_, i) =>
      // 2.4 hours apart: the oldest is 10 days back, inside last week.
      run({
        id: `r${i}`,
        prNumber: i,
        createdAt: new Date(NOW - (i + 1) * 2.4 * HOUR).toISOString(),
      }),
    );
    const week = weekOverWeek(runs, {}, NOW);
    expect(week.incomplete).toEqual({ this: false, last: true });
    const rows = weekRows(week);
    expect(rows.find((r) => r.label === "Reviews run")!.delta).toBe("incomplete (list limit)");
    expect(rows.every((r) => r.deltaRaw === "")).toBe(true);
    // Under the limit (the negative control): a change is given.
    const few = weekOverWeek(runs.slice(0, 10), {}, NOW);
    expect(few.incomplete).toEqual({ this: false, last: false });
    expect(weekRows(few).find((r) => r.label === "Reviews run")!.delta).not.toContain("incomplete");
    // Its oldest run inside this week: this week is incomplete too.
    const recent = runs.map((r, i) => ({
      ...r,
      createdAt: new Date(NOW - (i + 1) * HOUR).toISOString(),
    }));
    expect(weekOverWeek(recent, {}, NOW).incomplete).toEqual({ this: true, last: true });
  });
});

describe("round 13 L5: What's public follows render.go's caps", () => {
  it("40 over the comment limit and 35 off-diff: 30 named each, the rest counted", () => {
    const findings = normalizeFindings({
      findings: [
        ...Array.from({ length: 40 }, (_, i) =>
          raw({
            id: `c${i}`,
            issueKey: `c${i}`,
            status: "withheld",
            withheldReason: "comment_limit",
          }),
        ),
        ...Array.from({ length: 35 }, (_, i) =>
          raw({
            id: `o${i}`,
            issueKey: `o${i}`,
            status: "withheld",
            withheldReason: "not_on_changed_line",
            severity: i < 5 ? "low" : "high",
            confidence: 90,
          }),
        ),
      ],
    } as never);
    const preview = publicPreview(findings, { minConfidence: 70 });
    expect(SUMMARY_LIST_CAP).toBe(30);
    expect(preview.overLimit).toHaveLength(30);
    expect(preview.overLimitMore).toBe(10);
    expect(preview.additional).toHaveLength(30);
    expect(preview.additionalMore).toBe(5);
    // render.go lists the more severe first: the five Low ones are the ones left out.
    expect(preview.additional.every((f) => f.severity === "high")).toBe(true);
    // The chips agree: a finding past the cap is not "listed in the PR summary".
    const settings = { minConfidence: 70 };
    expect(findingLife(findings.find((f) => f.id === "c35")!, { settings })).toBe("held");
    expect(findingLife(findings.find((f) => f.id === "c5")!, { settings })).toBe("summary");
    expect(findingLife(findings.find((f) => f.id === "o0")!, { settings })).toBe("held");
    expect(findingLife(findings.find((f) => f.id === "o5")!, { settings })).toBe("summary");
    // A threshold that drops findings moves the others up (rank at that threshold).
    const strict = publicPreview(findings.slice(0, 40), { minConfidence: 70 });
    expect(strict.overLimit).toHaveLength(30);
  });
});

describe("round 13 L6: the headline counts what render.go counts", () => {
  const findings = normalizeFindings({
    findings: [
      raw({ id: "p", issueKey: "posted_now_issue" }),
      // A thread from an earlier commit: "already reported", counted.
      raw({ id: "d1", issueKey: "earlier_thread_issue", status: "duplicate", commentUrl: "u1" }),
      // A second finding for the same thread: only in Review details.
      raw({ id: "d2", issueKey: "earlier_thread_issue", status: "duplicate", commentUrl: "u1" }),
      // A thread an earlier review of this same commit opened: not counted.
      raw({ id: "s", issueKey: "same_head_thread_issue", status: "duplicate", commentUrl: "u2" }),
    ],
  } as never);
  it("posted, plus duplicates of an earlier commit's thread nobody claimed first", () => {
    const sameHead = postedMarkers([
      { findings: [raw({ id: "s0", issueKey: "same_head_thread_issue" })] } as never,
    ]);
    expect(summaryHeadlineCount(findings, sameHead)).toBe(2);
    expect(summaryHeadlineCount(findings)).toBe(3);
  });
});

describe("round 13 L7: every weekly failure is dated by when its attempt ended", () => {
  it("a run created 10 days ago that failed 2 days ago counts this week", () => {
    const failed = run({
      status: "failed",
      createdAt: new Date(NOW - 10 * DAY).toISOString(),
      startedAt: new Date(NOW - 2 * DAY - HOUR).toISOString(),
      finishedAt: new Date(NOW - 2 * DAY).toISOString(),
    });
    const week = weekOverWeek([failed], {}, NOW);
    expect(week.this.failures).toBe(1);
    expect(week.last.failures).toBe(0);
  });
});

describe("round 13 L8: money changes are exact, and zero is no change", () => {
  it("usdChange", () => {
    expect(usdChange(0.1 + 0.2, 0.3)).toBe("no change");
    expect(usdChange(1.26, 1.25)).toBe("+$0.01");
    expect(usdChange(0.5, 1.5)).toBe("-$1.00");
  });
});

describe("round 13 flow D5: the weekly Markdown never mentions or links anyone", () => {
  it("dismiss reasons and titles are inert", async () => {
    const { inertCode, inertText, weeklySummaryMarkdown } = await import("./model");
    expect(inertCode("ping @sam-rivera about #123 `x` <!-- y")).toBe(
      "`ping @​sam-rivera about #​123 'x' < !-- y`",
    );
    expect(inertText("**Fix** @alex #12 [x](y)")).toBe("\\*\\*Fix\\*\\* @​alex #​12 \\[x\\](y)");
    const at = new Date(NOW - 2 * HOUR).toISOString();
    const runs = [
      run({
        result: {
          findings: [
            raw({
              id: "d",
              title: "Ping @oncall in #42",
              dismissed: true,
              dismissedBy: { name: "Pat @lead" },
              dismissedAt: at,
              dismissReason: "dup of #123, ask @sam-rivera\n**not** a bug",
            }),
          ],
        } as never,
      }),
    ];
    const md = weeklySummaryMarkdown({
      workspace: "Acme",
      week: weekOverWeek(runs, {}, NOW),
      top: disagreements(runs),
      names: { "repo-1": "o/r" },
    });
    // No bare mention and no bare issue reference anywhere.
    expect(md).not.toMatch(/@(?!​)/);
    expect(md).not.toMatch(/#(?!​)\d/);
    expect(md).toContain("(`dup of #​123, ask @​sam-rivera **not** a bug`)");
  });
});

describe("round 13 evaluator D2: a stricter re-review never hides a comment still on GitHub", () => {
  const first = run({
    id: "r1",
    createdAt: new Date(NOW - 30 * HOUR).toISOString(),
    result: {
      findings: [
        raw({
          id: "a",
          issueKey: "scroll_top_two_writers",
          severity: "high",
          commentUrl: "https://github.com/o/r/pull/7#discussion_r1",
        }),
      ],
    } as never,
  });
  const stricter = run({
    id: "r2",
    headSha: "bbbbbbb",
    createdAt: new Date(NOW - 2 * HOUR).toISOString(),
    result: {
      findings: [
        raw({
          id: "a2",
          issueKey: "scroll_top_two_writers",
          severity: "high",
          status: "withheld",
          withheldReason: "below_confidence",
          confidence: 71,
        }),
      ],
    } as never,
  });
  it("its earlier comment stands: on GitHub in the lists, the KPI and the run's counts", async () => {
    const { earlierCommentMarkers } = await import("./model");
    const rows = findingsView([first, stricter], NOW, {
      days: 7,
      minSeverity: "low",
      state: "open",
    });
    expect(rows.map((r) => [r.finding.id, r.life, r.onGitHub])).toEqual([["a2", "on_pr", true]]);
    expect(reviewKpis([first, stricter], NOW).posted).toBe(1);
    expect(reviewKpis([first, stricter], NOW).criticalHigh).toBe(1);
    const earlier = earlierCommentMarkers([first, stricter], stricter);
    const counts = runCounts(stricter, undefined, null, earlier);
    expect(counts).toMatchObject({ withheld: 0, duplicate: 1 });
    // Negative control: without the earlier review it is not on GitHub.
    expect(
      findingsView([stricter], NOW, { days: 7, minSeverity: "low", state: "open" }),
    ).toHaveLength(0);
  });
  it("a generic key is never matched by marker alone (round 10 D2 stays)", () => {
    const generic = (r: ReviewRun) =>
      ({
        ...r,
        result: {
          findings: r.result!.findings!.map((f) => ({ ...f, issueKey: "bug" })),
        },
      }) as ReviewRun;
    expect(
      findingsView([generic(first), generic(stricter)], NOW, {
        days: 7,
        minSeverity: "low",
        state: "open",
      }),
    ).toHaveLength(0);
  });
});

describe("round 13 evaluator D2: a stricter re-review of the same commit (a new attempt)", () => {
  it("the first attempt's comment stands in the lists and the KPI", async () => {
    const { earlierCommentMarkers } = await import("./model");
    const rerun = run({
      id: "r1",
      attempts: 1,
      result: {
        findings: [
          raw({
            id: "a2",
            issueKey: "store_update_rederives_rows",
            status: "withheld",
            withheldReason: "below_severity",
            severity: "medium",
          }),
        ],
      } as never,
    });
    const attempts = {
      r1: [
        {
          attempt: 1,
          status: "completed",
          result: {
            findings: [
              raw({
                id: "a1",
                issueKey: "store_update_rederives_rows",
                severity: "medium",
                commentUrl: "https://github.com/o/r/pull/7#discussion_r9",
              }),
            ],
          },
        },
      ],
    } as never;
    const open = (a?: never) =>
      findingsView([rerun], NOW, { days: 7, minSeverity: "low", state: "open", attempts: a });
    expect(open(attempts).map((r) => r.life)).toEqual(["on_pr"]);
    expect(reviewKpis([rerun], NOW, 7, attempts).posted).toBe(1);
    expect(earlierCommentMarkers([rerun], rerun, attempts).size).toBe(1);
    // Without the attempt history (the negative control), it would read as not on GitHub.
    expect(open()).toHaveLength(0);
  });
});

/** Round 13 copy H10: one status on every surface, stuck and cancelling included. */
describe("displayStatus: stuck and cancelling everywhere", () => {
  const MIN = 60_000;
  const queuedLong = run({
    id: "q",
    status: "queued",
    createdAt: new Date(NOW - 25 * MIN).toISOString(),
  });
  const queuedNow = run({
    id: "q2",
    status: "queued",
    createdAt: new Date(NOW - 2 * MIN).toISOString(),
  });
  const runningLong = run({
    id: "r",
    status: "running",
    createdAt: new Date(NOW - 90 * MIN).toISOString(),
    startedAt: new Date(NOW - 80 * MIN).toISOString(),
    settings: { maxMinutes: 30 },
  } as Partial<ReviewRun>);
  const runningInTime = run({
    id: "r2",
    status: "running",
    createdAt: new Date(NOW - 20 * MIN).toISOString(),
    startedAt: new Date(NOW - 20 * MIN).toISOString(),
    settings: { maxMinutes: 30 },
  } as Partial<ReviewRun>);
  const cancelling = run({
    id: "c",
    status: "running",
    cancelRequested: true,
    createdAt: new Date(NOW - 90 * MIN).toISOString(),
  } as Partial<ReviewRun>);

  it("names a long queue and an overrun as stuck, and a live cancel as cancelling", () => {
    expect(displayStatus(queuedLong, NOW)).toMatchObject({
      key: "stuck_queued",
      label: STUCK_LABEL.stuck_queued,
    });
    expect(displayStatus(runningLong, NOW)).toMatchObject({
      key: "stuck_running",
      label: STUCK_LABEL.stuck_running,
    });
    expect(displayStatus(cancelling, NOW)).toMatchObject({
      key: "cancelling",
      label: "Cancelling…",
    });
    expect(displayStatus(queuedNow, NOW).key).toBe("queued");
    expect(displayStatus(runningInTime, NOW).key).toBe("running");
    expect(displayStatus(run(), NOW).key).toBe("completed");
  });

  it("the status filter and the spend lines read the same status", () => {
    const runs = [queuedLong, queuedNow, runningLong, runningInTime, cancelling];
    expect(
      filterRuns(runs, { ...emptyRunFilters(), status: STUCK }, {}, NOW).map((r) => r.id),
    ).toEqual(["q", "r"]);
    expect(
      filterRuns(runs, { ...emptyRunFilters(), status: "queued" }, {}, NOW).map((r) => r.id),
    ).toEqual(["q2"]);
    const lines = spendLines(runs, {}, {}, 0, Infinity, NOW);
    const label = (id: string) => lines.find((l) => l.runId === id)?.displayLabel;
    expect(label("q")).toBe(STUCK_LABEL.stuck_queued);
    expect(label("r")).toBe(STUCK_LABEL.stuck_running);
    expect(label("c")).toBe("Cancelling…");
  });
});
