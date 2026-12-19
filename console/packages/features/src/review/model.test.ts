import { describe, expect, it } from "vitest";
import type { ReviewFinding, ReviewRun } from "@heyditto/api-client";
import { parseInline, parseMarkdown } from "./markdown";
import {
  draftValueText,
  skipRulesProblem,
  findingsWindow,
  previousWindow,
  spendRangeFromSearch,
  spendWindow,
  attemptsUsd,
  budgetEstimate,
  reviewBound,
  weekFindings,
  earlierReviewOfHead,
  hasExplanation,
  isUnfinished,
  mailtoUrl,
  retryAdvice,
  retryRequest,
  runCostUsd,
  runLink,
  stuckInfo,
  teammateBrief,
  UNFINISHED,
  unfinishedSpend,
  unreviewedFiles,
  agentPromptFor,
  postsFrom,
  severityForPath,
  buildPatch,
  copyableFix,
  countsLine,
  findingLife,
  fixOffered,
  LIFE_LABEL,
  publicPreview,
  summaryHeadline,
  explainPath,
  parsePullRef,
  runFiltersFromSearch,
  STUCK,
  unresolvedFailures,
  runFiltersToSearch,
  draftFromRepository,
  emptyFindingFilters,
  emptyRunFilters,
  filterFindings,
  filterRuns,
  globMatch,
  inputFromDraft,
  isDraftDirty,
  lineDiff,
  normalizeFinding,
  normalizeFindings,
  parseDiffHunk,
  pathIncluded,
  reviewKpis,
  runCounts,
  sortFindings,
  validateDraft,
  withheldExplanation,
  draftWarnings,
  findingStateFromSearch,
  findingStateToSearch,
  globProblem,
  MAX_PR_NUMBER,
  plainText,
  runMatches,
  spendCsv,
  spendLines,
  saveBody,
  changedDraftKeys,
  formatSpendUsd,
  repositoryNames,
  pathProblem,
} from "./model";

describe("normalizeFinding", () => {
  it("reads a v1 row whose verification is a string", () => {
    const f = normalizeFinding(
      {
        path: "pkg/limits/quota.go",
        line: 73,
        body: "Monthly quota resets use local time.\n\nMore detail.",
        verification:
          "Targeted command passed on base 71ab09c and failed on head 03de4f1: go test ./pkg/limits",
      },
      0,
    );
    expect(f.legacy).toBe(true);
    expect(f.verification).toMatchObject({ kind: "reproduced", legacy: true });
    expect(f.verification.evidence).toContain("failed on head");
    expect(f.title).toBe("Monthly quota resets use local time.");
    expect(f).toMatchObject({
      status: "posted",
      startLine: 73,
      confidence: null,
      severity: "medium",
    });
    expect(f.id).toBeTruthy();
  });

  it("defaults anchor to line and reads file-level findings", () => {
    const line = normalizeFinding({ path: "a.go", line: 3, body: "x", severity: "low" }, 0);
    expect(line).toMatchObject({ anchor: "line", suggestionAnchored: null });
    const file = normalizeFinding(
      {
        path: "a.go",
        line: 0,
        body: "x",
        severity: "high",
        anchor: "file",
        suggestionAnchored: false,
      },
      0,
    );
    expect(file).toMatchObject({ anchor: "file", suggestionAnchored: false });
  });

  it("keeps an unreproduced legacy string as unverified evidence", () => {
    const f = normalizeFinding(
      { path: "a.go", line: 1, body: "x", verification: "looked at it" },
      3,
    );
    expect(f.verification.kind).toBe("unverified");
  });

  it("tolerates missing fields and bad ranges", () => {
    const f = normalizeFinding({ path: "a.ts", line: 10, startLine: 40, body: "" }, 1);
    expect(f.startLine).toBe(10);
    expect(f.title).toBe("a.ts:10");
    expect(f.verification.kind).toBe("unverified");
    expect(normalizeFindings(undefined)).toEqual([]);
    expect(normalizeFindings({ findings: null as never })).toEqual([]);
  });

  it("clamps confidence and keeps withheld reasons only on withheld rows", () => {
    const posted = normalizeFinding(
      {
        path: "a",
        line: 1,
        body: "b",
        confidence: 140,
        withheldReason: "comment_limit",
        severity: "high",
        status: "posted",
      },
      0,
    );
    expect(posted.confidence).toBe(100);
    expect(posted.withheldReason).toBe("");
    const withheld = normalizeFinding(
      {
        path: "a",
        line: 1,
        body: "b",
        status: "withheld",
        withheldReason: "below_confidence",
        confidence: 52,
        severity: "low",
      },
      0,
    );
    expect(withheldExplanation(withheld, { minConfidence: 70 })).toBe(
      "The verifier was 52% confident, below this repository's 70% threshold for inline comments.",
    );
  });
});

const finding = (overrides: Record<string, unknown>, i: number) =>
  normalizeFinding(
    // v2 findings always carry a status (round 12: a missing one is withheld).
    {
      path: `f${i}.go`,
      line: i + 1,
      body: "body",
      severity: "medium",
      status: "posted",
      ...overrides,
    },
    i,
  );

describe("finding filters", () => {
  const list = [
    finding({ severity: "critical", category: "security", confidence: 90 }, 0),
    finding(
      { severity: "low", status: "withheld", withheldReason: "below_severity", confidence: 95 },
      1,
    ),
    finding(
      { severity: "high", verification: { kind: "reproduced", reason: "r" }, confidence: 70 },
      2,
    ),
    finding({ severity: "medium", status: "duplicate", title: "Rate header missing" }, 3),
  ];
  it("filters by severity, status, category, reproduced and text", () => {
    const f = emptyFindingFilters();
    expect(filterFindings(list, f)).toHaveLength(4);
    expect(
      filterFindings(list, { ...f, severities: ["critical", "high"] }).map((x) => x.severity),
    ).toEqual(["critical", "high"]);
    expect(filterFindings(list, { ...f, statuses: ["withheld"] })).toHaveLength(1);
    expect(filterFindings(list, { ...f, categories: ["security"] })).toHaveLength(1);
    expect(filterFindings(list, { ...f, reproducedOnly: true })[0]!.severity).toBe("high");
    expect(filterFindings(list, { ...f, query: "rate header" })).toHaveLength(1);
  });
  it("sorts by severity, then by confidence", () => {
    expect(sortFindings(list, "severity").map((x) => x.severity)).toEqual([
      "critical",
      "high",
      "medium",
      "low",
    ]);
    expect(sortFindings(list, "confidence")[0]!.confidence).toBe(95);
    expect(sortFindings(list, "file").map((x) => x.path)).toEqual([
      "f0.go",
      "f1.go",
      "f2.go",
      "f3.go",
    ]);
  });
});

describe("settings draft", () => {
  const repo = {
    id: "r",
    repoId: 1,
    companyId: null,
    lastError: "",
    fullName: "o/r",
    endpointId: "ep",
    enabled: true,
    verify: true,
    reviewDrafts: false,
    instructions: "",
    budgetCents: 150,
    maxMinutes: 30,
  };
  it("fills v2 defaults for a repository saved before v2", () => {
    const draft = draftFromRepository(repo);
    expect(inputFromDraft(draft)).toEqual({
      ...repo,
      id: undefined,
      repoId: undefined,
      companyId: undefined,
      lastError: undefined,
      mode: "suggest",
      trigger: "auto",
      minSeverity: "medium",
      minConfidence: 70,
      maxComments: 15,
      postSummary: true,
      pathFilters: [],
      pathInstructions: [],
      autofixCi: false,
      autofixMaxPushes: 2,
      allowFixCommand: true,
    } as never);
    expect(validateDraft(draft)).toEqual({});
  });
  it("is dirty only when the PUT body would change", () => {
    const initial = draftFromRepository(repo);
    expect(isDraftDirty(initial, { ...initial, budget: "1.50" })).toBe(false);
    expect(isDraftDirty(initial, { ...initial, budget: "2" })).toBe(true);
    expect(isDraftDirty(initial, { ...initial, pathFilters: ["src/** "] })).toBe(true);
    expect(isDraftDirty(initial, { ...initial, mode: "autofix" })).toBe(true);
  });
  it("mirrors the backend limits", () => {
    const d = draftFromRepository(repo);
    expect(validateDraft({ ...d, budget: "0" }).budget).toMatch(/\$0\.01 and \$100/);
    expect(validateDraft({ ...d, budget: "100.01" }).budget).toBeTruthy();
    expect(validateDraft({ ...d, budget: "1.005" }).budget).toBe("Use whole cents.");
    expect(validateDraft({ ...d, maxMinutes: "4" }).maxMinutes).toBeTruthy();
    expect(validateDraft({ ...d, maxMinutes: "45" }).maxMinutes).toBeUndefined();
    expect(validateDraft({ ...d, maxComments: "51" }).maxComments).toBeTruthy();
    expect(validateDraft({ ...d, maxComments: "2.5" }).maxComments).toBeTruthy();
    expect(validateDraft({ ...d, minConfidence: 101 }).minConfidence).toBeTruthy();
    expect(
      validateDraft({ ...d, mode: "autofix", autofixMaxPushes: "6" }).autofixMaxPushes,
    ).toBeTruthy();
    // Hidden while in Suggest mode, so never blocks a save there.
    expect(validateDraft({ ...d, autofixMaxPushes: "6" }).autofixMaxPushes).toBeUndefined();
    expect(validateDraft({ ...d, instructions: "é".repeat(8001) }).instructions).toMatch(
      /16,002 bytes/,
    );
    expect(validateDraft({ ...d, endpointId: "" }).endpointId).toBeTruthy();
  });
  it("checks path filter and instruction rows", () => {
    const d = draftFromRepository(repo);
    const errors = validateDraft({
      ...d,
      pathFilters: ["src/**", "!", "src/**", "a b"],
      pathInstructions: [
        { path: "", instructions: "x" },
        { path: "pkg/**", instructions: " " },
      ],
    });
    expect(errors["pathFilters.0"]).toBeUndefined();
    expect(errors["pathFilters.1"]).toMatch(/Enter a glob/);
    expect(errors["pathFilters.2"]).toMatch(/already listed/);
    expect(errors["pathFilters.3"]).toMatch(/spaces/);
    expect(errors["pathInstructions.0.path"]).toBeTruthy();
    expect(errors["pathInstructions.1.instructions"]).toBeTruthy();
  });
});

describe("path filters", () => {
  it("matches globs and lets excludes win", () => {
    expect(globMatch("pkg/**", "pkg/a/b.go")).toBe(true);
    expect(globMatch("**/*.pb.go", "api/gen/x.pb.go")).toBe(true);
    expect(globMatch("**/*.pb.go", "x.pb.go")).toBe(true);
    expect(globMatch("src/*.ts", "src/a/b.ts")).toBe(false);
    const filters = ["pkg/**", "!**/*.pb.go"];
    expect(pathIncluded("pkg/x.go", filters)).toBe(true);
    expect(pathIncluded("pkg/gen/x.pb.go", filters)).toBe(false);
    expect(pathIncluded("README.md", filters)).toBe(false);
    expect(pathIncluded("README.md", ["!docs/**"])).toBe(true);
    expect(pathIncluded("anything", [])).toBe(true);
  });
});

describe("code views", () => {
  it("numbers a unified hunk from its header", () => {
    const rows = parseDiffHunk("@@ -10,3 +10,4 @@ func X()\n a\n-b\n+c\n+d\n e\n");
    expect(rows.map((r) => [r.kind, r.oldNo, r.newNo])).toEqual([
      ["meta", undefined, undefined],
      ["context", 10, 10],
      ["del", 11, undefined],
      ["add", undefined, 11],
      ["add", undefined, 12],
      ["context", 12, 13],
    ]);
  });
  it("diffs a multi-line suggestion line by line with word emphasis", () => {
    const before = "func Allow() {\n\tb := l.m[k]\n\tif !ok {";
    const after =
      "func Allow() {\n\tl.mu.Lock()\n\tdefer l.mu.Unlock()\n\tb := l.m[k]\n\tif !found {";
    const rows = lineDiff(before, after, 52);
    expect(rows.map((r) => r.kind)).toEqual(["same", "add", "add", "same", "del", "add"]);
    expect(rows[0]).toMatchObject({ oldNo: 52, newNo: 52 });
    expect(rows.at(-1)).toMatchObject({ kind: "add", newNo: 56 });
    expect(rows[4]!.segments?.find((s) => s.changed)?.text).toBe("ok");
    expect(rows[5]!.segments?.find((s) => s.changed)?.text).toBe("found");
  });
  it("treats a suggestion with no original as pure additions", () => {
    expect(lineDiff("", "a\nb\n", 5).map((r) => [r.kind, r.newNo])).toEqual([
      ["add", 5],
      ["add", 6],
    ]);
  });
});

const run = (overrides: Partial<ReviewRun>): ReviewRun => ({
  id: "r",
  repositoryId: "repo",
  prNumber: 1,
  headSha: "abc",
  status: "completed",
  error: "",
  reviewUrl: "",
  createdAt: new Date(Date.parse("2026-09-27T12:00:00Z") - 3600_000).toISOString(),
  result: {},
  ...overrides,
});

describe("runs", () => {
  it("derives counts from the result when the projection is absent", () => {
    const counts = runCounts(
      run({
        result: {
          findings: [
            { path: "a", line: 1, body: "b", severity: "high", suggestion: "x", status: "posted" },
            { path: "a", line: 2, body: "b", severity: "low", status: "withheld" },
          ],
        },
      }),
    );
    expect(counts).toMatchObject({
      posted: 1,
      withheld: 1,
      maxSeverity: "high",
      criticalHigh: 1,
      suggestions: 1,
    });
    expect(
      runCounts(
        run({
          summary: { findings: 3, posted: 2, withheld: 1, maxSeverity: "critical", reproduced: 1 },
        }),
      ),
    ).toMatchObject({ posted: 2, maxSeverity: "critical", criticalHigh: 1 });
  });
  it("sums the last seven days for the KPI strip", () => {
    const now = Date.parse("2026-09-27T12:00:00Z");
    const kpis = reviewKpis(
      [
        run({
          chargedCredits: 500_000_000,
          creditsPerDollar: 1_000_000_000,
          autofix: {
            state: "ci_green",
            commits: [
              { sha: "a", findings: 2, reason: "" },
              { sha: "b", findings: ["x"], reason: "" },
            ],
          },
          result: {
            findings: [
              {
                path: "a",
                line: 1,
                body: "b",
                severity: "critical",
                suggestion: "y",
                status: "posted",
              },
            ],
          },
        }),
        run({ createdAt: "2026-09-01T00:00:00Z", result: { costUsd: 9 } }),
      ],
      now,
    );
    expect(kpis).toEqual({
      reviews: 1,
      dismissed: 0,
      // The commit names no finding ids (a count only), so none reads as fixed.
      fixed: 0,
      posted: 1,
      criticalHigh: 1,
      fixesApplied: 3,
      fixesSuggested: 1,
      spendUsd: 0.5,
    });
  });
  it("filters runs by repository, status, severity, trigger and search", () => {
    const runs = [
      run({
        id: "1",
        prNumber: 482,
        prTitle: "Add rate limiting",
        trigger: "poll",
        summary: { findings: 1, posted: 1, withheld: 0, maxSeverity: "critical", reproduced: 0 },
      }),
      run({
        id: "2",
        prNumber: 1307,
        prTitle: "Virtualize list",
        trigger: "mention",
        repositoryId: "other",
        summary: { findings: 1, posted: 1, withheld: 0, maxSeverity: "medium", reproduced: 0 },
      }),
      run({
        id: "3",
        prNumber: 470,
        status: "failed",
        summary: { findings: 0, posted: 0, withheld: 0, maxSeverity: "", reproduced: 0 },
      }),
      run({ id: "4", prNumber: 12 }),
    ];
    const f = emptyRunFilters();
    const ids = (next: Partial<typeof f>) => filterRuns(runs, { ...f, ...next }).map((r) => r.id);
    expect(ids({})).toEqual(["1", "2", "3", "4"]);
    expect(ids({ repositoryId: "other" })).toEqual(["2"]);
    expect(ids({ status: "failed" })).toEqual(["3"]);
    expect(ids({ severity: "high" })).toEqual(["1"]);
    expect(ids({ severity: "medium" })).toEqual(["1", "2"]);
    expect(ids({ severity: "none" })).toEqual(["3", "4"]);
    // A row without a trigger is a pre-v2 poll.
    expect(ids({ trigger: "poll" })).toEqual(["1", "3", "4"]);
    expect(ids({ query: "#48" })).toEqual(["1"]);
    expect(ids({ query: "virtual" })).toEqual(["2"]);
  });
});

describe("markdown", () => {
  it("parses blocks and inline marks without producing HTML", () => {
    const blocks = parseMarkdown(
      "Uses `l.buckets` **unsafely**.\n\n- one\n- two\n\n```go\nx := 1\n```\n<img src=x onerror=alert(1)>",
    );
    expect(blocks.map((b) => b.type)).toEqual(["p", "ul", "code", "p"]);
    expect(blocks[3]).toEqual({
      type: "p",
      children: [{ type: "text", text: "<img src=x onerror=alert(1)>" }],
    });
  });
  it("keeps snake_case literal and drops unsafe links", () => {
    expect(parseInline("see snake_case_name here")).toEqual([
      { type: "text", text: "see snake_case_name here" },
    ]);
    expect(parseInline("[x](javascript:alert(1))")[0]).toEqual({ type: "text", text: "x" });
    expect(parseInline("[docs](https://x.dev)")[0]).toMatchObject({
      type: "link",
      href: "https://x.dev",
    });
    expect(parseInline("a *b* c").map((n) => n.type)).toEqual(["text", "em", "text"]);
  });
});

describe("round 2: counts, hand-off and references", () => {
  it("never lets the header disagree with the chips", () => {
    const counts = runCounts(
      run({
        summary: { findings: 3, posted: 1, withheld: 2, maxSeverity: "", reproduced: 0 },
        result: {
          findings: [
            // v1: no severity or status; reproduced, so posted (backend main's rule).
            {
              path: "a",
              line: 1,
              body: "b",
              verification: "Targeted command passed on base a and failed on head b",
            },
            { path: "a", line: 2, body: "b", severity: "low", status: "withheld" },
            { path: "a", line: 3, body: "b", severity: "high", status: "duplicate" },
            { path: "b", line: 0, body: "b", severity: "medium", anchor: "file", status: "posted" },
          ],
        },
      }),
    );
    // Derived from findings, not the projection: 1 withheld + 1 duplicate, and
    // the worst posted severity is known even for a v1 row.
    expect(counts).toMatchObject({
      posted: 2,
      withheld: 1,
      duplicate: 1,
      inline: 1,
      fileLevel: 1,
      maxSeverity: "high",
    });
    // Round 13 (intended change, evaluator D5): the run page's words. The
    // withheld finding here can't be summary-listed (no confidence), so it is
    // "not on GitHub".
    expect(countsLine(counts)).toBe("2 posted · 1 not on GitHub · 1 already on the PR");
  });

  it("copies a fix with where it goes, in the file's comment syntax", () => {
    const go = normalizeFinding(
      {
        path: "pkg/a.go",
        line: 5,
        startLine: 4,
        body: "x",
        title: "Lock it",
        severity: "high",
        suggestion: "a\nb\n",
      },
      0,
    );
    expect(copyableFix(go)).toBe("// pkg/a.go:4-5 (replaces these lines) — Lock it\na\nb\n");
    const py = normalizeFinding(
      { path: "x.py", line: 2, body: "x", title: "T", severity: "low", suggestion: "y" },
      0,
    );
    expect(copyableFix(py).startsWith("# x.py:2 ")).toBe(true);
  });

  it("builds a patch git apply accepts, shifting later hunks in the same file", () => {
    const first = normalizeFinding(
      {
        path: "a.go",
        line: 11,
        startLine: 10,
        body: "",
        title: "One",
        severity: "high",
        existingCode: "x\ny",
        suggestion: "x\nz\ny",
      },
      0,
    );
    const second = normalizeFinding(
      {
        path: "a.go",
        line: 20,
        startLine: 20,
        body: "",
        title: "Two",
        severity: "low",
        existingCode: "old",
        suggestion: "new",
      },
      1,
    );
    const noOriginal = normalizeFinding(
      { path: "b.go", line: 1, body: "", severity: "low", suggestion: "q" },
      2,
    );
    // No surrounding lines are known, so the patch says to use --unidiff-zero.
    const patch = buildPatch([second, first, noOriginal], { filename: "fixes.patch" });
    expect(patch.unidiffZero).toBe(true);
    expect(patch.command).toBe("git apply --unidiff-zero fixes.patch");
    expect(patch.text.split("\n").filter((line) => !line.startsWith("#"))).toEqual([
      "diff --git a/a.go b/a.go",
      "--- a/a.go",
      "+++ b/a.go",
      "@@ -10,2 +10,3 @@ One",
      " x",
      "+z",
      " y",
      "@@ -20,1 +21,1 @@ Two",
      "-old",
      "+new",
      "",
    ]);
    expect(patch.text).toContain(
      "# Apply from the repository root: git apply --unidiff-zero fixes.patch",
    );
  });

  it("reads PR numbers, short refs and github links", () => {
    expect(parsePullRef("482")).toEqual({ number: 482 });
    expect(parsePullRef(" #12 ")).toEqual({ number: 12 });
    expect(parsePullRef("acme/api#7")).toEqual({ fullName: "acme/api", number: 7 });
    expect(parsePullRef("https://github.com/acme/api/pull/91/files?x=1")).toEqual({
      fullName: "acme/api",
      number: 91,
    });
    expect(parsePullRef("https://gitlab.com/acme/api/pull/91")).toBeNull();
    expect(parsePullRef("0")).toBeNull();
    expect(parsePullRef("abc")).toBeNull();
  });

  it("explains which path rule decided", () => {
    const filters = ["pkg/**", "cmd/**", "!**/*.pb.go"];
    expect(explainPath("pkg/x.go", filters)).toMatchObject({ included: true, rule: 0 });
    expect(explainPath("pkg/x.pb.go", filters)).toMatchObject({ included: false, rule: 2 });
    expect(explainPath("internal/gen/models_gen.go", filters).reason).toContain(
      "matches none of the include rules (pkg/**, cmd/**)",
    );
    expect(explainPath("a", []).reason).toContain("no filters");
  });

  it("round-trips run filters through the URL and drops junk", () => {
    const filters = { ...emptyRunFilters(), status: "failed", author: "sam", query: "rate" };
    expect(runFiltersToSearch(filters)).toEqual({ status: "failed", author: "sam", q: "rate" });
    expect(runFiltersFromSearch(runFiltersToSearch(filters))).toEqual(filters);
    expect(runFiltersFromSearch({ status: "exploded", severity: "<script>", trigger: 3 })).toEqual(
      emptyRunFilters(),
    );
  });

  it("keeps the Stuck status filter from the URL", () => {
    // The select offered "stuck" but the URL parse dropped it, so choosing
    // Stuck left every row on screen.
    expect(runFiltersFromSearch({ status: STUCK }).status).toBe(STUCK);
  });

  it("lists failed reviews that no later review of the PR replaced", () => {
    const at = (h: number) => new Date(Date.UTC(2026, 0, 10) - h * 3_600_000).toISOString();
    const run = (id: string, prNumber: number, status: ReviewRun["status"], h: number) => ({
      id,
      repositoryId: "r1",
      prNumber,
      status,
      createdAt: at(h),
    });
    const runs = [
      run("retried", 1, "failed", 10),
      run("fixed", 1, "completed", 5),
      run("open", 2, "failed", 3),
      run("before-fix", 3, "completed", 9),
      run("after", 3, "failed", 2),
      run("old", 4, "failed", 24 * 9),
    ];
    const since = Date.UTC(2026, 0, 10) - 7 * 86_400_000;
    expect(unresolvedFailures(runs, since).map((r) => r.id)).toEqual(["open", "after"]);
  });
});

describe("round 3: per-path severity, prompts, filters", () => {
  it("lets the last matching path rule set the threshold", () => {
    const rules = [
      { path: "pkg/**", instructions: "", minSeverity: "high" as const },
      { path: "pkg/billing/**", instructions: "money", minSeverity: "low" as const },
      { path: "docs/**", instructions: "just guidance" },
    ];
    expect(severityForPath("pkg/billing/charge.go", rules, "medium")).toEqual({
      severity: "low",
      rule: 1,
    });
    expect(severityForPath("pkg/api/x.go", rules, "medium")).toEqual({ severity: "high", rule: 0 });
    expect(severityForPath("docs/a.md", rules, "medium")).toEqual({
      severity: "medium",
      rule: null,
    });
    expect(postsFrom("low")).toBe("Low and above");
    expect(postsFrom("critical")).toBe("Critical only");
  });

  it("builds a prompt that stands on its own, and warns when autofix already applied it", () => {
    const f = normalizeFinding(
      { path: "a.go", line: 5, body: "Why.", title: "T", severity: "high", existingCode: "x := 1" },
      0,
    );
    const prompt = agentPromptFor(f, "o/r", { prNumber: 7, headSha: "abcdef123" });
    // Every prompt: the checkout, then what and where, whatever the engine wrote.
    expect(prompt.split("\n")[0]).toBe(
      "Pull request o/r#7 (https://github.com/o/r/pull/7), head commit abcdef1, on the pull request's branch: check it out first (gh pr checkout 7).",
    );
    expect(prompt).toContain("In o/r, pull request #7, at commit abcdef1: a.go (line 5): T");
    expect(prompt).toContain("x := 1");
    expect(agentPromptFor(f, "o/r", { appliedIn: "c0ffee99" })).toMatch(
      /^Already fixed: Ditto autofix applied this in commit c0ffee9\. Verify the fix; do not apply it again\./,
    );
    // An engine-written prompt is kept, with the warning in front.
    const withPrompt = normalizeFinding(
      { path: "a.go", line: 5, body: "Why.", title: "T", severity: "high", agentPrompt: "Do it." },
      0,
    );
    expect(agentPromptFor(withPrompt, "o/r", { appliedIn: "c0ffee99" }).endsWith("Do it.")).toBe(
      true,
    );
  });

  it("filters runs that kept findings off the PR", () => {
    const runs = [
      run({
        id: "a",
        summary: { findings: 2, posted: 1, withheld: 1, maxSeverity: "low", reproduced: 0 },
      }),
      run({
        id: "b",
        summary: { findings: 1, posted: 1, withheld: 0, maxSeverity: "low", reproduced: 0 },
      }),
    ];
    expect(
      filterRuns(runs, { ...emptyRunFilters(), severity: "withheld" }).map((r) => r.id),
    ).toEqual(["a"]);
  });

  it("copies a fix with its PR and commit", () => {
    const f = normalizeFinding(
      { path: "a.ts", line: 3, body: "", title: "T", severity: "low", suggestion: "y" },
      0,
    );
    expect(
      copyableFix(f, { repository: "o/r", prNumber: 9, headSha: "1234567890" }).split("\n")[1],
    ).toBe("// From Ditto Review of o/r#9 at 1234567");
  });
});

describe("asking an admin to retry", () => {
  it("addresses the admins by handle and carries the PR, reason, fix and link", () => {
    const request = retryRequest({
      managers: [
        { name: "Sam Rivera", handle: "sam" },
        { name: "Pat Lee", handle: "" },
      ],
      repository: "omniaura/billing-service",
      prNumber: 54,
      prTitle: "Dunning emails",
      runUrl: "https://developer.heyditto.ai/review/runs/rv-run-b54?company=omni",
      error: "Budget reached.",
      workspace: "Omni Aura",
      suggestion: "raise the budget per run to $2.00",
      settingsUrl: "https://developer.heyditto.ai/review/repositories/r1#review-budget",
    });
    expect(request.subject).toBe("Please retry the Ditto Review of omniaura/billing-service#54");
    expect(request.body.split("\n")).toEqual([
      'Hi @sam Pat Lee, could you retry the Ditto Review of omniaura/billing-service#54 ("Dunning emails")? Only owners and admins of Omni Aura can.',
      "",
      "Why it failed: Budget reached.",
      "Suggested fix: raise the budget per run to $2.00 before retrying (https://developer.heyditto.ai/review/repositories/r1#review-budget), or it will likely stop the same way.",
      "Run: https://developer.heyditto.ai/review/runs/rv-run-b54?company=omni",
    ]);
    expect(mailtoUrl(["sam@omni.test"], request.subject, "a b\nc")).toBe(
      "mailto:sam@omni.test?subject=Please%20retry%20the%20Ditto%20Review%20of%20omniaura%2Fbilling-service%2354&body=a%20b%0Ac",
    );
  });
  it("says what to raise before a retry that would stop the same way", () => {
    expect(
      retryAdvice("The review reached 90% of its $1.00 budget.", { budgetCents: 100 }),
    ).toEqual({
      limit: "budget",
      raised: false,
      suggestion: "raise the budget per run to $2.00",
      text: "Retrying with the same $1.00 budget will likely stop at the same point. Raise the budget per run first (for example to $2.00).",
    });
    expect(retryAdvice("reached its 30 minute limit", { maxMinutes: 30 })?.suggestion).toBe(
      "raise the time limit to 45 minutes",
    );
    expect(retryAdvice("reached its 45 minute limit", { maxMinutes: 45 })?.text).toMatch(
      /\(the maximum\) will likely time out again\. Narrow the review/,
    );
    expect(retryAdvice("GitHub rejected the review: closed")).toBeNull();
    // Compared with the limit the failed attempt ran with, not doubled again.
    const raised = retryAdvice("The review reached 90% of its $1.00 budget.", {
      budgetCents: 200,
    });
    expect(raised?.raised).toBe(true);
    expect(raised?.suggestion).toBe("");
    expect(raised?.text).toBe(
      "This attempt ran with a $1.00 budget. The budget is now $2.00, so a retry has more room.",
    );
    expect(retryAdvice("reached its 30 minute limit", { maxMinutes: 45 })?.raised).toBe(true);
  });
});

describe("round 4: estimates, week findings, attempts", () => {
  it("rejects brace globs, which the engine does not expand", () => {
    const d = draftFromRepository({ fullName: "o/r", endpointId: "e" });
    expect(validateDraft({ ...d, pathFilters: ["internal/{a,b}/**"] })["pathFilters.0"]).toMatch(
      /Braces like \{a,b\} are not supported/,
    );
    expect(
      validateDraft({
        ...d,
        pathInstructions: [{ path: "src/{x,y}/**", instructions: "x" }],
      })["pathInstructions.0.path"],
    ).toMatch(/Braces/);
  });
  it("estimates a review's cost and a budget from history", () => {
    const runs = [
      { status: "completed", result: { inputTokens: 40_000, outputTokens: 2_000 } },
      { status: "completed", result: { inputTokens: 20_000, outputTokens: 2_000 } },
      { status: "failed", result: { inputTokens: 900_000, outputTokens: 9_000 } },
    ] as never[];
    const e = budgetEstimate(runs, { inputPerMillion: 4, outputPerMillion: 20 }, 0.5);
    expect(e).toMatchObject({ basis: "history", samples: 2, input: 30_000, output: 2_000 });
    expect(e.perReviewUsd).toBeCloseTo(0.16);
    expect(e.recommendedUsd).toBe(0.3);
    expect(budgetEstimate([], { inputPerMillion: 1, outputPerMillion: 1 }, 1).basis).toBe(
      "typical",
    );
  });
  it("lists this week's worst findings once per head, held back on request", () => {
    const at = new Date(Date.parse("2026-01-02T00:00:00Z")).toISOString();
    const run = (id: string, findings: unknown[]) =>
      ({
        id,
        repositoryId: "r",
        prNumber: 1,
        headSha: "h",
        status: "completed",
        error: "",
        reviewUrl: "",
        createdAt: at,
        result: { findings },
      }) as never;
    const f = (key: string, severity: string, status = "posted") => ({
      path: "a.go",
      line: 1,
      body: "b",
      title: key,
      issueKey: key,
      severity,
      status,
    });
    const runs = [
      run("a", [f("crit", "critical"), f("med", "medium"), f("held", "high", "withheld")]),
      run("b", [f("crit", "critical")]),
    ];
    const now = Date.parse(at) + 1000;
    expect(weekFindings(runs, now).map((w) => w.finding.title)).toEqual(["crit"]);
    expect(weekFindings(runs, now, { includeHeld: true }).map((w) => w.finding.title)).toEqual([
      "crit",
      "held",
      "med",
    ]);
  });
  it("counts a failed attempt as wasted after its retry finished", () => {
    const now = Date.parse("2026-01-02T01:00:00Z");
    const run = {
      status: "completed",
      error: "",
      createdAt: new Date(now - 60_000).toISOString(),
      chargedCredits: 1_000_000_000,
      creditsPerDollar: 1e9,
      attempts: [{ status: "failed", error: "budget", chargedCredits: 930_000_000 }],
      result: {},
    } as never;
    // The run finished, but its failed first attempt bought nothing: that
    // $0.93 stays wasted (QA round 6), and only it; the $0.07 retry is not.
    expect(unfinishedSpend([run], now - 86_400_000).usd).toBeCloseTo(0.93, 10);
    expect(unfinishedSpend([run], now - 86_400_000).runs).toBe(1);
    expect(
      attemptsUsd(run, [{ status: "failed", error: "budget", chargedCredits: 930_000_000 }]),
    ).toBeCloseTo(0.93);
  });
});

describe("round 3: coherent numbers and explanations", () => {
  const f = (raw: Record<string, unknown>) =>
    normalizeFinding({ path: "src/a.ts", line: 3, body: "", ...raw } as never, 0);
  it("computes the withheld reason from the thresholds a path actually has", () => {
    const low = f({ severity: "low", status: "withheld", withheldReason: "below_severity" });
    expect(withheldExplanation(low, { minSeverity: "medium" })).toBe(
      "Rated Low, below this repository's minimum severity: Medium and above.",
    );
    // The repository posts Low now: never "Low, below the minimum (Low)".
    expect(withheldExplanation(low, { minSeverity: "low" })).toBe(
      "Rated Low, which was below the minimum severity when this review ran. This repository's minimum severity is now Low and above, so a new review would post it.",
    );
    expect(
      withheldExplanation(low, {
        minSeverity: "low",
        pathInstructions: [{ path: "src/**", instructions: "", minSeverity: "high" }],
      }),
    ).toBe("Rated Low, below the minimum for src/** (path instruction 1): High and above.");
    const unsure = f({
      severity: "low",
      confidence: 80,
      status: "withheld",
      withheldReason: "below_confidence",
    });
    expect(withheldExplanation(unsure, { minConfidence: 75 })).toMatch(/threshold is now 75%/);
  });
  it("says a thin finding has no explanation", () => {
    expect(
      hasExplanation({ title: "Week start ignores locale", body: "Week start ignores locale." }),
    ).toBe(false);
    expect(hasExplanation({ title: "A", body: "A because B." })).toBe(true);
  });
  it("never shows an unrecorded charge as $0.00", () => {
    const base = { creditsPerDollar: 1_000_000_000, chargedCredits: 0 };
    expect(runCostUsd({ ...base, result: { inputTokens: 98_400 } })).toBeNull();
    expect(runCostUsd({ ...base, result: {} })).toBe(0);
    expect(runCostUsd({ ...base, chargedCredits: 140_000_000, result: {} })).toBeCloseTo(0.14);
  });
  it("counts a finding once per pull request head across re-reviews", () => {
    const finding = {
      path: "a.ts",
      line: 1,
      body: "x",
      severity: "high",
      status: "posted",
      issueKey: "k",
      suggestion: "y",
    };
    const at = new Date(Date.parse("2026-01-02T00:00:00Z")).toISOString();
    const r = (id: string, headSha: string, status = "posted") =>
      ({
        id,
        repositoryId: "r",
        prNumber: 1,
        headSha,
        status: "completed",
        error: "",
        reviewUrl: "",
        createdAt: at,
        result: { findings: [{ ...finding, status }] },
      }) as never;
    const kpis = reviewKpis(
      [r("a", "h1"), r("b", "h1", "duplicate"), r("c", "h1")],
      Date.parse(at) + 1000,
    );
    expect(kpis.reviews).toBe(3);
    expect(kpis.posted).toBe(1);
    expect(kpis.criticalHigh).toBe(1);
    expect(kpis.fixesSuggested).toBe(1);
    // Round 9 triage H4: a new head (an autofix push) re-finds the same issue,
    // already on the PR: it counts once per pull request, at its latest head.
    expect(reviewKpis([r("a", "h1"), r("d", "h2")], Date.parse(at) + 1000).posted).toBe(1);
    expect(
      earlierReviewOfHead([r("a", "h1")], {
        id: "z",
        repositoryId: "r",
        prNumber: 1,
        headSha: "h1",
      })?.id,
    ).toBe("a");
  });
  it("finds unfinished spend, stuck runs and unreviewed files", () => {
    const now = Date.parse("2026-01-02T01:00:00Z");
    const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
    expect(
      stuckInfo({ status: "running", createdAt: ago(45), startedAt: ago(45) }, 30, now),
    ).toEqual({
      kind: "running",
      minutes: 45,
      limit: 30,
    });
    expect(
      stuckInfo({ status: "running", createdAt: ago(10), startedAt: ago(10) }, 30, now),
    ).toBeNull();
    expect(stuckInfo({ status: "queued", createdAt: ago(16) }, 30, now)?.kind).toBe("queued");
    expect(
      unreviewedFiles({
        coverage: {
          coverage: { selected: ["a", "b", "c"], completed: ["a"], failed: [], waived: ["c"] },
        },
      }),
    ).toEqual(["b"]);
    expect(isUnfinished({ status: "partial", error: "2 of 14 files … $1.00 budget" })).toBe(true);
    expect(isUnfinished({ status: "partial", error: "" })).toBe(false);
    expect(isUnfinished({ status: "cancelled", error: "" })).toBe(true);
    const run = (status: string, usd: number) =>
      ({
        id: `${status}-${usd}`,
        status,
        error: "",
        createdAt: ago(5),
        chargedCredits: usd * 1e9,
        creditsPerDollar: 1e9,
        result: {},
      }) as never;
    expect(
      unfinishedSpend(
        [run("failed", 0.5), run("completed", 1), run("superseded", 0.25)],
        now - 86_400_000,
      ),
    ).toEqual({
      usd: 0.75,
      runs: 2,
    });
    expect(
      filterRuns([run("failed", 1), run("completed", 1)], {
        ...emptyRunFilters(),
        status: UNFINISHED,
      }),
    ).toHaveLength(1);
    expect(runFiltersFromSearch({ status: "unfinished" }).status).toBe("unfinished");
  });
  it("links one finding in the workspace that owns it, and briefs a teammate", () => {
    expect(runLink("https://d.test", "rv 1", "", "f_1.2")).toBe(
      "https://d.test/review/runs/rv%201?company=personal#finding-f_12",
    );
    const finding = f({
      id: "f_1",
      status: "posted",
      title: "Drafts leak",
      body: "Account B reads A's draft.",
      severity: "critical",
      category: "security",
      suggestion: "fix()",
      commentUrl: "https://github.com/o/r/pull/7#discussion_r1",
    });
    const brief = teammateBrief(finding, {
      repository: "o/r",
      prNumber: 7,
      headSha: "abcdef1234",
      findingUrl: "https://d.test/review/runs/x?company=personal#finding-f_1",
    });
    expect(brief).toContain("Critical · Security: Drafts leak");
    expect(brief).toContain("o/r#7 at abcdef1 · src/a.ts:3 · posted on the pull request");
    expect(brief).toContain(
      "Ditto Review (a personal workspace, so only its owner can open it): https://d.test/review/runs/x?company=personal#finding-f_1",
    );
    expect(brief).toContain("GitHub comment: https://github.com/o/r/pull/7#discussion_r1");
    // GitHub first: every teammate with repository access can open it.
    expect(brief.indexOf("GitHub comment:")).toBeLessThan(brief.indexOf("Ditto Review ("));
    expect(
      teammateBrief(finding, {
        repository: "o/r",
        prNumber: 7,
        headSha: "abcdef1234",
        findingUrl: "u",
        workspace: "Omni Aura",
      }),
    ).toContain("Ditto Review (members of Omni Aura): u");
    expect(brief).toContain("Pull request: https://github.com/o/r/pull/7");
  });
  it("builds a patch with three lines of context from the diff hunk", () => {
    const finding = f({
      title: "Finding",
      path: "src/handler.ts",
      line: 21,
      startLine: 21,
      severity: "medium",
      existingCode: "  if (input === undefined) return badRequest();",
      suggestion: '  if (input === undefined || input.trim() === "") return badRequest();',
      diffHunk: [
        "@@ -18,4 +18,5 @@",
        " export function handle(input?: string) {",
        "   const body = parse(input);",
        "   if (!body) return badRequest();",
        "+  if (input === undefined) return badRequest();",
        "   save(input);",
      ].join("\n"),
    });
    const patch = buildPatch([finding], { filename: "h.patch" });
    expect(patch.unidiffZero).toBe(false);
    expect(patch.command).toBe("git apply h.patch");
    expect(patch.text.split("\n").filter((line) => !line.startsWith("#"))).toEqual([
      "diff --git a/src/handler.ts b/src/handler.ts",
      "--- a/src/handler.ts",
      "+++ b/src/handler.ts",
      "@@ -18,5 +18,5 @@ Finding",
      " export function handle(input?: string) {",
      "   const body = parse(input);",
      "   if (!body) return badRequest();",
      "-  if (input === undefined) return badRequest();",
      '+  if (input === undefined || input.trim() === "") return badRequest();',
      "   save(input);",
      "",
    ]);
  });
});

describe("QA round 6", () => {
  const at = (minutes: number) =>
    new Date(Date.parse("2026-09-27T12:00:00Z") - minutes * 60_000).toISOString();
  it("counts every unfinished attempt as wasted, and the lines add up to the cent", () => {
    // Attempt 1 failed at $0.97; the retry finished for $0.03: $1.00 on the run.
    const retried = run({
      id: "a",
      prNumber: 7,
      status: "completed",
      createdAt: at(30),
      chargedCredits: 1_000_000_000,
      creditsPerDollar: 1e9,
      attempts: 1,
    });
    const failed = run({
      id: "b",
      prNumber: 8,
      status: "failed",
      error: "The review reached 90% of its $1.00 budget.",
      createdAt: at(20),
      chargedCredits: 130_000_000,
      creditsPerDollar: 1e9,
    });
    const attempts = {
      a: [{ attempt: 1, status: "failed", error: "timeout", chargedCredits: 970_000_000 }],
    };
    const since = Date.parse(at(60));
    const wasted = unfinishedSpend([retried, failed], since, attempts);
    expect(wasted.usd).toBeCloseTo(0.97 + 0.13, 10);
    expect(wasted.runs).toBe(2);
    const lines = spendLines([retried, failed], { repo: "o/api" }, attempts, since);
    expect(lines.map((l) => [l.prNumber, l.attempt, l.wasted, l.costUsd])).toEqual([
      [7, 1, true, 0.97],
      [7, 2, false, expect.closeTo(0.03, 10)],
      [8, 1, true, 0.13],
    ]);
    const csv = spendCsv(lines, "last 7 days").trim().split("\n");
    expect(csv[0]).toBe(
      "billed_utc,date_approximate,repository,pr,head,attempt,trigger,started_by,cancelled_by,status,cost_usd,wasted,review_model,review_input_tokens,review_output_tokens,review_cost_usd,verify_model,verify_input_tokens,verify_output_tokens,verify_cost_usd,total_input_tokens_all_models,total_output_tokens_all_models",
    );
    expect(csv).toHaveLength(6);
    // The UI's trigger labels, not the API's (poll → Push).
    expect(csv[1]).toContain(',"Push",');
    // Summed exactly, at the rows' precision: 0.97 + 0.03 + 0.13 = $1.13.
    // Round 13 (intended change): a head column after pr, one more empty cell.
    expect(csv.at(-2)).toBe('"Total, last 7 days",,,,,,,,,,1.130000,,,,,,,,,,,');
    expect(csv.at(-1)).toBe('"Did not finish, last 7 days",,,,,,,,,,1.100000,,,,,,,,,,,');
    // The backend sent no model or tokens for these attempts: "—", not "" or 0.
    expect(csv[1]).toContain(',"—",—,—,');
    // A window that ends before the run leaves it out.
    expect(spendLines([retried], {}, attempts, since, Date.parse(at(40)))).toEqual([]);
  });

  it("matches repo#N, owner/repo#N, title, author and commit prefix", () => {
    const r = {
      prNumber: 1307,
      prTitle: "Virtualize the run list",
      prAuthor: "sam",
      headSha: "9f3c2ab1",
    };
    const hit = (q: string, name = "omniaura/console-web") => runMatches(r, name, q);
    expect(hit("console-web#1307")).toBe(true);
    expect(hit("omniaura/console-web#1307")).toBe(true);
    expect(hit("other/console-web#1307")).toBe(false);
    expect(hit("console-web#130")).toBe(false);
    expect(hit("#130")).toBe(true);
    expect(hit("1307")).toBe(true);
    expect(hit("virtualize list")).toBe(true);
    expect(hit("@sam")).toBe(true);
    expect(hit("9f3c")).toBe(true);
    expect(hit("9f3d")).toBe(false);
    expect(hit("console-web")).toBe(true);
    // The overview and the cross-workspace hint share it through filterRuns.
    const runs = [run({ id: "x", repositoryId: "cw", prNumber: 1307, prTitle: r.prTitle })];
    expect(
      filterRuns(
        runs,
        { ...emptyRunFilters(), query: "console-web#1307" },
        { cw: "omniaura/console-web" },
      ),
    ).toHaveLength(1);
    expect(filterRuns(runs, { ...emptyRunFilters(), query: "console-web#1307" })).toHaveLength(0);
  });

  it("rejects PR numbers GitHub cannot have", () => {
    expect(parsePullRef(String(MAX_PR_NUMBER))).toEqual({ number: MAX_PR_NUMBER });
    expect(parsePullRef(String(MAX_PR_NUMBER + 1))).toBeNull();
    expect(parsePullRef("9007199254740993")).toBeNull();
    expect(parsePullRef("o/r#99999999999")).toBeNull();
    expect(parsePullRef("0")).toBeNull();
  });

  it("explains globs the engine cannot match, and rules that never apply", () => {
    expect(globProblem("src/[ab].ts")).toMatch(/Character classes/);
    expect(globProblem("/src/**")).toMatch(/leading \//);
    expect(globProblem("src/../secrets/**")).toMatch(/\.\. segment/);
    expect(globProblem("src/{a,b}.ts")).toMatch(/Braces/);
    expect(globProblem("pkg/**/*.go")).toBeNull();
    const draft = {
      ...draftFromRepository({}),
      pathFilters: ["!vendor/**"],
      pathInstructions: [
        { path: "vendor/**", instructions: "Check licences." },
        { path: "pkg/**", instructions: "Scope queries." },
      ],
    };
    const warnings = draftWarnings(draft);
    expect(warnings["pathInstructions.0.path"]).toMatch(
      /^This rule never applies: vendor\/\*\* is not reviewed/,
    );
    expect(warnings["pathInstructions.1.path"]).toBeUndefined();
    expect(validateDraft({ ...draft, pathFilters: ["/abs/**"] })["pathFilters.0"]).toMatch(
      /relative to the repository root/,
    );
    expect(draftWarnings({ ...draft, minConfidence: 0 }).minConfidence).toMatch(/every finding/);
  });

  it("keeps findings filters in the URL", () => {
    const filters = {
      ...emptyFindingFilters(),
      severities: ["high" as const],
      statuses: ["duplicate" as const],
      query: "race",
    };
    const search = new URLSearchParams(findingStateToSearch(filters, "file")).toString();
    expect(findingStateFromSearch(`?${search}`)).toEqual({ filters, sort: "file" });
    expect(findingStateFromSearch("?fsev=bogus&fsort=nope")).toEqual({
      filters: emptyFindingFilters(),
      sort: "severity",
    });
  });

  it("shares a finding as plain text", () => {
    expect(
      plainText(
        "Uses `l.buckets` **unsafely**; see [the docs](https://x.dev).\n```go\nx := 1\n```",
      ),
    ).toBe("Uses l.buckets unsafely; see the docs (https://x.dev).\n    x := 1");
    const f = normalizeFinding(
      {
        path: "a.go",
        line: 3,
        body: "Reads `n` **twice**.",
        suggestion: "x := 1\n",
        severity: "high",
      } as never,
      0,
    );
    const text = teammateBrief(f, {
      repository: "o/r",
      prNumber: 4,
      headSha: "abcdef0",
      findingUrl: "https://c/x",
      plain: true,
    });
    expect(text).not.toMatch(/[`*]/);
    expect(text).toContain("    x := 1");
  });

  it("suggests the settings page's recommended budget after a budget stop", () => {
    const stop = "The review reached 90% of its $1.00 budget.";
    expect(retryAdvice(stop, { budgetCents: 100 }, 1.45)?.suggestion).toBe(
      "raise the budget per run to $1.45",
    );
    // Without a price there is no recommendation: double it, as before.
    expect(retryAdvice(stop, { budgetCents: 100 })?.suggestion).toBe(
      "raise the budget per run to $2.00",
    );
  });

  it("estimates from what reviews on this model were billed", () => {
    const billed = [0.2, 0.4].map((usd, i) =>
      run({
        id: `b${i}`,
        chargedCredits: usd * 1e9,
        creditsPerDollar: 1e9,
        result: { inputTokens: 10, outputTokens: 1, models: { review: "m" } },
      }),
    );
    const prices = { inputPerMillion: 1, outputPerMillion: 1 };
    const actual = budgetEstimate(billed, prices, 1, "m");
    expect(actual.basis).toBe("actual");
    expect(actual.perReviewUsd).toBeCloseTo(0.3, 10);
    expect(budgetEstimate(billed, prices, 1, "other").basis).toBe("history");
  });
});

describe("QA round 7", () => {
  const at = (iso: string) => iso;
  it("dates spend per attempt: a January retry leaves December's attempt in December", () => {
    const run54 = run({
      id: "b54",
      prNumber: 54,
      status: "completed",
      createdAt: at("2026-01-01T00:00:00Z"),
      startedAt: at("2026-01-01T00:00:06Z"),
      finishedAt: at("2026-01-01T00:00:30Z"),
      chargedCredits: 1_871_400_000,
      creditsPerDollar: 1e9,
      attempts: 1,
      result: {
        models: { review: "anthropic/claude-sonnet-5", verify: "openai/gpt-6-luna" },
        inputTokens: 441_000,
        outputTokens: 8_100,
        usage: {
          review: { inputTokens: 430_000, outputTokens: 7_500, costUsd: 0.935 },
          verify: { inputTokens: 11_000, outputTokens: 600, costUsd: 0.0014 },
        },
      },
    });
    const attempts = {
      b54: [
        {
          attempt: 1,
          status: "failed",
          error: "The review reached 90% of its $1.00 budget.",
          startedAt: "2025-12-29T21:52:00Z",
          finishedAt: "2025-12-29T22:00:00Z",
          chargedCredits: 935_000_000,
          models: { review: "anthropic/claude-sonnet-5" },
          inputTokens: 430_000,
          outputTokens: 7_500,
        },
      ],
    };
    const december = spendLines(
      [run54],
      { repo: "omniaura/billing-service" },
      attempts,
      Date.parse("2025-12-01T00:00:00Z"),
      Date.parse("2025-12-31T23:59:59Z"),
    );
    expect(december.map((l) => [l.attempt, l.costUsd, l.wasted, l.model, l.inputTokens])).toEqual([
      [1, 0.935, true, "anthropic/claude-sonnet-5", 430_000],
    ]);
    const january = spendLines([run54], {}, attempts, Date.parse("2026-01-01T00:00:00Z"));
    expect(january.map((l) => [l.attempt, l.costUsd.toFixed(4), l.wasted])).toEqual([
      [2, "0.9364", false],
    ]);
    expect(january[0]!.verifyCostUsd).toBe(0.0014);
    // Before the attempt history loads, the whole charge sits at the run's
    // creation (its first attempt), never at the latest start.
    const loading = spendLines([{ ...run54, createdAt: "2025-12-29T21:52:00Z" }], {}, {}, 0);
    expect(loading).toHaveLength(1);
    expect(loading[0]!.unsplit).toBe(true);
    expect(loading[0]!.date).toBe("2025-12-29T21:52:00Z");
  });

  it("names removed repositories, and matches their reviews after a re-add", () => {
    const names = repositoryNames({
      repositories: [{ id: "new", fullName: "pat-lee/router-api" }],
      removedRepositories: [{ id: "old", fullName: "pat-lee/router-api" }],
    });
    expect(names).toEqual({ new: "pat-lee/router-api", old: "pat-lee/router-api (removed)" });
    const earlier = run({ id: "e", repositoryId: "old", prNumber: 482, headSha: "cea676f" });
    expect(
      earlierReviewOfHead(
        [earlier],
        { repositoryId: "new", prNumber: 482, headSha: "cea676f" },
        names,
      )?.id,
    ).toBe("e");
    expect(
      earlierReviewOfHead([earlier], { repositoryId: "new", prNumber: 482, headSha: "cea676f" }),
    ).toBeUndefined();
    expect(formatSpendUsd(0.9636)).toBe("$0.96");
    expect(formatSpendUsd(12.345)).toBe("$12.35");
  });

  it("warns when a later rule overrides a path's minimum, and refuses paths outside the repo", () => {
    const draft = {
      ...draftFromRepository({}),
      pathInstructions: [
        { path: "internal/auth/**", instructions: "Security.", minSeverity: "low" as const },
        { path: "internal/**", instructions: "", minSeverity: "critical" as const },
      ],
    };
    expect(draftWarnings(draft)["pathInstructions.0.path"]).toMatch(
      /^Instruction 2 \(internal\/\*\*\) comes later and also matches internal\/auth\/\*\*, so its minimum \(Critical only\) wins there/,
    );
    const reordered = { ...draft, pathInstructions: [...draft.pathInstructions].reverse() };
    expect(draftWarnings(reordered)["pathInstructions.1.path"]).toBeUndefined();
    expect(pathProblem("../../etc/passwd")).toMatch(/leaves the repository/);
    expect(pathProblem("/etc/passwd")).toMatch(/leading \//);
    expect(pathProblem("internal/a.go")).toBeNull();
  });

  it("gives the agent Ditto's reasoning, and finds a finding by path:line", () => {
    const f = normalizeFinding(
      {
        path: "internal/proration/seats.go",
        line: 68,
        body: "Charges instead of credits.",
        agentPrompt: "Keep the sign.",
        verification: {
          kind: "verified",
          reason: "prorateSeats (seats.go:38) returns a negative amount.",
        },
      } as never,
      0,
    );
    expect(agentPromptFor(f)).toBe(
      "Charges instead of credits. (Medium): internal/proration/seats.go, line 68.\n\nKeep the sign.\n\nWhy Ditto flagged it: prorateSeats (seats.go:38) returns a negative amount.",
    );
    expect(filterFindings([f], { ...emptyFindingFilters(), query: "seats.go:68" })).toHaveLength(1);
  });
});

describe("resolve-on-fix setting", () => {
  it("treats an absent field as on, and sends it only when it changed", () => {
    const absent = draftFromRepository({ fullName: "o/r", endpointId: "ep" });
    expect(absent.resolveFixedThreads).toBeUndefined();
    // Unchanged (absent → shown on): not sent, so a backend without it is not surprised.
    expect(inputFromDraft(absent, absent)).not.toHaveProperty("resolveFixedThreads");
    const off = { ...absent, resolveFixedThreads: false };
    expect(isDraftDirty(absent, off)).toBe(true);
    expect(inputFromDraft(off, absent)).toMatchObject({ resolveFixedThreads: false });
    // Turned back on: same as the saved (default) value, nothing to send.
    const on = { ...absent, resolveFixedThreads: true };
    expect(isDraftDirty(absent, on)).toBe(false);
    expect(inputFromDraft(on, absent)).not.toHaveProperty("resolveFixedThreads");
    // Without the saved settings (pause, add), never sent.
    expect(inputFromDraft(off)).not.toHaveProperty("resolveFixedThreads");
    const saved = draftFromRepository({ fullName: "o/r", resolveFixedThreads: false });
    expect(saved.resolveFixedThreads).toBe(false);
  });
});

describe("round 8 audit", () => {
  const iso = (hour: number) => new Date(Date.UTC(2026, 8, 20, hour)).toISOString();
  it("keeps attempts past the five the backend itemizes as unitemized waste (M3)", () => {
    // 7 failed attempts and a completed 8th, $1 each: the backend keeps the
    // last five, and chargedCredits sums all eight.
    const itemized = [3, 4, 5, 6, 7].map((n) => ({
      attempt: n,
      status: "failed",
      error: "timed out",
      startedAt: iso(n),
      finishedAt: iso(n),
      chargedCredits: 1e9,
    }));
    const eighth = run({
      id: "r8",
      status: "completed",
      createdAt: iso(8),
      startedAt: iso(8),
      finishedAt: iso(8),
      chargedCredits: 8e9,
      creditsPerDollar: 1e9,
      attempts: 7,
      result: { costUsd: 1, inputTokens: 10, outputTokens: 1 },
    });
    const lines = spendLines([eighth], {}, { r8: itemized }, 0);
    const current = lines.find((l) => l.attempt === 8)!;
    expect(current.costUsd).toBe(1);
    expect(current.wasted).toBe(false);
    const hidden = lines.find((l) => l.unitemized)!;
    expect(hidden).toMatchObject({
      costUsd: 2,
      wasted: true,
      approximate: true,
      unitemized: { count: 2 },
    });
    expect(lines.reduce((sum, l) => sum + l.costUsd, 0)).toBe(8);
    expect(unfinishedSpend([eighth], 0, { r8: itemized })).toEqual({ usd: 7, runs: 1 });
    expect(spendCsv(lines, "all")).toContain(",2 earlier (not itemized),");
  });

  it("marks dates approximate until the attempt history loads (M4)", () => {
    const retried = run({
      id: "x",
      createdAt: iso(9),
      chargedCredits: 2e9,
      creditsPerDollar: 1e9,
      attempts: 1,
    });
    const [line] = spendLines([retried], {}, {}, 0);
    expect(line).toMatchObject({ approximate: true, unsplit: true, costUsd: 2 });
    // date_approximate is the second column.
    expect(spendCsv([line!], "all").split("\n")[1]!.split(",")[1]).toBe("yes");
  });

  it("bounds one review by its budget, however large the pull request (round 9 M2)", () => {
    // Backend main: the review's Router key is capped at budgetCents and every
    // call (the verifier's and parallel ones too) is reserved against it, so
    // the 800k-token review that used to read "at most $7.51" on a $1 budget
    // is bounded by the $1.00 itself. The history changes the estimate, never
    // the bound.
    const runs = [20_000, 20_000, 800_000].map((input) =>
      run({ result: { inputTokens: input, outputTokens: 4_000, passes: 2 } }),
    );
    const e = budgetEstimate(runs, { inputPerMillion: 15, outputPerMillion: 75 }, 1);
    expect(e).not.toHaveProperty("worstCaseUsd");
    expect(reviewBound(1, { priced: true, billingMode: "ditto" })).toEqual({
      capped: true,
      usd: 1,
      text: "at most $1.00",
      label: "Ditto stops this review at $1.00",
    });
  });

  it("saves only what this person changed, onto the repository as it is now (M7)", () => {
    const loaded = draftFromRepository({
      fullName: "o/r",
      endpointId: "ep",
      budgetCents: 100,
      maxMinutes: 30,
      minConfidence: 70,
      maxComments: 15,
    });
    // Tab A raises the confidence threshold…
    const tabA = { ...loaded, minConfidence: 85 };
    // …while tab B already saved a new budget and comment cap.
    const fresh = { ...loaded, budget: "2.50", maxComments: "20" };
    expect(changedDraftKeys(loaded, tabA)).toEqual(["minConfidence"]);
    const body = saveBody(fresh, loaded, tabA);
    expect(body).toMatchObject({ minConfidence: 85, budgetCents: 250 });
    // Settings the backend keeps when omitted are not sent unless changed.
    expect(body).not.toHaveProperty("maxComments");
    expect(body).not.toHaveProperty("mode");
    expect(body).not.toHaveProperty("resolveFixedThreads");
  });
});

describe("the overview's shared range", () => {
  const now = Date.parse("2026-09-27T12:00:00Z");
  it("offers every loaded review, with nothing before it to compare", () => {
    expect(spendRangeFromSearch({ spend: "all" })).toEqual({ kind: "all" });
    expect(spendWindow({ kind: "all" }, now)).toMatchObject({
      since: -Infinity,
      until: Infinity,
      label: "every loaded review",
    });
    const before = previousWindow({ kind: "all" }, now);
    expect(before.until).toBeLessThan(before.since);
  });
  it("counts the KPI figures inside an explicit window", () => {
    const inside = run({ id: "in", createdAt: new Date(now - 2 * 86_400_000).toISOString() });
    const later = run({ id: "later", createdAt: new Date(now - 3600_000).toISOString() });
    const window = { since: now - 3 * 86_400_000, until: now - 86_400_000 };
    expect(reviewKpis([inside, later], now, window).reviews).toBe(1);
    expect(reviewKpis([inside, later], now, 7).reviews).toBe(2);
  });
  it("counts a run at the window's last millisecond in its findings too", () => {
    const until = now - 86_400_000;
    const edge = run({
      id: "edge",
      createdAt: new Date(until).toISOString(),
      result: {
        findings: [
          { path: "a", line: 1, body: "b", severity: "high", status: "posted", marker: "m1" },
        ],
      },
    });
    const kpis = reviewKpis([edge], now, { since: until - 86_400_000, until });
    expect(kpis.reviews).toBe(1);
    expect(kpis.posted).toBe(1);
    expect(findingsWindow({ since: 0, until: Infinity }).until).toBe(Infinity);
  });
});

/**
 * DITTO-694: a run whose findings were posted, duplicate, duplicate, where
 * both duplicates were collapsed within the SAME review pass (the backend
 * marks them `collapsed: true`), not earlier comments on the pull request.
 */
describe("same-pass collapsed duplicates (DITTO-694)", () => {
  const collapsedFinding = (overrides: Partial<ReviewFinding>): Partial<ReviewFinding> => ({
    path: "pkg/api/limits.go",
    line: 12,
    severity: "high",
    category: "bug",
    confidence: 90,
    title: "Rate limit is never reset",
    body: "The window never resets.",
    existingCode: "count++",
    suggestion: "count = 0",
    anchor: "line",
    verification: { kind: "verified" },
    ...overrides,
  });
  const collapsedResult = (findings: Partial<ReviewFinding>[]) => ({ findings }) as never;
  const collapsedSettings = { minConfidence: 70, postSummary: true };

  const findings = normalizeFindings(
    collapsedResult([
      collapsedFinding({ id: "a", issueKey: "limit_reset", status: "posted" }),
      collapsedFinding({
        id: "b",
        issueKey: "limit_window",
        line: 14,
        status: "duplicate",
        collapsed: true,
      }),
      collapsedFinding({
        id: "c",
        issueKey: "limit_counter",
        line: 16,
        status: "duplicate",
        collapsed: true,
      }),
    ]),
  );
  const [, b, c] = findings;

  it("labels them merged into another finding, never an earlier comment on the PR", () => {
    expect(b!.collapsed).toBe(true);
    expect(findingLife(b!)).toBe("merged");
    expect(LIFE_LABEL[findingLife(c!)]).toBe("merged into another finding in this review");
    expect(withheldExplanation(b!)).toMatch(/more than once in this review/);
    const preview = publicPreview(findings, collapsedSettings);
    expect(preview.earlier).toEqual([]);
    expect(preview.merged.map((f) => f.id)).toEqual(["b", "c"]);
    expect(preview.inline.map((f) => f.id)).toEqual(["a"]);
  });

  it("leaves them out of the headline, the pending fixes and the duplicate count", () => {
    expect([...summaryHeadline(findings)]).toEqual(["a"]);
    expect(findings.filter(fixOffered).map((f) => f.id)).toEqual(["a"]);
    const counts = runCounts(
      { summary: undefined, result: collapsedResult([]) },
      findings,
      collapsedSettings,
    );
    expect(counts.posted).toBe(1);
    expect(counts.duplicate).toBe(0);
    expect(counts.collapsed).toBe(2);
    expect(countsLine(counts)).toBe("1 posted · 2 merged into other findings");
  });

  it("reads the summary's collapsed count when the result is not loaded", () => {
    const counts = runCounts({
      summary: {
        findings: 3,
        posted: 1,
        withheld: 0,
        collapsed: 2,
        maxSeverity: "high",
        reproduced: 0,
      },
      result: undefined as never,
    });
    expect(counts.collapsed).toBe(2);
    expect(countsLine(counts)).toBe("1 posted · 2 merged into other findings");
    // An older summary without the field: none.
    const legacy = runCounts({
      summary: { findings: 1, posted: 1, withheld: 0, maxSeverity: "high", reproduced: 0 },
      result: undefined as never,
    });
    expect(legacy.collapsed).toBe(0);
    expect(countsLine(legacy)).toBe("1 posted");
  });

  it("keeps a duplicate without the flag as an earlier comment still on the PR", () => {
    const legacy = normalizeFindings(
      collapsedResult([
        collapsedFinding({ id: "a", issueKey: "limit_reset", status: "posted" }),
        collapsedFinding({ id: "d", issueKey: "limit_window", line: 14, status: "duplicate" }),
      ]),
    );
    const d = legacy[1]!;
    expect(d.collapsed).toBe(false);
    expect(findingLife(d)).toBe("on_pr");
    expect(publicPreview(legacy, collapsedSettings).earlier.map((f) => f.id)).toEqual(["d"]);
    expect(publicPreview(legacy, collapsedSettings).merged).toEqual([]);
    expect([...summaryHeadline(legacy)].sort()).toEqual(["a", "d"]);
    expect(fixOffered(d)).toBe(true);
    expect(withheldExplanation(d)).toMatch(/already raised this issue on this pull request/);
  });
});

it("reads contributor approval, hides a value it does not know, and names it in conflicts", () => {
  expect(draftFromRepository({}).contributorApproval).toBeUndefined();
  expect(draftFromRepository({ contributorApproval: "off" }).contributorApproval).toBe("off");
  // A policy this console does not know is not shown as Default, nor saved over.
  const unknown = draftFromRepository({
    contributorApproval: "maintainers_only" as never,
  });
  expect(unknown.contributorApproval).toBeUndefined();
  expect(inputFromDraft(unknown)).not.toHaveProperty("contributorApproval");
  const draft = draftFromRepository({ contributorApproval: "all_outside_collaborators" });
  expect(draftValueText("contributorApproval", draft)).toBe("All outside collaborators");
  expect(inputFromDraft(draft)).toMatchObject({ contributorApproval: "all_outside_collaborators" });
});

it("rejects malformed skip rule shapes without throwing", () => {
  for (const rules of [
    null,
    [],
    "bad",
    { authors: "dependabot[bot]" },
    { labels: [3] },
    { labels: null },
    { bots: "yes" },
    { author: ["typo"] },
  ])
    expect(skipRulesProblem(rules)).toBeTruthy();
  expect(skipRulesProblem({ authors: ["dependabot[bot]"] })).toBeUndefined();
  expect(skipRulesProblem(undefined)).toBeUndefined();
});
