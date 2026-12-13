import { describe, expect, it } from "vitest";
import type { ReviewRun, ReviewRunAttempt } from "@heyditto/api-client";
import {
  addingUpUsd,
  attemptList,
  draftFromRepository,
  filterCoverageWarning,
  findingsCsv,
  findingsView,
  healthLine,
  isNetworkError,
  isPriced,
  markerOf,
  memberAgentPrompt,
  normalizeFinding,
  normalizeFindings,
  notPostableReason,
  REJECTED_NOT_POSTABLE,
  repositoryHealth,
  republishEntries,
  resolveConflicts,
  reviewKpis,
  runCounts,
  runLimits,
  runSettings,
  settingsConflicts,
  skippedTests,
  startedByLabel,
  stuckInfo,
  teammateBrief,
  thresholdsLine,
  withheldExplanation,
} from "./model";

const raw = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  path: `src/${id}.go`,
  line: 10,
  severity: "medium",
  title: `Title ${id}`,
  body: "Body.",
  status: "posted",
  issueKey: `key_${id}`,
  confidence: 80,
  verification: { kind: "verified", reason: "" },
  ...overrides,
});
const finding = (id: string, overrides: Record<string, unknown> = {}) =>
  normalizeFinding(raw(id, overrides) as never, 0);

const NOW = Date.parse("2026-09-28T12:00:00Z");
const run = (overrides: Partial<ReviewRun> = {}): ReviewRun =>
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
    ...overrides,
  }) as ReviewRun;

describe("round 10 D1: a run's own settings, never today's", () => {
  it("reads the snapshot, and says nothing when there is none", () => {
    expect(runSettings(run())).toBeNull();
    expect(runSettings(run({ settings: {} }))).toBeNull();
    const snap = run({
      settings: {
        minSeverity: "low",
        minConfidence: 75,
        maxComments: 3,
        maxMinutes: 30,
        budgetCents: 150,
      },
    });
    expect(thresholdsLine(runSettings(snap)!)).toBe(
      // Round 16 (intended): the verdict setting (backend#3118); older snapshots read as off.
      "Low and above · 75% confidence · 3 comments · verdicts off",
    );
    expect(runLimits(snap)).toEqual({ maxMinutes: 30, budgetCents: 150 });
    expect(runLimits(run())).toEqual({ maxMinutes: null, budgetCents: null });
  });

  it("flags a stuck run against its own limit, and only past the longest when unknown", () => {
    const running = (minutes: number) =>
      run({
        status: "running",
        createdAt: new Date(NOW - minutes * 60_000).toISOString(),
        startedAt: new Date(NOW - minutes * 60_000).toISOString(),
      });
    expect(stuckInfo(running(40), 30, NOW)).toMatchObject({ kind: "running", limit: 30 });
    expect(stuckInfo(running(40), null, NOW)).toBeNull();
    expect(stuckInfo(running(50), null, NOW)).toMatchObject({ limit: null });
  });
});

describe("round 10 D2 / round 11 H1: findings already on the PR", () => {
  it("maps only the backend's already_on_pr to on the PR, counted as posted", () => {
    const f = finding("a", {
      status: "already_on_pr",
      withheldReason: "below_severity",
      suggestion: "fix()",
      anchor: "line",
      commentUrl: "https://github.com/o/r/pull/7#discussion_r1",
    });
    expect(f).toMatchObject({ status: "duplicate", alreadyOnPr: true, withheldReason: "" });
    expect(f.commentUrl).toContain("discussion_r1");
    // CONTRACT.md "Findings already on the PR": with posted and suggestions, not a duplicate.
    const counts = runCounts({
      result: {
        findings: [
          raw("a", {
            status: "already_on_pr",
            suggestion: "fix()",
            anchor: "line",
            commentUrl: "u",
          }),
        ] as never,
      },
    } as never);
    expect(counts).toMatchObject({ posted: 1, suggestions: 1, duplicate: 0, withheld: 0 });
    const open = findingsView(
      [
        run({
          result: { findings: [raw("a", { status: "already_on_pr", commentUrl: "u" })] as never },
        }),
      ],
      NOW,
      { days: null, minSeverity: "low", state: "open" },
    );
    expect(open).toHaveLength(1);
  });

  it("never relabels a withheld finding from a marker match alone (main's truth stays)", () => {
    // An earlier review posted a generic-key finding; a different one in the
    // same file, 390 lines away, is withheld now. The backend's same-issue
    // rule is more than a marker, so the console infers nothing.
    const older = run({
      id: "run-0",
      headSha: "aaaaaaa1234567",
      createdAt: new Date(NOW - 7_200_000).toISOString(),
      result: {
        findings: [
          raw("f1", {
            path: "pkg/a.go",
            issueKey: "bug",
            line: 10,
            commentUrl: "https://github.com/c/1",
          }),
        ] as never,
      },
    });
    const newer = run({
      result: {
        findings: [
          raw("f2", {
            path: "pkg/a.go",
            issueKey: "bug",
            line: 400,
            status: "withheld",
            withheldReason: "below_severity",
            canPost: true,
          }),
        ] as never,
      },
    });
    const [f] = normalizeFindings(newer.result);
    expect(f).toMatchObject({
      status: "withheld",
      alreadyOnPr: false,
      canPost: true,
      commentUrl: "",
    });
    // Counted at the PR's latest head, where it is withheld: not posted.
    expect(reviewKpis([older, newer], NOW).posted).toBe(0);
    const held = findingsView([older, newer], NOW, {
      days: null,
      minSeverity: "low",
      state: "held",
    });
    expect(held.map((r) => r.finding.id)).toEqual(["f2"]);
  });
});

describe("round 10 D3: settings saved elsewhere are never overwritten silently", () => {
  const base = draftFromRepository({
    fullName: "o/r",
    endpointId: "e",
    budgetCents: 100,
    maxMinutes: 30,
    pathFilters: ["!docs/**"],
  });
  it("finds only fields both sides changed, to different values", () => {
    const mine = { ...base, budget: "0.7", pathFilters: ["!docs/**", "!vendor/**"] };
    const theirs = {
      ...base,
      budget: "0.6",
      maxMinutes: "45",
      pathFilters: ["!docs/**", "!storybook-static/**"],
    };
    const conflicts = settingsConflicts(base, mine, theirs);
    expect(conflicts.map((c) => c.key).sort()).toEqual(["budget", "pathFilters"]);
    const list = conflicts.find((c) => c.key === "pathFilters")!;
    expect(list.combinable).toBe(true);
    expect(list.mine).toContain("vendor/**");
    expect(list.theirs).toContain("storybook-static/**");
    // Keep both lists; take their budget; their time limit (unconflicted) stays.
    const resolved = resolveConflicts(base, mine, theirs, {
      pathFilters: "both",
      budget: "theirs",
    });
    expect(resolved.pathFilters).toEqual(["!docs/**", "!storybook-static/**", "!vendor/**"]);
    expect(resolved.budget).toBe("0.6");
    expect(resolved.maxMinutes).toBe("45");
    // The same change on both sides is no conflict.
    expect(
      settingsConflicts(base, mine, { ...theirs, budget: "0.7", pathFilters: mine.pathFilters }),
    ).toEqual([]);
  });
});

describe("round 10: posting withheld findings", () => {
  const context = { viewingEarlier: false, stale: false, published: true, available: true };
  it("says why each withheld finding can't be posted, rejection next to its evidence", () => {
    expect(
      notPostableReason(
        finding("a", { status: "withheld", withheldReason: "rejected_by_verifier" }),
        context,
      ),
    ).toBe(REJECTED_NOT_POSTABLE);
    expect(REJECTED_NOT_POSTABLE).toBe(
      "Ditto's verifier rejected this. Posting rejected findings isn't available yet.",
    );
    expect(
      notPostableReason(
        finding("a", { status: "withheld", withheldReason: "below_severity", canPost: true }),
        context,
      ),
    ).toBe("");
    expect(
      notPostableReason(finding("a", { status: "withheld", withheldReason: "below_severity" }), {
        ...context,
        stale: true,
      }),
    ).toMatch(/newer review/);
    expect(
      notPostableReason(finding("a", { status: "withheld", withheldReason: "below_severity" }), {
        ...context,
        available: false,
      }),
    ).toMatch(/isn't available yet/);
    expect(
      notPostableReason(
        finding("d", {
          status: "withheld",
          withheldReason: "below_severity",
          path: "docs/intro.md",
        }),
        context,
      ),
    ).toMatch(/documentation/);
  });

  it("names the ranking rule on a comment-limit withholding", () => {
    expect(
      withheldExplanation(finding("a", { status: "withheld", withheldReason: "comment_limit" }), {
        maxComments: 3,
      }),
    ).toMatch(/ranked by severity, then confidence/);
  });
});

describe("round 10: members and handoffs", () => {
  it("builds a member's agent prompt with no code", () => {
    const f = finding("a", {
      body: "The map is never initialised.\n\n*(code hidden: ask an organization manager, or open the pull request on GitHub)*",
      suggestion: "SECRET_CODE",
      existingCode: "SECRET_BEFORE",
      agentPrompt: "SECRET_PROMPT",
    });
    const prompt = memberAgentPrompt(f, { repository: "o/r", prNumber: 7, headSha: "abcdef1" });
    expect(prompt).toContain("Location: src/a.go:10");
    expect(prompt).toContain("verifier confidence 80%");
    for (const secret of ["SECRET_CODE", "SECRET_BEFORE", "SECRET_PROMPT", "```"])
      expect(prompt).not.toContain(secret);
  });

  it("puts the confidence in the teammate copy", () => {
    expect(
      teammateBrief(finding("a"), {
        repository: "o/r",
        prNumber: 7,
        headSha: "abcdef1",
        findingUrl: "https://x",
      }).split("\n")[0],
    ).toContain("80% confident");
  });

  it("formats who started a review the same way for everyone", () => {
    expect(
      startedByLabel({ requestedBy: { kind: "ditto", name: "Pat Lee" }, trigger: "manual" }),
    ).toBe("Pat Lee (in Ditto)");
    expect(
      startedByLabel({ requestedBy: { kind: "github", login: "pat-lee" }, trigger: "mention" }),
    ).toBe("GitHub user @pat-lee");
  });
});

describe("round 10: admin at a glance", () => {
  it("summarises a repository's health", () => {
    const runs = [
      run({ id: "f", status: "failed" }),
      run({ id: "q", status: "queued", createdAt: new Date(NOW - 20 * 60_000).toISOString() }),
    ];
    const health = repositoryHealth(runs, NOW);
    expect(health).toMatchObject({ failed: 1, queued: 1, stuck: 1 });
    expect(healthLine(health)).toBe("1 failed in the last 7 days · 1 stuck");
    expect(healthLine(repositoryHealth([], NOW))).toBe("");
  });

  it("warns when the path filters exclude what the repository's reviews look at", () => {
    const seen = ["docs/a.md", "docs/b.md", "guide/README.md", "guide/x.md"];
    expect(filterCoverageWarning(["!docs/**", "!**/*.md"], seen)).toMatch(/exclude all 4 files/);
    expect(filterCoverageWarning(["!docs/**"], seen)).toBe("");
    expect(filterCoverageWarning(["!**"], [])).toMatch(/every file/);
  });

  it("exports the findings list, grouped by repository, and filters by one", () => {
    const runs = [
      run({
        id: "r1",
        repositoryId: "b",
        result: { findings: [raw("x", { severity: "high" })] as never },
      }),
      run({
        id: "r2",
        repositoryId: "a",
        prNumber: 8,
        result: { findings: [raw("y", { severity: "high" })] as never },
      }),
    ];
    const rows = findingsView(runs, NOW, { days: null, minSeverity: "low" });
    const csv = findingsCsv(rows, { a: "o/alpha", b: "o/beta" }, true).trim().split("\n");
    expect(csv[0]).toBe(
      "repository,pull_request,head,severity,confidence,status,title,path,lines,comment_url,reviewed_utc,dismissed_by,dismissed_utc,dismiss_reason",
    );
    expect(csv[1]).toMatch(/^"o\/alpha"/);
    expect(
      findingsView(runs, NOW, { days: null, minSeverity: "low", repositoryId: "b" }),
    ).toHaveLength(1);
    const held = findingsView(
      [
        run({
          result: {
            findings: [
              raw("h", { status: "withheld", withheldReason: "below_severity" }),
              raw("p"),
            ] as never,
          },
        }),
      ],
      NOW,
      { days: null, minSeverity: "low", state: "held" },
    );
    expect(held.map((r) => r.finding.id)).toEqual(["h"]);
  });

  it("does not restore fixed totals when CI becomes unreadable", () => {
    for (const state of ["ci_repair_proposed", "ci_unavailable", "ci_green"] as const) {
      const changed = run({
        result: { findings: [raw("fix")] as never },
        autofix: {
          state,
          failedCheck: "TestAllow",
          commits: [
            {
              sha: "c1",
              findings: ["fix"],
              reason: "Apply the reviewed fix",
              url: "https://github.com/o/r/commit/c1",
            },
            {
              sha: "c2",
              findings: [],
              reason: "Repair TestAllow",
              url: "https://github.com/o/r/pull/9",
            },
          ],
        },
      });
      const confirmed = state === "ci_green";
      const kpis = reviewKpis([changed], NOW);
      expect(kpis.fixesApplied, state).toBe(Number(confirmed));
      expect(kpis.fixed, state).toBe(Number(confirmed));
      expect(
        findingsView([changed], NOW, { days: 7, minSeverity: "low", state: "fixed" }),
        state,
      ).toHaveLength(Number(confirmed));
      expect(
        findingsView([changed], NOW, { days: 7, minSeverity: "low", state: "open" }),
        state,
      ).toHaveLength(Number(!confirmed));
    }
  });

  it("counts fixes from every recent head, in findings", () => {
    const fixed = run({
      id: "old",
      headSha: "1111111",
      createdAt: new Date(NOW - 7_200_000).toISOString(),
      autofix: { state: "ci_green", commits: [{ sha: "c1", findings: 3 }] } as never,
    });
    const latest = run({ id: "new", headSha: "2222222" });
    expect(reviewKpis([fixed, latest], NOW).fixesApplied).toBe(3);
  });

  it("says how many findings on GitHub were fixed or dismissed since (round 12 truth probe)", () => {
    // The "Findings on GitHub" tile counts a comment that is still there,
    // fixed or dismissed since included; the list's "Open on GitHub" view
    // leaves those two out. The tile's parts match the list's views.
    const runs = [
      run({
        result: {
          findings: [
            raw("open"),
            raw("fix"),
            raw("gone", { dismissed: true, dismissedBy: { name: "Pat" }, dismissedAt: "x" }),
          ] as never,
        },
        autofix: { state: "ci_green", commits: [{ sha: "c1", findings: ["fix"] }] } as never,
      }),
    ];
    const kpis = reviewKpis(runs, NOW);
    const view = (state: "open" | "fixed" | "dismissed") =>
      findingsView(runs, NOW, { days: 7, minSeverity: "low", state }).length;
    expect(kpis.posted).toBe(3);
    expect(kpis.fixed).toBe(1);
    expect(kpis.dismissed).toBe(1);
    expect([view("open"), view("fixed"), view("dismissed")]).toEqual([1, 1, 1]);
    expect(kpis.posted).toBe(view("open") + kpis.fixed! + kpis.dismissed!);
  });
});

describe("round 10: smaller contract pieces", () => {
  it("keeps republish entries out of the attempts, nested by attempt", () => {
    const list = [
      { attempt: 1, status: "failed" },
      { attempt: 2, republishOf: 2, republished: true, status: "failed" },
    ] as ReviewRunAttempt[];
    expect(attemptList(run(), list).map((a) => a.attempt)).toEqual([1]);
    expect(republishEntries(list)).toHaveLength(1);
  });

  it("treats a model missing from the catalog as unknown, not free", () => {
    expect(isPriced({ ready: false, row: undefined })).toBeUndefined();
    expect(isPriced({ ready: true, row: undefined })).toBeUndefined();
  });

  it("recognises a request that got no answer", () => {
    expect(isNetworkError(new TypeError("NetworkError when attempting to fetch resource."))).toBe(
      true,
    );
    expect(isNetworkError(Object.assign(new Error("x"), { status: 502 }))).toBe(false);
  });

  it("shows cost parts in the one money format, and says when they don't add up", () => {
    // Round 12 L10: one formatter everywhere (no four-place parts next to
    // two-place headers); the third value says whether the shown parts sum.
    expect(addingUpUsd(0.255, [0.154, 0.101])).toEqual(["$0.26", ["$0.15", "$0.10"], false]);
    expect(addingUpUsd(1.5, [1, 0.5])).toEqual(["$1.50", ["$1.00", "$0.50"], true]);
    expect(addingUpUsd(0.004, [0.003, 0.001])).toEqual(["$0.0040", ["$0.0030", "$0.0010"], true]);
  });

  it("counts the large-PR test skips", () => {
    expect(
      skippedTests({
        skipped: [
          { path: "a_test.go", reason: "large_pr_tests" },
          { path: "b.pb.go", reason: "generated" },
        ],
      }),
    ).toBe(1);
  });

  it("uses the backend marker, else its rule (path + issue key, or path + body)", () => {
    expect(markerOf({ marker: "m1", path: "a", body: "b" } as never)).toBe("m1");
    const byKey = markerOf({ path: "SRC/A.go", issueKey: "Nil_Map", body: "x" } as never);
    expect(byKey).toBe(markerOf({ path: "src/a.go", issueKey: "nil_map", body: "other" } as never));
    expect(markerOf({ path: "a.go", body: "one" } as never)).not.toBe(
      markerOf({ path: "a.go", body: "two" } as never),
    );
  });

  it("normalises a member's defensive fixture: no code keys still renders", () => {
    const [f] = normalizeFindings({ findings: [{ path: "a.go", line: 1, body: "b" }] as never });
    expect(f).toMatchObject({
      suggestion: "",
      existingCode: "",
      agentPrompt: "",
      feedback: null,
      dismissed: null,
    });
  });
});
