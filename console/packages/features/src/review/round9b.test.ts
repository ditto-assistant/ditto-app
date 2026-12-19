import { describe, expect, it } from "vitest";
import type { ReviewRun } from "@heyditto/api-client";
import {
  agentPromptFor,
  emptyFindingFilters,
  filterFindings,
  findingsView,
  fixGuidance,
  importClaim,
  inSummaryOnly,
  isUnfinished,
  normalizeFinding,
  partialFix,
  previousWindow,
  reviewKpis,
  spendWindow,
  teammateBrief,
  whatChanged,
  withheldExplanation,
  withoutFence,
} from "./model";

const finding = (id: string, overrides: Record<string, unknown> = {}) =>
  normalizeFinding(
    {
      id,
      path: `${id}.go`,
      line: 10,
      startLine: 8,
      severity: "high",
      title: `Title ${id}`,
      body: "Body.",
      status: "posted",
      issueKey: `key_${id}`,
      confidence: 90,
      ...overrides,
    } as never,
    0,
  );

describe("round 9 triage: what changed between reviews (by marker)", () => {
  it("sorts findings into still open, new, not found, fix committed", () => {
    const earlier = [finding("a"), finding("b"), finding("c"), finding("d"), finding("gone")];
    const current = [
      // same marker, new id: still the same issue
      finding("a2", { issueKey: "key_a", path: "a.go" }),
      finding("d2", { issueKey: "key_d", path: "d.go", status: "duplicate" }),
      // on the PR from a review older than the compared one: not "new"
      finding("old2", { issueKey: "key_old", status: "duplicate" }),
      finding("new"),
    ];
    // A full review that finished every file (coverage.completed).
    const changed = whatChanged(current, earlier, new Set(["b", "c"]), {
      coverage: { coverage: { selected: [], completed: ["gone.go"], failed: [], waived: [] } },
    } as never);
    // Found again (any status, on the PR or not): still open, tagged. A
    // duplicate of an issue the compared review didn't have is new here.
    expect(changed.stillOpen.map((c) => [c.before?.id, c.tag])).toEqual([
      ["a", "posted"],
      ["d", "on the PR"],
    ]);
    expect(changed.added.map((c) => c.finding.id)).toEqual(["old2", "new"]);
    // Autofix committed a fix: never called "resolved by Ditto" (no backend data yet).
    expect(changed.fixCommitted.map((c) => c.finding.id)).toEqual(["b", "c"]);
    expect(changed.notFound.map((c) => c.finding.id)).toEqual(["gone"]);
  });

  it("does not call a finding fixed when an incremental review never re-read its file", () => {
    const earlier = [finding("kept"), finding("reread")];
    const changed = whatChanged([], earlier, new Set(), {
      incrementalFrom: "abc1234",
      coverage: { coverage: { completed: ["reread.go"] } },
    } as never);
    expect(changed.notFound.map((c) => c.finding.id)).toEqual(["reread"]);
    expect(changed.notRechecked.map((c) => c.finding.id)).toEqual(["kept"]);
  });
});

describe("round 9 triage: findings filters", () => {
  const list = [
    finding("a"),
    finding("b", { severity: "low" }),
    finding("c", { status: "withheld" }),
  ];
  it("hides fixed findings, or shows only them", () => {
    const fixed = new Set(["a"]);
    const ids = (fixedMode: "" | "hide" | "only") =>
      filterFindings(list, { ...emptyFindingFilters(), fixed: fixedMode }, fixed).map((f) => f.id);
    expect(ids("hide")).toEqual(["b", "c"]);
    expect(ids("only")).toEqual(["a"]);
    expect(ids("")).toEqual(["a", "b", "c"]);
  });

  it("counts each facet under the other active filters", () => {
    const filters = {
      ...emptyFindingFilters(),
      severities: ["high" as const],
      statuses: ["posted" as const],
    };
    // The status facet ignores the status filter, keeps the severity one.
    expect(filterFindings(list, filters, new Set(), "status").map((f) => f.id)).toEqual(["a", "c"]);
    expect(filterFindings(list, filters, new Set(), "severity").map((f) => f.id)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("round 9 triage: fixes that are partial, missing or unverified", () => {
  it("labels a file-level import fix whose finding also needs its call sites", () => {
    const f = finding("imp", {
      anchor: "file",
      suggestion: 'import { readScroll, saveScroll } from "../lib/scroll";',
      agentPrompt:
        "In pat-lee/console-web src/components/Composer.tsx, update the import of saveScrollPosition to saveScroll (renamed in src/lib/scroll.ts by this PR) and every call site in the file.",
    });
    expect(partialFix(f)).toMatch(/every call site in the file\.$/);
    expect(partialFix(finding("whole", { suggestion: "x := 1", agentPrompt: "Set x to 1." }))).toBe(
      "",
    );
  });

  it("gives what to change when there is no suggested code, to the card and the teammate", () => {
    const f = finding("retry", {
      status: "withheld",
      withheldReason: "not_on_changed_line",
      agentPrompt: "Make the 429 path set Retry-After from the limiter's next refill time.",
    });
    expect(fixGuidance(f)).toBe(
      "Make the 429 path set Retry-After from the limiter's next refill time.",
    );
    const brief = teammateBrief(f, {
      repository: "o/r",
      prNumber: 482,
      headSha: "cea676fabc",
      findingUrl: "https://x/run#finding-retry",
      repo: { minConfidence: 70 },
    });
    expect(brief).toContain("What to change: Make the 429 path set Retry-After");
    // In the summary review's Additional findings: on the PR, not "kept off".
    expect(brief).toContain("listed in the summary review, not as an inline comment");
  });

  it("flags a fix that claims an import it does not show", () => {
    const f = finding("xff", {
      suggestion: "ip := strings.TrimSpace(r.RemoteAddr)",
      body: "This file already imports strings.",
    });
    expect(importClaim(f)).toBe(true);
    expect(agentPromptFor(f, "o/r", { prNumber: 1, headSha: "abcdef1" })).toContain(
      "check the imports before applying it",
    );
  });

  it("drops the prose copy of a file-level fix shown labelled elsewhere", () => {
    expect(
      withoutFence(
        "Update the import:\n\n```ts\nimport { a } from './b';\n```",
        "import { a } from './b';",
      ),
    ).toBe("Update the import:");
  });
});

describe("round 9 triage: where a withheld finding still is", () => {
  it("is in the summary when it is off the diff or below severity, above the confidence bar", () => {
    const repo = { minConfidence: 70, postSummary: true };
    expect(
      inSummaryOnly(finding("a", { status: "withheld", withheldReason: "below_severity" }), repo),
    ).toBe(true);
    expect(
      inSummaryOnly(
        finding("b", { status: "withheld", withheldReason: "not_on_changed_line", confidence: 50 }),
        repo,
      ),
    ).toBe(false);
    // Round 12: backend main lists them whatever postSummary says (render.go).
    expect(
      inSummaryOnly(finding("c", { status: "withheld", withheldReason: "below_severity" }), {
        ...repo,
        postSummary: false,
      }),
    ).toBe(true);
    expect(
      withheldExplanation(
        finding("d", { status: "withheld", withheldReason: "not_on_changed_line", confidence: 40 }),
        repo,
      ),
    ).toMatch(/not in the summary review either/);
  });
});

describe("round 9: counting and dedupe", () => {
  const at = "2026-09-20T10:00:00Z";
  const run = (id: string, head: string, createdAt: string, findings: object[]) =>
    ({
      id,
      repositoryId: "r",
      prNumber: 1,
      headSha: head,
      status: "completed",
      error: "",
      reviewUrl: "",
      createdAt,
      result: { findings },
    }) as unknown as ReviewRun;
  const f = (issueKey: string, status = "posted") => ({
    path: "a.go",
    line: 1,
    title: issueKey,
    severity: "high",
    status,
    issueKey,
    body: "b",
  });

  it("counts an issue once per PR at its latest head (triage H4)", () => {
    const runs = [
      run("old", "h1", at, [f("x"), f("y")]),
      // The autofix head: x fixed, y already on the PR.
      run("new", "h2", "2026-09-20T12:00:00Z", [f("y", "duplicate")]),
    ];
    expect(reviewKpis(runs, Date.parse("2026-09-21T00:00:00Z")).posted).toBe(1);
  });

  it("lists an issue once per PR, newest status, with its earlier reviews counted", () => {
    const runs = [
      run("old", "h1", at, [f("y")]),
      run("mid", "h1", "2026-09-20T11:00:00Z", [f("y", "duplicate")]),
      run("new", "h2", "2026-09-20T12:00:00Z", [f("y", "duplicate")]),
    ];
    const view = findingsView(runs, Date.parse("2026-09-21T00:00:00Z"), { days: null });
    expect(view).toHaveLength(1);
    expect(view[0]).toMatchObject({ earlier: 2 });
    expect(view[0]!.run.id).toBe("new");
  });

  it("a partial review that posted findings is not waste; a skipped run is unfinished", () => {
    const budget = "The review reached 90% of its $1.00 budget.";
    expect(isUnfinished({ status: "partial", error: budget, summary: { posted: 1 } })).toBe(false);
    expect(isUnfinished({ status: "partial", error: budget, summary: { posted: 0 } })).toBe(true);
    expect(isUnfinished({ status: "skipped" })).toBe(true);
  });
});

describe("round 9 manager: this month vs last month", () => {
  it("compares a month with the month before, and a rolling range with the days before it", () => {
    const now = Date.parse("2026-01-01T00:10:00Z");
    const month = previousWindow({ kind: "this-month" }, now);
    expect(new Date(month.since).toISOString()).toBe("2025-12-01T00:00:00.000Z");
    expect(new Date(month.until).toISOString()).toBe("2025-12-31T23:59:59.999Z");
    const before = previousWindow({ kind: "last-month" }, now);
    expect(new Date(before.since).toISOString()).toBe("2025-11-01T00:00:00.000Z");
    const week = previousWindow({ kind: "7" }, now);
    expect(week.until).toBe(spendWindow({ kind: "7" }, now).since - 1);
  });
});

describe("round 11 flow H2: withheld, rejected and dismissed findings in What changed", () => {
  it("keeps a withheld re-find apart from open ones, rejected and filtered ones apart, dismissed on its own", () => {
    const earlier = [finding("w"), finding("r"), finding("p"), finding("d")];
    const current = [
      finding("w2", {
        issueKey: "key_w",
        path: "w.go",
        status: "withheld",
        withheldReason: "below_severity",
      }),
      finding("r2", {
        issueKey: "key_r",
        path: "r.go",
        status: "withheld",
        withheldReason: "rejected_by_verifier",
      }),
      finding("p2", {
        issueKey: "key_p",
        path: "p.go",
        status: "withheld",
        withheldReason: "path_filtered",
      }),
      finding("d2", { issueKey: "key_d", path: "d.go", dismissed: true }),
    ];
    // Round 12: below severity at 90% is in the summary only with the run's
    // settings; without them it is "maybe in the summary", kept off, not open.
    const changed = whatChanged(current, earlier);
    expect(changed.stillOpen).toEqual([]);
    expect(changed.stillKeptOff.map((c) => [c.finding.id, c.tag])).toEqual([
      ["w2", "maybe in the summary"],
    ]);
    const withSettings = whatChanged(current, earlier, new Set(), undefined, {
      minConfidence: 70,
      postSummary: true,
    });
    expect(withSettings.stillOpen.map((c) => [c.finding.id, c.tag])).toEqual([
      ["w2", "in the summary"],
    ]);
    expect(changed.notIssues.map((c) => c.finding.id)).toEqual(["r2", "p2"]);
    expect(changed.dismissed.map((c) => c.finding.id)).toEqual(["d2"]);
    expect(changed.notFound).toEqual([]);
  });
});
