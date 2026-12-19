import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReviewFinding, ReviewRepository, ReviewRunDetail } from "@heyditto/api-client";
import { APIError } from "@heyditto/console-core";
import { ConfirmHost } from "@heyditto/console-ui";
import { ReviewRunPage } from "./RunDetail";

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  retry: vi.fn(),
  postFinding: vi.fn(),
  dismissFinding: vi.fn(),
  reviewPull: vi.fn(),
  cancel: vi.fn(),
  list: vi.fn(),
  members: vi.fn(),
  catalog: vi.fn(),
  endpoints: vi.fn(),
  select: vi.fn(),
  manage: (): boolean => true,
  company: (): string => "",
  eventsPath: (companyId: string, runId: string) => `/events/${companyId}/${runId}`,
  // The run's trace stream: by default it never sends anything.
  stream: vi.fn((_path: string, _options: unknown) => new Promise<void>(() => {})),
}));
vi.mock("@heyditto/console-core", async (original) => ({
  ...(await original<typeof import("@heyditto/console-core")>()),
  streamDitto: mocks.stream,
  useAuth: () => ({ user: () => ({ userID: "review-user" }) }),
  useWorkspace: () => ({
    companyId: () => mocks.company(),
    canManage: () => mocks.manage(),
    companies: () => [
      { id: "org", slug: "omni", name: "Omni Aura", kind: "company", role: "member" },
    ],
    activeCompany: () =>
      mocks.company()
        ? { id: "org", slug: "omni", name: "Omni Aura", kind: "company", role: "member" }
        : null,
    select: mocks.select,
  }),
}));
vi.mock("@heyditto/api-client", async (original) => ({
  ...(await original<typeof import("@heyditto/api-client")>()),
  reviewAPI: mocks,
  companyAPI: { members: mocks.members },
  modelCatalogAPI: { list: mocks.catalog },
  inferenceAPI: { list: mocks.endpoints },
}));

const repository: ReviewRepository = {
  id: "repo-1",
  repoId: 1,
  companyId: null,
  fullName: "omniaura/router-api",
  endpointId: "ep",
  enabled: true,
  verify: true,
  reviewDrafts: false,
  instructions: "",
  budgetCents: 100,
  maxMinutes: 30,
  lastError: "",
  minConfidence: 70,
  minSeverity: "medium",
};

const f = (overrides: Partial<ReviewFinding>): ReviewFinding => ({
  id: `f-${Math.random().toString(36).slice(2)}`,
  path: "pkg/ratelimit/limiter.go",
  line: 57,
  startLine: 52,
  severity: "medium",
  category: "bug",
  confidence: 80,
  title: "A finding",
  body: "Body with `code`.",
  suggestion: "",
  existingCode: "",
  diffHunk: "",
  agentPrompt: "",
  verification: { kind: "verified", reason: "Checked." },
  status: "posted",
  withheldReason: "",
  commentUrl: "",
  ...overrides,
});

const findings: ReviewFinding[] = [
  f({
    id: "critical-1",
    severity: "critical",
    category: "concurrency",
    confidence: 92,
    title: "Allow mutates the bucket map without a lock",
    existingCode: "func (l *Limiter) Allow(key string) bool {\n\tb, ok := l.buckets[key]",
    suggestion:
      "func (l *Limiter) Allow(key string) bool {\n\tl.mu.Lock()\n\tdefer l.mu.Unlock()\n\tb, ok := l.buckets[key]",
    diffHunk:
      "@@ -48,2 +50,4 @@\n }\n+\n+func (l *Limiter) Allow(key string) bool {\n+\tb, ok := l.buckets[key]\n",
    agentPrompt: "Lock l.mu in Allow.",
    verification: {
      kind: "reproduced",
      reason: "Race test fails on head.",
      command: "go test -race ./pkg/ratelimit",
      evidence: "WARNING: DATA RACE",
    },
    commentUrl: "https://github.com/omniaura/router-api/pull/482#discussion_r1",
  }),
  f({ id: "high-1", severity: "high", category: "security", title: "Spoofable key" }),
  f({
    id: "withheld-1",
    severity: "medium",
    confidence: 58,
    title: "Missing boundary test",
    status: "withheld",
    withheldReason: "below_confidence",
  }),
  f({
    id: "file-1",
    severity: "high",
    category: "api",
    title: "Composer imports a renamed helper",
    anchor: "file",
    line: 0,
    startLine: 0,
    body: "Update the import:\n\n```ts\nimport { saveScroll } from './scroll';\n```",
    suggestion: "import { saveScroll } from './scroll';",
    existingCode: "import { saveScrollPosition } from './scroll';",
  }),
  f({
    id: "loose-1",
    severity: "low",
    title: "Suggestion spanning context lines",
    existingCode: "a\nb",
    suggestion: "a\nc",
    suggestionAnchored: false,
  }),
  f({
    id: "dup-1",
    severity: "low",
    title: "Duplicate header note",
    status: "duplicate",
  }),
];

const detail = (overrides: Partial<ReviewRunDetail["run"]> = {}, result = {}): ReviewRunDetail => ({
  run: {
    id: "run-1",
    repositoryId: "repo-1",
    prNumber: 482,
    headSha: "9f03d7e1b2c3d4e5",
    status: "completed",
    error: "",
    reviewUrl: "https://github.com/omniaura/router-api/pull/482#pullrequestreview-1",
    createdAt: new Date().toISOString(),
    trigger: "poll",
    prTitle: "Add per-endpoint rate limiting",
    prAuthor: "sam",
    autofix: {
      state: "ci_green",
      commits: [
        { sha: "aaaaaaa1111", findings: 3, reason: "fix: apply Ditto Review suggestions" },
        { sha: "bbbbbbb2222", findings: 1, reason: "fix: repair CI" },
      ],
    },
    result: {},
    ...overrides,
  },
  result: {
    engineVersion: "v2.0.0",
    models: { review: "anthropic/claude-sonnet-5", verify: "openai/gpt-6-luna" },
    passes: 2,
    summary: {
      title: "Adds rate limiting",
      overview: "Introduces a **token bucket**.",
      risk: "high",
      walkthrough: [{ path: "pkg/ratelimit/limiter.go", change: "New limiter." }],
    },
    context: {
      filesIndexed: 812,
      changedSymbols: 2,
      references: 9,
      symbols: [
        { name: "Allow", kind: "func", path: "pkg/ratelimit/limiter.go", line: 52, references: 6 },
      ],
    },
    findings,
    ...result,
  },
  repository,
});

function mount(runId = "run-1") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(() => (
    <QueryClientProvider client={client}>
      <ReviewRunPage runId={runId} />
      <ConfirmHost />
    </QueryClientProvider>
  ));
}

beforeEach(() => {
  vi.clearAllMocks();
  // A finding link opens that card instead of the default one: none leaks in.
  window.history.replaceState(null, "", window.location.pathname);
  (globalThis as { localStorage?: Storage }).localStorage?.clear?.();
  mocks.manage = () => true;
  mocks.company = () => "";
  mocks.run.mockResolvedValue(detail());
  mocks.list.mockResolvedValue({ repositories: [repository], runs: [], beta: true });
  mocks.retry.mockResolvedValue(undefined);
  mocks.catalog.mockResolvedValue([]);
  mocks.endpoints.mockResolvedValue({ endpoints: [], baseUrl: "", limit: -1, used: 0 });
  mocks.members.mockResolvedValue([
    {
      id: "1",
      userUid: "u1",
      email: "",
      name: "Pat Lee",
      handle: "",
      role: "owner",
      status: "active",
      createdAt: "",
    },
  ]);
});
afterEach(cleanup);

const visibleIds = () => screen.getAllByTestId("finding").map((el) => el.dataset.findingId);

it("shows the recorded size window even after repository limits change", async () => {
  mocks.run.mockResolvedValue({
    ...detail({
      settings: {
        maxMinutes: 36,
        configuredMaxMinutes: 45,
        scaleReviewWindow: true,
        changedFiles: 25,
      },
    }),
    repository: { ...repository, maxMinutes: 5 },
  });
  mount();
  expect((await screen.findByTestId("run-window")).textContent).toContain(
    "36 minutes (25 changed files; maximum 45 minutes)",
  );
});

it("renders the run header, summary, index and autofix timeline", async () => {
  mount();
  expect(
    await screen.findByRole("heading", { name: "Add per-endpoint rate limiting" }),
  ).toBeTruthy();
  expect(mocks.run).toHaveBeenCalledWith("", "run-1");
  expect(screen.getByTestId("open-on-github").getAttribute("href")).toBe(
    "https://github.com/omniaura/router-api/pull/482",
  );
  expect(screen.getByTestId("run-summary").textContent).toContain("Change risk: high");
  expect(screen.getByTestId("run-summary").querySelector("strong")?.textContent).toBe(
    "token bucket",
  );
  expect(screen.getByTestId("run-context").textContent).toContain("812");
  const timeline = screen.getByTestId("autofix-timeline");
  expect(timeline.textContent).toContain("Pushed 2 fix commits");
  expect(timeline.querySelector('[data-step="ci_green"]')?.getAttribute("data-state")).toBe("done");
  // Completed runs cannot be retried.
  expect(screen.queryByTestId("retry-run")).toBeNull();
});

it("filters findings by severity, status and reproduction", async () => {
  mount();
  await screen.findAllByTestId("finding");
  expect(visibleIds()).toEqual([
    "critical-1",
    "high-1",
    "file-1",
    "withheld-1",
    "loose-1",
    "dup-1",
  ]);
  expect(screen.getByTestId("findings-count").textContent).toContain("Showing 6 of 6");
  const severity = screen.getByRole("group", { name: "Severity" });
  fireEvent.click(within(severity).getByRole("button", { name: /Critical/ }));
  expect(visibleIds()).toEqual(["critical-1"]);
  fireEvent.click(within(severity).getByRole("button", { name: /High/ }));
  expect(visibleIds()).toEqual(["critical-1", "high-1", "file-1"]);
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  const status = screen.getByRole("group", { name: "Status" });
  fireEvent.click(within(status).getByRole("button", { name: /Not inline/ }));
  expect(visibleIds()).toEqual(["withheld-1"]);
  fireEvent.click(within(status).getByRole("button", { name: /Not inline/ }));
  fireEvent.click(within(status).getByRole("button", { name: /Reproduced/ }));
  expect(visibleIds()).toEqual(["critical-1"]);
  fireEvent.click(within(status).getByRole("button", { name: /Reproduced/ }));
  fireEvent.change(screen.getByRole("combobox", { name: "Sort findings" }), {
    target: { value: "confidence" },
  });
  expect(visibleIds()[0]).toBe("critical-1");
});

it("explains withheld findings in plain language", async () => {
  mount();
  const card = (await screen.findAllByTestId("finding")).find(
    (el) => el.dataset.findingId === "withheld-1",
  )!;
  expect(within(card).getByText("Not on GitHub · Low confidence")).toBeTruthy();
  // Withheld cards start collapsed.
  expect(within(card).queryByTestId("withheld-reason")).toBeNull();
  fireEvent.click(within(card).getByRole("button", { name: /Missing boundary test/ }));
  // No settings snapshot (backend main): the reason, never today's 70% as the run's.
  const reason = within(card).getByTestId("withheld-reason").textContent ?? "";
  expect(reason).toContain("58% confident, below the confidence threshold this review ran with");
  expect(reason).not.toContain("70%");
  cleanup();
  // With the run's snapshot, its own threshold is named.
  mocks.run.mockResolvedValue(detail({ settings: { minConfidence: 65 } }));
  mount();
  const snapCard = (await screen.findAllByTestId("finding")).find(
    (el) => el.dataset.findingId === "withheld-1",
  )!;
  // Open state is remembered across mounts: open it only if it is closed.
  if (!snapCard.classList.contains("open"))
    fireEvent.click(within(snapCard).getByRole("button", { name: /Missing boundary test/ }));
  expect(within(snapCard).getByTestId("withheld-reason").textContent).toContain(
    "58% confident, below this repository's 65% threshold",
  );
});

it("renders the diff hunk and the suggestion as a real diff", async () => {
  mount();
  const card = (await screen.findAllByTestId("finding")).find(
    (el) => el.dataset.findingId === "critical-1",
  )!;
  const hunk = within(card).getByTestId("finding-hunk");
  expect(hunk.querySelectorAll('tr[data-flagged="true"]').length).toBe(2);
  const diff = within(card).getByTestId("suggestion-diff");
  const kinds = Array.from(diff.querySelectorAll("tbody tr")).map((row) =>
    row.getAttribute("data-kind"),
  );
  // Each number column says which file it counts lines in.
  expect(within(diff).getByTestId("line-col-left").textContent).toBe("head");
  expect(within(diff).getByTestId("line-col-right").textContent).toBe("fixed");
  expect(kinds).toEqual(["same", "add", "add", "same"]);
  expect(within(diff).getByTestId("suggestion-stats").textContent).toBe("+2 −0");
  expect(
    within(card)
      .getByRole("link", { name: /View comment on GitHub/ })
      .getAttribute("href"),
  ).toContain("discussion_r1");
  expect(within(card).getByTestId("finding-evidence").textContent).toContain("WARNING: DATA RACE");
});

it("shows file-level findings without a line range or an applicable suggestion", async () => {
  mount();
  const cards = await screen.findAllByTestId("finding");
  const file = cards.find((el) => el.dataset.findingId === "file-1")!;
  // Only the first posted critical starts open: open this high one.
  fireEvent.click(file.querySelector<HTMLButtonElement>(".rv-finding-toggle")!);
  expect(within(file).getByText("File-level comment")).toBeTruthy();
  expect(file.querySelector(".rv-finding-loc")?.textContent).toBe("pkg/ratelimit/limiter.go");
  expect(within(file).queryByTestId("suggestion-diff")).toBeNull();
  // Round 9 triage H3: the fix is shown once, labelled as the proposed fix
  // (not left as an unlabelled block in the prose that reads as current code).
  const fix = within(file).getByTestId("file-level-fix");
  expect(fix.textContent).toContain("Proposed fix");
  expect(fix.textContent).toContain("saveScroll");
  // Two labelled blocks (current code, then the fix) and no copy in the prose.
  expect(within(file).queryByTestId("file-level-current")).toBeTruthy();
  expect(file.querySelectorAll(".rv-md-code")).toHaveLength(
    within(file).queryByTestId("file-level-current") ? 2 : 1,
  );
  expect(file.querySelector(".rv-finding-body .rv-md")?.textContent ?? "").not.toContain(
    "import { saveScroll }",
  );
  const loose = cards.find((el) => el.dataset.findingId === "loose-1")!;
  // Low severity sorts last among posted, and starts folded: open it.
  expect(within(loose).queryByTestId("suggestion-diff")).toBeNull();
  fireEvent.click(loose.querySelector<HTMLButtonElement>(".rv-finding-toggle")!);
  expect(within(loose).getByTestId("suggestion-diff").dataset.applicable).toBe("false");
  const anchored = cards.find((el) => el.dataset.findingId === "critical-1")!;
  expect(within(anchored).getByTestId("suggestion-diff").dataset.applicable).toBe("true");
  expect(screen.getByTestId("run-meta").textContent).toContain("2 passes");
});

it("copies the finding's agent prompt", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  mount();
  const card = (await screen.findAllByTestId("finding")).find(
    (el) => el.dataset.findingId === "critical-1",
  )!;
  fireEvent.click(within(card).getByTestId("copy-agent-prompt"));
  // With the reasoning Ditto already has, so the agent need not rediscover it.
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      "Pull request omniaura/router-api#482 (https://github.com/omniaura/router-api/pull/482), head commit 9f03d7e, on the pull request's branch: check it out first (gh pr checkout 482).\n\nAllow mutates the bucket map without a lock (Critical): pkg/ratelimit/limiter.go, lines 52-57.\n\nLock l.mu in Allow.\n\nWhy Ditto flagged it: Race test fails on head.",
    ),
  );
});

it("renders a v1 row with a string verification and no v2 fields", async () => {
  mocks.run.mockResolvedValue(
    detail(
      {
        trigger: undefined,
        prTitle: undefined,
        prAuthor: undefined,
        autofix: undefined,
        status: "failed",
        error: "Runner timed out.",
      },
      {
        engineVersion: undefined,
        summary: undefined,
        context: undefined,
        models: undefined,
        findings: [
          {
            path: "pkg/limits/quota.go",
            line: 73,
            body: "Quota resets use local time.",
            verification: "Targeted command passed on base 71ab09c and failed on head 03de4f1",
          },
        ],
      },
    ),
  );
  mount();
  expect(await screen.findByRole("heading", { name: "Pull request #482" })).toBeTruthy();
  expect(screen.getByText("v1 record")).toBeTruthy();
  expect(screen.getByText("Runner timed out.")).toBeTruthy();
  expect(screen.getByTestId("retry-run")).toBeTruthy();
  // Only a true v1 row gets the v1 explanation.
  expect(screen.getByTestId("no-summary").textContent).toContain("first version of Ditto Review");
  expect(screen.queryByTestId("autofix-timeline")).toBeNull();
  const card = screen.getByTestId("finding");
  // A v1 row has no severity, so it starts folded.
  if (!card.classList.contains("open"))
    fireEvent.click(card.querySelector<HTMLButtonElement>(".rv-finding-toggle")!);
  expect(card.dataset.status).toBe("posted");
  expect(within(card).getByText("Reproduced")).toBeTruthy();
  expect(within(card).getByTestId("finding-evidence").textContent).toContain("failed on head");
});

it("finds a run that lives in another workspace and offers to switch", async () => {
  const notFound = Object.assign(new Error("Review not found"), { status: 404 });
  mocks.run.mockImplementation(async (companyId: string) => {
    if (companyId === "org") return detail();
    throw notFound;
  });
  mount("run-1");
  const box = await screen.findByTestId("run-elsewhere");
  expect(box.textContent).toContain("This review isn't in Personal Ditto");
  expect((await screen.findByTestId("run-owner-workspace")).textContent).toBe("Omni Aura");
  fireEvent.click(screen.getByTestId("switch-to-owner"));
  expect(mocks.select).toHaveBeenCalledWith({ kind: "company", companyId: "org" });
});

it("says a run is in none of the viewer's workspaces when it is not", async () => {
  mocks.run.mockRejectedValue(Object.assign(new Error("Review not found"), { status: 404 }));
  mount("gone");
  await waitFor(() =>
    expect(screen.getByTestId("run-elsewhere").textContent).toContain(
      "It isn't in any workspace you can open",
    ),
  );
});

it("links a superseded run to the newer review of the same PR", async () => {
  mocks.run.mockResolvedValue(
    detail({ id: "old", status: "superseded", createdAt: "2026-09-26T10:00:00Z" }),
  );
  mocks.list.mockResolvedValue({
    repositories: [repository],
    runs: [
      { ...detail().run, id: "old", status: "superseded", createdAt: "2026-09-26T10:00:00Z" },
      {
        ...detail().run,
        id: "new",
        status: "completed",
        headSha: "abcdef1234",
        createdAt: "2026-09-27T10:00:00Z",
      },
      { ...detail().run, id: "other-pr", prNumber: 12, createdAt: "2026-09-27T11:00:00Z" },
    ],
    beta: true,
  });
  mount("old");
  const link = await screen.findByTestId("newer-run-link");
  expect(link.getAttribute("href")).toBe("/review/runs/new");
  expect(screen.getByText("Superseded by a newer review")).toBeTruthy();
  expect(screen.queryByTestId("latest-run-link")).toBeNull();
});

it("a superseded run names the review right after it, then the latest (round 13 D18)", async () => {
  mocks.run.mockResolvedValue(
    detail({ id: "old", status: "superseded", createdAt: "2026-09-26T10:00:00Z" }),
  );
  mocks.list.mockResolvedValue({
    repositories: [repository],
    runs: [
      { ...detail().run, id: "old", status: "superseded", createdAt: "2026-09-26T10:00:00Z" },
      {
        ...detail().run,
        id: "next",
        status: "completed",
        headSha: "9f03d7e000",
        createdAt: "2026-09-27T10:00:00Z",
      },
      {
        ...detail().run,
        id: "latest",
        status: "completed",
        headSha: "cea676f000",
        createdAt: "2026-09-28T10:00:00Z",
      },
    ],
    beta: true,
  });
  mount("old");
  const link = await screen.findByTestId("newer-run-link");
  expect(link.getAttribute("href")).toBe("/review/runs/next");
  expect(screen.getByTestId("latest-run-link").getAttribute("href")).toBe("/review/runs/latest");
});

it("does not offer a retry when the pull request was closed", async () => {
  mocks.run.mockResolvedValue(
    detail(
      {
        status: "failed",
        error: "GitHub rejected the review: the pull request was closed before Ditto finished.",
      },
      { findings: [] },
    ),
  );
  mount();
  expect(await screen.findByTestId("pr-closed")).toBeTruthy();
  expect(screen.queryByTestId("retry-run")).toBeNull();
  expect(screen.getByText(/There is nothing to retry/)).toBeTruthy();
});

it("counts withheld and duplicate separately, and inline apart from file-level", async () => {
  mount();
  const withheld = await screen.findByTestId("figure-withheld");
  // One number for everything kept off the PR, split in the caption.
  // Round 13 (intended change, evaluator D5): named like the list row.
  expect(withheld.querySelector(".k")?.textContent).toBe("Not inline or already on the PR");
  expect(withheld.querySelector(".v")?.textContent).toBe("2");
  // Round 12: one vocabulary (already on the PR, listed in the summary, not on GitHub).
  expect(withheld.textContent).toContain("1 Not inline (1 not on GitHub) · 1 Already on the PR");
  const posted = screen.getByTestId("figure-posted");
  expect(posted.querySelector(".v")?.textContent).toBe("4");
  // Round 17 (intended): file-level is a kind of inline comment.
  expect(posted.textContent).toContain("4 inline (3 on a line, 1 on the file)");
  // The status chips agree with the figures.
  const status = screen.getByRole("group", { name: "Status" });
  expect(within(status).getByRole("button", { name: /Not inline/ }).textContent).toContain("1");
  expect(within(status).getByRole("button", { name: /Already on the PR/ }).textContent).toContain(
    "1",
  );
  // Worst severity found: of this review's posted findings.
  const worst = screen.getByTestId("figure-worst");
  expect(worst.textContent).toContain("Worst on the PR");
  expect(worst.textContent).toContain("posted by this review");
});

it("shows a waiting state, not empty cards, while the review is queued", async () => {
  mocks.run.mockResolvedValue(
    detail(
      { status: "queued", autofix: undefined },
      { findings: [], summary: undefined, context: undefined },
    ),
  );
  mount();
  const waiting = await screen.findByTestId("run-waiting");
  expect(waiting.textContent).toContain("Waiting to start");
  expect(waiting.textContent).not.toContain("can't be cancelled");
  expect(screen.getByTestId("cancel-run")).toBeTruthy();
  expect(screen.getByTestId("run-elapsed").textContent).toMatch(/elapsed/);
  expect(screen.queryByTestId("run-summary")).toBeNull();
  expect(screen.queryByTestId("run-context")).toBeNull();
  expect(screen.queryByText(/v1|first version/)).toBeNull();
});

it("confirms a retry, and shows earlier attempts from the API with their charge", async () => {
  mocks.run.mockResolvedValue(
    detail(
      {
        status: "failed",
        error: "Deadline exceeded.",
        chargedCredits: 610_000_000,
        creditsPerDollar: 1_000_000_000,
      },
      // The failure left no stored review: a retry is a new, paid review.
      { findings: undefined, summary: undefined },
    ),
  );
  mount();
  fireEvent.click(await screen.findByTestId("retry-run"));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain(
    "Retry reviews the whole pull request again at 9f03d7e (up to $1.00)",
  );
  expect(dialog.textContent).toContain("The earlier attempt's $0.61 is not refunded");
  expect(mocks.retry).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Retry review" }));
  await waitFor(() => expect(mocks.retry).toHaveBeenCalledWith("", "run-1"));
  cleanup();
  // The retried run as the API serves it: the attempt and its charge stay.
  mocks.run.mockResolvedValue(
    detail({
      status: "completed",
      chargedCredits: 680_000_000,
      creditsPerDollar: 1_000_000_000,
      attempts: [
        {
          status: "failed",
          error: "Deadline exceeded.",
          chargedCredits: 610_000_000,
          startedAt: new Date(Date.now() - 3_600_000).toISOString(),
        },
      ],
    }),
  );
  mount();
  const attempts = await screen.findByTestId("previous-attempts");
  expect(attempts.textContent).toContain("Attempt 1 · Failed:");
  expect(attempts.textContent).toContain("Deadline exceeded.");
  expect(attempts.textContent).toContain("$0.61 billed");
  expect(screen.getByTestId("attempt-chip").textContent).toBe("Attempt 2");
  // Round 16 (intended): with earlier attempts the header names the scope.
  expect(screen.getByTestId("run-cost").textContent).toBe("all attempts $0.68");
});

it("gives members a real way to ask an admin to retry, with the fix to make first", async () => {
  mocks.manage = () => false;
  mocks.company = () => "org";
  mocks.members.mockResolvedValue([
    {
      id: "1",
      userUid: "u1",
      email: "pat@omni.test",
      name: "Pat Lee",
      handle: "pat",
      role: "owner",
      status: "active",
      createdAt: "",
    },
  ]);
  mocks.run.mockResolvedValue(
    detail({ status: "failed", error: "The review reached 90% of its $1.00 budget." }),
  );
  mount();
  const ask = await screen.findByTestId("ask-admin");
  // No disabled Retry for a member: the ask is the action.
  expect(screen.queryByTestId("retry-run")).toBeNull();
  await waitFor(() =>
    expect(ask.textContent).toContain("Only owners and admins can retry reviews"),
  );
  await waitFor(() =>
    expect(screen.getByTestId("ask-admin-retry").textContent).toContain("Ask Pat Lee to retry"),
  );
  const button = screen.getByTestId("ask-admin-retry");
  const href = decodeURIComponent(button.getAttribute("href") ?? "");
  expect(href.startsWith("mailto:pat@omni.test?subject=")).toBe(true);
  expect(href).toContain("Please retry the Ditto Review of omniaura/router-api#482");
  expect(href).toContain("Why it failed: The review reached 90% of its $1.00 budget.");
  expect(href).toContain("Suggested fix: raise the budget per run to $2.00");
  expect(href).toContain("/review/runs/run-1?company=org");
  expect(screen.getByTestId("ask-admin-contacts").textContent).toContain("Pat Lee (@pat)");
  // Retrying unchanged would stop the same way: say so, with the setting.
  expect(screen.getByTestId("retry-advice").textContent).toContain(
    "Retrying with the same $1.00 budget will likely stop at the same point.",
  );
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  fireEvent.click(screen.getByTestId("copy-retry-request"));
  await waitFor(() => expect(writeText).toHaveBeenCalled());
  expect(writeText.mock.calls[0]![0]).toContain("Hi @pat, could you retry");
});

it("cancels a live run and shows a stuck run's reason", async () => {
  mocks.cancel.mockResolvedValue({ status: "running", cancelRequested: true });
  mocks.run.mockResolvedValue(
    detail(
      {
        status: "running",
        createdAt: new Date(Date.now() - 50 * 60_000).toISOString(),
        startedAt: new Date(Date.now() - 50 * 60_000).toISOString(),
        autofix: undefined,
        // The run's own limit, from its snapshot (backend "run snapshots").
        settings: { maxMinutes: 30 },
      },
      { findings: [], summary: undefined, context: undefined },
    ),
  );
  mount();
  const stuck = await screen.findByTestId("run-stuck");
  expect(stuck.textContent).toContain("past its 30-minute limit");
  expect(stuck.textContent).toContain("marks it failed");
  fireEvent.click(screen.getByTestId("cancel-run"));
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: "Cancel review" }).length).toBe(2),
  );
  fireEvent.click(screen.getAllByRole("button", { name: "Cancel review" }).at(-1)!);
  await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith("", "run-1"));
});

it("treats publishing as live and too late to cancel", async () => {
  mocks.run.mockResolvedValue(
    detail(
      { status: "publishing", autofix: undefined },
      { findings: [], summary: undefined, context: undefined },
    ),
  );
  mount();
  const waiting = await screen.findByTestId("run-waiting");
  expect(waiting.textContent).toContain("Posting to GitHub…");
  expect(screen.queryByTestId("cancel-run")).toBeNull();
});

it("stops a CI watch on a finished run", async () => {
  mocks.cancel.mockResolvedValue({
    status: "completed",
    cancelRequested: true,
    watchCancelled: true,
  });
  mocks.run.mockResolvedValue(
    detail({
      autofix: { state: "ci_pending", commits: [{ sha: "abc1234", findings: [], reason: "fix" }] },
    }),
  );
  mount();
  fireEvent.click(await screen.findByTestId("stop-ci-watch"));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Stop CI watch" }));
  await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith("", "run-1"));
});

it("copies a link to the run and to one finding, and a brief for a teammate", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  mount();
  fireEvent.click(await screen.findByTestId("copy-run-link"));
  await waitFor(() => expect(writeText).toHaveBeenCalled());
  expect(writeText.mock.calls[0]![0]).toMatch(/\/review\/runs\/run-1\?company=personal$/);
  const card = (await screen.findAllByTestId("finding"))[0]!;
  expect(card.id).toMatch(/^finding-/);
  fireEvent.click(within(card).getByTestId("copy-finding-link"));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
  expect(writeText.mock.calls[1]![0]).toContain(`#${card.id}`);
  fireEvent.click(within(card).getByTestId("copy-for-teammate"));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));
  const brief = writeText.mock.calls[2]![0] as string;
  expect(brief).toContain("Ditto Review (a personal workspace, so only its owner can open it): ");
  expect(brief).toContain(`#${card.id}`);
  expect(brief).toContain("Pull request: https://github.com/omniaura/router-api/pull/482");
});

it("marks findings autofix applied, and offers a labelled copy and a patch", async () => {
  mocks.run.mockResolvedValue(
    detail({
      autofix: {
        state: "pushed",
        commits: [{ sha: "c0ffee1234567", findings: ["critical-1"], reason: "fix" }],
      },
    }),
  );
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  mount();
  const card = (await screen.findAllByTestId("finding")).find(
    (el) => el.dataset.findingId === "critical-1",
  )!;
  expect(within(card).getByText("c0ffee1")).toBeTruthy();
  // Already applied: say so, and keep the fix behind a disclosure.
  expect(within(card).getByTestId("already-applied").textContent).toContain(
    "Already applied in c0ffee1",
  );
  expect(within(card).getByTestId("applied-fix-details")).toBeTruthy();
  fireEvent.click(within(card).getByRole("button", { name: /Copy fix/ }));
  await waitFor(() => expect(writeText).toHaveBeenCalled());
  const copied = writeText.mock.calls[0]![0] as string;
  expect(copied.split("\n")[0]).toBe(
    "// pkg/ratelimit/limiter.go:52-57 (replaces these lines) — Allow mutates the bucket map without a lock",
  );
  expect(copied.split("\n")[1]).toBe("// From Ditto Review of omniaura/router-api#482 at 9f03d7e");
  expect(within(card).getByTestId("download-patch")).toBeTruthy();
  // The agent is told not to apply it twice.
  fireEvent.click(within(card).getByTestId("copy-agent-prompt"));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
  expect(writeText.mock.calls[1]![0]).toMatch(
    /^Already fixed: Ditto autofix applied this in commit c0ffee1/,
  );
  // The run-level patch says what it holds.
  expect(screen.getByTestId("patch-contents").textContent).toBe(
    "1 fix not yet applied · 1 already in c0ffee1",
  );
});

it("says when a finding has no one-line fix, and gives the agent the code", async () => {
  mocks.run.mockResolvedValue(
    detail(
      {},
      {
        findings: [
          f({
            id: "nofix",
            severity: "high",
            title: "Rounds each seat separately",
            body: "Sum first, round once.",
            existingCode: "total += roundCents(seat.Price * fraction)",
            line: 44,
            startLine: 44,
          }),
        ],
      },
    ),
  );
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  mount();
  const card = await screen.findByTestId("finding");
  expect(within(card).getByTestId("no-local-fix")).toBeTruthy();
  expect(within(card).queryByTestId("copy-fix")).toBeNull();
  fireEvent.click(within(card).getByTestId("copy-agent-prompt"));
  await waitFor(() => expect(writeText).toHaveBeenCalled());
  const prompt = writeText.mock.calls[0]![0] as string;
  expect(prompt).toContain(
    "In omniaura/router-api, pull request #482, at commit 9f03d7e: pkg/ratelimit/limiter.go (line 44)",
  );
  expect(prompt).toContain("total += roundCents(seat.Price * fraction)");
});

it.each([false, true])(
  "keeps an unconfirmed CI result distinct from success (push: %s)",
  async (pushed) => {
    mocks.run.mockResolvedValue(
      detail({
        autofix: {
          state: "ci_unavailable",
          blockedReason:
            "GitHub did not grant access to CI results. Check CI on GitHub before merging.",
          commits: pushed
            ? [{ sha: "aaaaaaa1111", findings: 1, reason: "Apply the reviewed fix" }]
            : [],
        },
      }),
    );
    mount();
    const timeline = await screen.findByTestId("autofix-timeline");
    expect(timeline.textContent).toContain("CI unavailable");
    expect(timeline.querySelector('[data-step="ci_unavailable"]')?.getAttribute("data-state")).toBe(
      "unavailable",
    );
    expect(timeline.textContent).toContain("GitHub did not grant access to CI results.");
    expect(timeline.querySelector('[data-step="ci_green"]')).toBeNull();
    expect(timeline.querySelector('[data-step="ci_pending"]')).toBeNull();
    expect(timeline.querySelector('[data-step="ci_fixing"]')).toBeNull();
    expect(!!timeline.querySelector('[data-step="pushed"]')).toBe(pushed);
    if (pushed)
      expect(within(timeline).getByRole("link", { name: "aaaaaaa" }).getAttribute("href")).toBe(
        "https://github.com/omniaura/router-api/commit/aaaaaaa1111",
      );
  },
);

it.each([true, false])(
  "retains an earlier repair PR when CI becomes unreadable (numbered: %s)",
  async (numbered) => {
    mocks.run.mockResolvedValue(
      detail({
        autofix: {
          state: "ci_unavailable",
          commits: [
            {
              sha: "bbbbbbb2222",
              findings: [],
              reason: "",
              ...(numbered ? { pullNumber: 491 } : {}),
              url: "https://github.com/o/r/pull/491",
            },
          ],
        },
      }),
    );
    mount();
    const timeline = await screen.findByTestId("autofix-timeline");
    expect(timeline.textContent).toContain("Check the pull request's CI on GitHub before merging.");
    expect(within(timeline).getByTestId("repair-pr-link").getAttribute("href")).toBe(
      "https://github.com/o/r/pull/491",
    );
    expect(timeline.querySelector('[data-step="pushed"]')).toBeNull();
    expect(timeline.querySelector('[data-step="ci_green"]')).toBeNull();
    expect(timeline.textContent).not.toContain("CI failed on the fix");
  },
);

it("does not turn a failed fix green when CI becomes unreadable", async () => {
  mocks.run.mockResolvedValue(
    detail({
      autofix: {
        state: "ci_unavailable",
        failedCheck: "TestAllow",
        commits: [
          { sha: "aaaaaaa1111", findings: ["critical-1"], reason: "Apply the reviewed fix" },
          {
            sha: "bbbbbbb2222",
            findings: [],
            reason: "Repair TestAllow",
            pullNumber: 491,
            pullUrl: "https://github.com/o/r/pull/491",
          },
        ],
      },
    }),
  );
  mount();
  await screen.findAllByTestId("finding");
  const card = document.querySelector('[data-finding-id="critical-1"]')!;
  expect(card.textContent).toContain("Fix committed, CI unavailable, in");
  expect(card.textContent).not.toContain("Fixed in");
  expect(screen.queryByRole("button", { name: /Fixed by autofix/ })).toBeNull();
  expect(
    within(card as HTMLElement)
      .getByRole("link", { name: "aaaaaaa" })
      .getAttribute("href"),
  ).toBe("https://github.com/omniaura/router-api/commit/aaaaaaa1111");
  expect(
    within(await screen.findByTestId("autofix-timeline")).getByTestId("repair-pr-link"),
  ).toBeTruthy();
});

it("explains why a known failed check could not be repaired", async () => {
  mocks.run.mockResolvedValue(
    detail({
      autofix: {
        state: "ci_failed",
        blockedReason:
          "The failed check supplied no readable repair evidence; check its logs on GitHub.",
        failedCheck: "TestAllow",
        commits: [{ sha: "aaaaaaa1111", findings: 1, reason: "Apply the reviewed fix" }],
      },
    }),
  );
  mount();
  const timeline = await screen.findByTestId("autofix-timeline");
  expect(timeline.textContent).toContain("TestAllow failed");
  expect(timeline.textContent).toContain("The failed check supplied no readable repair evidence");
  expect(timeline.textContent).not.toContain("CI repair is off");
  expect(timeline.querySelector('[data-step="ci_unavailable"]')).toBeNull();
  expect(timeline.querySelector('[data-step="ci_green"]')).toBeNull();
});

it("shows a CI repair as a stacked PR, and the files the review skipped", async () => {
  mocks.run.mockResolvedValue(
    detail(
      {
        autofix: {
          state: "ci_green",
          commits: [
            {
              sha: "aaaaaaa1111",
              findings: ["critical-1"],
              reason: "fix: apply Ditto Review suggestions",
            },
            {
              sha: "bbbbbbb2222",
              findings: [],
              reason: "Repair TestLimiterBurst",
              pullNumber: 491,
              pullUrl: "https://github.com/o/r/pull/491",
            },
          ],
        },
      },
      {
        skipped: [
          { path: "gen/a.go", reason: "generated" },
          { path: "gen/b.go", reason: "generated" },
          { path: "x_test.go", reason: "large_pr_tests" },
        ],
      },
    ),
  );
  mount();
  const timeline = await screen.findByTestId("autofix-timeline");
  expect(timeline.textContent).toContain("Pushed fixes");
  expect(timeline.querySelector('[data-step="repair"]')?.textContent).toContain(
    "Opened repair PR #491",
  );
  expect(within(timeline).getByTestId("repair-pr-link").getAttribute("href")).toBe(
    "https://github.com/o/r/pull/491",
  );
  expect(timeline.querySelector('[data-step="ci_fixing"]')).toBeNull();
  const skipped = screen.getByTestId("run-skipped");
  expect(skipped.querySelector("summary")?.textContent).toBe(
    "Not reviewed: 2 generated files · 1 test file — the PR's test files skipped because it is too large for one review",
  );
  // A directory's files are listed under it once; each keeps its whole path.
  const group = skipped.querySelector(".rv-path-group");
  expect(group?.querySelector(".rv-path-dir")?.textContent).toBe("gen/");
  expect(
    [...(group?.querySelectorAll(".rv-path-files li") ?? [])].map((li) => li.textContent),
  ).toEqual(["a.go", "b.go"]);
  expect(skipped.querySelector('[title="gen/b.go"]')?.textContent).toBe("b.go");
});

it("opens an earlier attempt's findings, and says what the worst came from", async () => {
  const earlier = [
    f({ id: "old-1", severity: "critical", title: "An earlier critical", status: "posted" }),
  ];
  mocks.run.mockResolvedValue({
    ...detail(
      { chargedCredits: 900_000_000, creditsPerDollar: 1e9, attempts: 1, autofix: undefined },
      {
        findings: [
          f({ id: "dup-a", severity: "critical", title: "Still on the PR", status: "duplicate" }),
          f({
            id: "new-a",
            severity: "medium",
            title: "A new one",
            startLine: 57,
            suggestion: "x := 2",
            existingCode: "x := 1",
          }),
        ],
      },
    ),
    attempts: [
      {
        attempt: 1,
        status: "completed",
        chargedCredits: 500_000_000,
        startedAt: new Date(Date.now() - 3_600_000).toISOString(),
        summary: { findings: 1, posted: 1, withheld: 0, maxSeverity: "critical", reproduced: 0 },
        result: { findings: earlier },
      },
    ],
  });
  mount();
  const worst = await screen.findByTestId("figure-worst");
  expect(worst.textContent).toContain(
    "already on the PR from an earlier review; the worst this review posted is Medium",
  );
  // Attempt 2's page keeps a patch: the already-on-PR critical has no fix,
  // the new medium one does.
  expect(screen.getByTestId("download-all-patch")).toBeTruthy();
  expect(screen.getByTestId("same-head").textContent).toContain('marked "already on the PR"');
  fireEvent.click(screen.getByTestId("view-attempt"));
  expect(await screen.findByTestId("viewing-attempt")).toBeTruthy();
  expect(visibleIds()).toEqual(["old-1"]);
  expect(screen.getByTestId("attempt-viewing").textContent).toBe("shown below");
  fireEvent.click(screen.getByTestId("view-current-attempt"));
  await waitFor(() => expect(visibleIds()).toEqual(["dup-a", "new-a"]));
});

it("speaks of a queued re-review in the future tense", async () => {
  mocks.run.mockResolvedValue({
    ...detail(
      { status: "queued", autofix: undefined, attempts: 1 },
      { findings: [], summary: undefined, context: undefined },
    ),
    attempts: [
      {
        attempt: 1,
        status: "completed",
        chargedCredits: 0,
        startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      },
    ],
  });
  mount();
  const note = await screen.findByTestId("attempt-note");
  expect(note.textContent).toContain("Attempt 2 is queued and will be billed");
  expect(note.textContent).not.toMatch(/cost \$0\.00/);
  expect(screen.getByTestId("same-head").textContent).toContain("will spend a new budget");
});

it.each([false, true])("shows archived BYOK inference costs (findings=%s)", async (hasFindings) => {
  const attempts = [0.18328946, 0.16021512].map((costUsd, i) => ({
    attempt: i + 1,
    status: "partial",
    chargedCredits: 0,
    startedAt: new Date(Date.now() - (2 - i) * 3_600_000).toISOString(),
    result: {
      costUsd,
      findings: hasFindings && i === 0 ? [f({ id: "archived-finding", status: "posted" })] : [],
    },
  }));
  mocks.run.mockResolvedValue({
    ...detail(
      {
        status: "partial",
        attempts: 2,
        chargedCredits: 0,
        creditsPerDollar: 1e9,
        autofix: undefined,
      },
      { costUsd: 0.10689672, findings: [] },
    ),
    attempts,
  });
  mount();
  expect((await screen.findByTestId("run-cost")).textContent).toBe("all attempts $0.45");
  expect(screen.getByTestId("previous-attempts").textContent).toContain("$0.18");
  expect(screen.getByTestId("previous-attempts").textContent).toContain("$0.16");
  expect(screen.getByTestId("figure-cost").textContent).toContain("$0.11 this attempt");
  if (hasFindings) {
    fireEvent.click(screen.getAllByTestId("view-attempt")[0]!);
    await screen.findByTestId("viewing-attempt");
    expect(screen.getByTestId("figure-cost").textContent).toContain("$0.18");
  }
  expect(attempts.every((attempt) => attempt.chargedCredits === 0)).toBe(true);
  expect(mocks.retry).not.toHaveBeenCalled();
});

it("keeps the current BYOK cost visible when the all-attempt total is unknown", async () => {
  mocks.run.mockResolvedValue({
    ...detail(
      { status: "partial", attempts: 7, chargedCredits: 0, creditsPerDollar: 1e9 },
      { costUsd: 0.10689672, findings: [] },
    ),
    attempts: [
      {
        attempt: 7,
        status: "partial",
        chargedCredits: 0,
        result: { costUsd: 0.16021512, findings: [] },
      },
    ],
  });
  mount();
  expect((await screen.findByTestId("run-cost")).textContent).toContain("not recorded");
  expect(screen.getByTestId("figure-cost").textContent).toContain("$0.11 this attempt");
  const note = screen.getByTestId("attempt-note").textContent!;
  expect(note).toContain("$0.11");
  expect(note).toContain("total for all attempts is unknown");
  expect(note).not.toContain("$0.00");
  expect(note).not.toContain("parts may not add up");
});

it.each(["running", "failed"] as const)(
  "keeps known earlier costs with an unpriced %s attempt",
  async (status) => {
    mocks.run.mockResolvedValue({
      ...detail(
        { status, attempts: 1, chargedCredits: 0, creditsPerDollar: 1e9, autofix: undefined },
        { costUsd: undefined, inputTokens: 100, findings: [] },
      ),
      attempts: [
        {
          attempt: 1,
          status: "partial",
          chargedCredits: 0,
          result: { costUsd: 0.2, findings: [] },
        },
      ],
    });
    mount();
    const note = (await screen.findByTestId("attempt-note")).textContent!;
    expect(note).toContain("Earlier attempts have a recorded cost of $0.20");
    expect(note).toContain("total for all attempts is unknown");
    expect(note).not.toContain("Earlier attempt costs are not fully recorded");
  },
);

it.each([0, 0.10689672])(
  "does not attribute repair spend to an inference-only cost of %s",
  async (costUsd) => {
    mocks.run.mockResolvedValue({
      ...detail(
        {
          status: "failed",
          attempts: 1,
          chargedCredits: 0,
          creditsPerDollar: 1e9,
          autofix: { state: "ci_failed" },
        },
        { costUsd, findings: [] },
      ),
      attempts: [
        {
          attempt: 1,
          status: "failed",
          chargedCredits: 0,
          result: { inputTokens: 100, findings: [] },
        },
      ],
    });
    mount();
    await screen.findByTestId("attempt-note");
    expect(screen.getByTestId("figure-cost").textContent).toContain(
      costUsd === 0 ? "$0.00 reported inference cost this attempt" : "$0.11 this attempt",
    );
    expect(screen.getByTestId("figure-cost").textContent).not.toContain("CI repairs included");
    expect(screen.getByTestId("attempt-note").textContent).toContain(
      costUsd === 0 ? "$0.00 in inference cost" : "$0.11 in inference cost",
    );
  },
);

it("names a removed repository and links to no settings", async () => {
  mocks.list.mockResolvedValue({ repositories: [], runs: [], beta: true });
  mount();
  expect(await screen.findByTestId("removed-repository")).toBeTruthy();
  expect(screen.getByTestId("removed-repository").textContent).toContain(
    "Removed: omniaura/router-api",
  );
  expect(screen.getByTestId("run-thresholds").textContent).toContain("was removed");
  expect(document.querySelector('a[href^="/review/repositories/"]')).toBeNull();
});

it("shows the run's own thresholds, never today's settings as the run's", async () => {
  mocks.run.mockResolvedValue({
    ...detail({}),
    repository: { ...repository, minSeverity: "high", minConfidence: 90 },
  });
  mount();
  const line = await screen.findByTestId("run-thresholds");
  // Backend main records no snapshot: said, and today's high/90% not claimed.
  expect(line.textContent).toContain("Settings at the time weren't recorded");
  expect(line.textContent).not.toMatch(/90%|High and above/);
  cleanup();
  mocks.run.mockResolvedValue({
    ...detail({}),
    run: {
      ...detail({}).run,
      settings: { minSeverity: "low", minConfidence: 60, maxComments: 3, maxMinutes: 30 },
    },
    repository: { ...repository, minSeverity: "high", minConfidence: 90, maxMinutes: 45 },
  });
  mount();
  const snap = await screen.findByTestId("run-thresholds");
  expect(snap.textContent).toContain("Ran with: Low and above · 60% confidence · 3 comments");
  expect(snap.textContent).not.toContain("90%");
});

it("keeps a withheld re-find withheld on main, and shows the backend's already_on_pr as posted", async () => {
  const base = detail({});
  const finding = base.result.findings![0]!;
  // An earlier attempt posted the same marker: main's truth is still "withheld".
  mocks.run.mockResolvedValue({
    ...base,
    result: {
      ...base.result,
      findings: [
        {
          ...finding,
          status: "withheld" as const,
          withheldReason: "below_severity",
          commentUrl: "",
        },
      ],
    },
    attempts: [
      {
        attempt: 1,
        status: "completed",
        result: {
          findings: [{ ...finding, status: "posted", commentUrl: "https://github.com/c/1" }],
        },
      },
    ],
  });
  mount();
  const card = await screen.findByTestId("finding");
  expect(card.dataset.status).toBe("withheld");
  expect(screen.queryByTestId("already-on-pr")).toBeNull();
  expect(card.querySelector('a[href="https://github.com/c/1"]')).toBeNull();
  cleanup();
  // #3082 marks it itself: "Already on the PR", linked, counted as posted, not postable.
  mocks.run.mockResolvedValue({
    ...base,
    result: {
      ...base.result,
      findings: [
        {
          ...finding,
          status: "already_on_pr" as never,
          withheldReason: "below_severity",
          commentUrl: "https://github.com/c/1",
        },
      ],
    },
  });
  mount();
  const label = await screen.findByTestId("already-on-pr");
  const marked = label.closest("[data-testid=finding]") as HTMLElement;
  const toggle = marked.querySelector<HTMLElement>(".rv-finding-toggle");
  if (toggle && !marked.classList.contains("open")) fireEvent.click(toggle);
  expect(marked.querySelector('a[href="https://github.com/c/1"]')).toBeTruthy();
  expect(within(marked).queryByTestId("post-finding")).toBeNull();
  const posted = screen.getByTestId("figure-posted");
  expect(posted.querySelector(".v")?.textContent).toBe("1");
  expect(posted.textContent).toContain("1 already on the PR");
});

it("tells a mention-only repository how to review a reopened PR", async () => {
  mocks.run.mockResolvedValue({
    ...detail({
      status: "failed",
      error: "GitHub rejected the review: the pull request was closed",
    }),
    repository: { ...repository, trigger: "mention" },
  });
  mount();
  const closed = await screen.findByTestId("pr-closed");
  expect(closed.textContent).not.toContain("next push");
  expect(closed.textContent).toContain("reviewed only when mentioned");
});

it("never swallows a refused cancel: the backend's reason stays in the dialog and on the page", async () => {
  mocks.run.mockResolvedValue(detail({ status: "running", autofix: undefined }));
  mocks.cancel.mockRejectedValue(
    Object.assign(
      new Error("This review is already being posted to GitHub and can no longer be cancelled."),
      { status: 409 },
    ),
  );
  mount();
  fireEvent.click(await screen.findByTestId("cancel-run"));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByTestId("cancel-explained").textContent).toContain(
    "If Ditto is already posting to GitHub, it can no longer be cancelled",
  );
  expect(within(dialog).getByRole("button", { name: "Keep it running" })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel review" }));
  await waitFor(() =>
    expect(within(dialog).getByRole("alert").textContent).toContain("already being posted"),
  );
  expect((await screen.findByTestId("cancel-refused")).textContent).toContain(
    "Not cancelled: This review is already being posted",
  );
});

it("splits a run's cost between the review and verifier models", async () => {
  mocks.run.mockResolvedValue(
    detail(
      { chargedCredits: 65_150_000, creditsPerDollar: 1e9 },
      {
        costUsd: 0.06515,
        inputTokens: 33_000,
        outputTokens: 2_100,
        usage: {
          review: { inputTokens: 24_000, outputTokens: 1_600, costUsd: 0.064 },
          verify: { inputTokens: 9_000, outputTokens: 500, costUsd: 0.00115 },
        },
      },
    ),
  );
  mount();
  const facts = await screen.findByTestId("run-facts");
  const providerLink = within(facts).getByRole("link", {
    name: "Current endpoint provider performance",
  });
  expect(providerLink.getAttribute("href")).toBe("/endpoints/ep?tab=activity&view=providers");
  expect(facts.textContent).toContain("all endpoint traffic");
  expect(facts.textContent).toContain("Review cost");
  expect(facts.textContent).toContain("24,000 in · 1,600 out");
  expect(facts.textContent).toContain("Verifier cost");
  expect(screen.getByTestId("figure-cost").textContent).toContain("verifier $0.0012");
});

it("posts a withheld finding the backend marks canPost, once, and says why a post was refused", async () => {
  const held = f({
    id: "held-1",
    status: "withheld",
    withheldReason: "below_confidence",
    confidence: 55,
    title: "Retry-After is missing",
    canPost: true,
  });
  const stale = f({
    id: "held-2",
    status: "withheld",
    withheldReason: "below_severity",
    canPost: true,
  });
  const plain = f({ id: "held-3", status: "withheld", withheldReason: "rejected_by_verifier" });
  mocks.run.mockResolvedValue(detail({}, { findings: [held, stale, plain] }));
  let resolve: (value: unknown) => void = () => undefined;
  mocks.postFinding.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  mount();
  await screen.findAllByTestId("finding");
  // Looked up each time: a post re-renders the list from the updated detail.
  const card = (id: string) =>
    screen.getAllByTestId("finding").find((el) => el.dataset.findingId === id)!;
  // Withheld findings start folded: open them.
  for (const id of ["held-1", "held-2", "held-3"])
    fireEvent.click(card(id).querySelector(".rv-finding-toggle")!);
  // Only what the backend marks postable offers the button.
  expect(within(card("held-3")).queryByTestId("post-finding")).toBeNull();
  fireEvent.click(within(card("held-1")).getByTestId("post-finding"));
  expect(await screen.findByTestId("post-confirm-autofix")).toBeTruthy();
  expect(screen.getByTestId("post-confirm-autofix").textContent).toContain(
    "@ditto fix and autofix never commit it",
  );
  const dialogOf = () => screen.getByTestId("post-confirm-autofix").closest("dialog")!;
  const confirmButton = within(dialogOf() as HTMLElement).getByRole("button", {
    name: "Post to PR",
  });
  fireEvent.click(confirmButton);
  fireEvent.click(confirmButton);
  resolve({
    runId: "run-1",
    findingId: "held-1",
    commentUrl: "https://github.com/o/r/pull/482#discussion_r1",
    postedBy: { name: "Pat Lee" },
    postedAt: new Date().toISOString(),
    alreadyPosted: false,
    summaryUpdated: false,
  });
  await waitFor(() => expect(mocks.postFinding).toHaveBeenCalledTimes(1));
  expect(mocks.postFinding).toHaveBeenCalledWith("", "run-1", "held-1");
  // A stale head: the reason, and a review of the latest push.
  mocks.postFinding.mockRejectedValueOnce(
    Object.assign(new Error("This review is for an older commit; review the latest push first."), {
      status: 409,
      code: "review_stale_head",
    }),
  );
  await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByTestId("post-confirm-autofix")).toBeNull());
  if (!within(card("held-2")).queryByTestId("post-finding"))
    fireEvent.click(card("held-2").querySelector(".rv-finding-toggle")!);
  fireEvent.click(within(card("held-2")).getByTestId("post-finding"));
  await screen.findByTestId("post-confirm-autofix");
  fireEvent.click(within(dialogOf() as HTMLElement).getByRole("button", { name: "Post to PR" }));
  await waitFor(() =>
    expect(within(card("held-2")).getByTestId("post-error").textContent).toContain(
      "review the latest push first",
    ),
  );
  expect(within(card("held-2")).getByTestId("post-review-latest")).toBeTruthy();
});

it("never offers to post an unverified finding, and says why", async () => {
  // A low score the verifier confirmed is postable (the backend marks it
  // canPost); one it couldn't confirm, or never answered for, is not
  // (CONTRACT.md "Never postable"), and the card says why.
  const verifiedLow = f({
    id: "held-v",
    status: "withheld",
    withheldReason: "below_confidence",
    confidence: 58,
    canPost: true,
  });
  const unverified = f({
    id: "held-u",
    status: "withheld",
    withheldReason: "below_confidence",
    confidence: 58,
    verification: { kind: "unverified", reason: "Could not confirm." },
  });
  const noVerdict = f({
    id: "held-n",
    status: "withheld",
    withheldReason: "comment_limit",
    confidence: 0,
    verification: undefined as never,
  });
  mocks.run.mockResolvedValue(detail({}, { findings: [verifiedLow, unverified, noVerdict] }));
  mount();
  await screen.findAllByTestId("finding");
  const card = (id: string) =>
    screen.getAllByTestId("finding").find((el) => el.dataset.findingId === id)!;
  for (const id of ["held-v", "held-u", "held-n"])
    if (
      !within(card(id)).queryByTestId("post-finding") &&
      !within(card(id)).queryByTestId("not-postable")
    )
      fireEvent.click(card(id).querySelector(".rv-finding-toggle")!);
  expect(within(card("held-v")).getByTestId("post-finding")).toBeTruthy();
  for (const id of ["held-u", "held-n"]) {
    expect(within(card(id)).queryByTestId("post-finding")).toBeNull();
    expect(within(card(id)).getByTestId("not-postable").textContent).toContain(
      "Ditto couldn't verify this finding, so it can't be posted.",
    );
  }
  expect(within(card("held-u")).getByTestId("not-postable").textContent).toContain(
    "The verifier scored it 58% but couldn't confirm it.",
  );
});

it("says who cancelled a run, and an attempt", async () => {
  mocks.run.mockResolvedValue({
    ...detail({
      status: "cancelled",
      error: "Cancelled from the console",
      cancelledBy: { name: "Pat Lee" },
    }),
  });
  mount();
  expect((await screen.findByTestId("cancelled-by")).textContent).toContain("Cancelled by Pat Lee");
});

it("shows a post Ditto is still confirming as pending, with no retry, until it lands", async () => {
  const held = f({
    id: "held-p",
    status: "withheld",
    withheldReason: "below_confidence",
    confidence: 55,
    title: "Burst boundary is off by one",
    canPost: true,
  });
  mocks.run.mockResolvedValueOnce(detail({}, { findings: [held] }));
  // After the 202: the backend flags it pending, then shows it posted.
  mocks.run.mockResolvedValueOnce(
    detail({}, { findings: [{ ...held, canPost: false, postPending: true }] }),
  );
  mocks.run.mockResolvedValue(
    detail(
      {},
      {
        findings: [
          {
            ...held,
            canPost: false,
            status: "posted",
            withheldReason: "",
            commentUrl: "https://github.com/o/r/pull/482#discussion_r9",
            postedBy: { name: "Pat Lee" },
          },
        ],
      },
    ),
  );
  mocks.postFinding.mockResolvedValue({
    runId: "run-1",
    findingId: "held-p",
    code: "review_finding_post_pending",
    status: "pending",
    retryAfterMs: 1000,
  });
  mount();
  await screen.findAllByTestId("finding");
  const card = () =>
    screen.getAllByTestId("finding").find((el) => el.dataset.findingId === "held-p")!;
  fireEvent.click(card().querySelector(".rv-finding-toggle")!);
  fireEvent.click(within(card()).getByTestId("post-finding"));
  await screen.findByTestId("post-confirm-autofix");
  const dialog = screen.getByTestId("post-confirm-autofix").closest("dialog") as HTMLElement;
  fireEvent.click(within(dialog).getByRole("button", { name: "Post to PR" }));
  await waitFor(() =>
    expect(within(card()).getByTestId("post-pending").textContent).toContain(
      "Posting… Ditto is still confirming the comment",
    ),
  );
  // No second post and no retry while it is pending.
  expect(within(card()).queryByTestId("post-finding")).toBeNull();
  expect(within(card()).queryByTestId("post-retry")).toBeNull();
  expect(mocks.postFinding).toHaveBeenCalledTimes(1);
  // The view from before the post still says postable: that is no answer,
  // so it stays pending (no "not posted"), and it lands once Ditto confirms,
  // read again after retryAfterMs.
  await waitFor(() => expect(within(card()).getByTestId("posted-by")).toBeTruthy(), {
    timeout: 5_000,
  });
  expect(document.body.textContent).not.toContain("was not posted");
  // The refetch shows who posted it; the checker settles the pending state
  // on its own read, which can land a tick later under load.
  await waitFor(() => expect(within(card()).queryByTestId("post-pending")).toBeNull(), {
    timeout: 5_000,
  });
  expect(mocks.postFinding).toHaveBeenCalledTimes(1);
});

it("renders a member's sparse, code-hidden payload, with a code-free agent prompt and the honest route", async () => {
  mocks.manage = () => false;
  // An organization member: its owners are who to ask.
  mocks.company = () => "org";
  mocks.members.mockResolvedValue([
    {
      id: "1",
      userUid: "u1",
      email: "pat@omni.test",
      name: "Pat Lee",
      handle: "pat",
      role: "owner",
      status: "active",
      createdAt: "",
    },
  ]);
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  mocks.run.mockResolvedValue({
    ...detail({ codeHidden: true }),
    // A defensive fixture: the fewest fields a member's finding can carry.
    result: {
      findings: [
        {
          id: "m1",
          path: "pkg/a.go",
          line: 4,
          body: "The map is never initialised.\n\n*(code hidden: ask an organization manager, or open the pull request on GitHub)*",
          commentUrl: "https://github.com/o/r/pull/482#discussion_r1",
        },
      ],
    },
  });
  mount();
  const card = await screen.findByTestId("finding");
  const toggle = card.querySelector<HTMLElement>(".rv-finding-toggle");
  if (toggle && !card.classList.contains("open")) fireEvent.click(toggle);
  expect(within(card).getByTestId("feedback-honest").textContent).toContain(
    "Reply on the GitHub thread",
  );
  fireEvent.click(within(card).getByTestId("copy-agent-prompt"));
  await waitFor(() => expect(writeText).toHaveBeenCalled());
  const prompt = String(writeText.mock.calls.at(-1)![0]);
  expect(prompt).toContain("Location: pkg/a.go:4");
  expect(prompt).not.toContain("```");
  expect(within(card).queryByTestId("dismiss-finding")).toBeNull();
  // Round 11 member M1/M2: the ask carries everything a manager needs, and
  // says Ditto doesn't read GitHub replies.
  const honest = within(card).getByTestId("feedback-honest");
  expect(honest.textContent).toContain("Ditto doesn't read replies on GitHub yet.");
  await waitFor(() => expect(honest.querySelector('a[href^="mailto:"]')).toBeTruthy());
  const mail = decodeURIComponent(
    honest.querySelector<HTMLAnchorElement>('a[href^="mailto:"]')!.getAttribute("href")!,
  );
  expect(mail).toContain("Please dismiss a Ditto Review finding: omniaura/router-api#482");
  expect(mail).toContain("Where: omniaura/router-api#482, pkg/a.go:4");
  expect(mail).toContain("On GitHub: https://github.com/o/r/pull/482#discussion_r1");
  expect(mail).toContain("Please dismiss: <reason>");
});

it("dismisses with a counted reason, warns that @mentions notify nobody, and keeps an earlier dismissal", async () => {
  const onGitHub = f({
    id: "d1",
    title: "Possible XSS through innerHTML",
    commentUrl: "https://github.com/o/r/pull/482#discussion_r7",
    canDismiss: true,
  } as never);
  const never = f({
    id: "d2",
    status: "withheld",
    withheldReason: "below_severity",
    canDismiss: true,
  } as never);
  mocks.run.mockResolvedValue(detail({}, { findings: [onGitHub, never] }));
  mocks.dismissFinding.mockResolvedValue({
    alreadyDismissed: true,
    dismissal: { dismissedBy: { name: "Jo Park" }, reason: "Duplicate" },
  });
  mount();
  await screen.findAllByTestId("finding");
  const card = (id: string) =>
    screen.getAllByTestId("finding").find((el) => el.dataset.findingId === id)!;
  const open = (id: string) => {
    if (!within(card(id)).queryByTestId("dismiss-finding"))
      fireEvent.click(card(id).querySelector(".rv-finding-toggle")!);
  };
  // A finding that was never posted: nothing is promised on GitHub.
  open("d2");
  fireEvent.click(within(card("d2")).getByTestId("dismiss-finding"));
  const dialog = () => screen.getByTestId("dismiss-reason").closest("dialog") as HTMLElement;
  await screen.findByTestId("dismiss-reason");
  expect(dialog().textContent).toContain(
    "This finding isn't on GitHub, so nothing is posted there",
  );
  expect(dialog().textContent).not.toContain("an @mention notifies nobody");
  fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByTestId("dismiss-reason")).toBeNull());
  // On GitHub: the @mention note, a counter that blocks instead of truncating.
  open("d1");
  fireEvent.click(within(card("d1")).getByTestId("dismiss-finding"));
  const reason = (await screen.findByTestId("dismiss-reason")) as HTMLTextAreaElement;
  expect(dialog().textContent).toContain("an @mention notifies nobody");
  fireEvent.input(reason, { target: { value: "x".repeat(501) } });
  expect(screen.getByTestId("dismiss-count").textContent).toContain(
    "501 / 500 characters: shorten it to dismiss",
  );
  fireEvent.click(within(dialog()).getByRole("button", { name: "Dismiss finding" }));
  await waitFor(() =>
    expect(dialog().textContent).toContain("Keep the reason to 500 characters or fewer."),
  );
  expect(mocks.dismissFinding).not.toHaveBeenCalled();
  // Typing again clears the refusal; a valid reason is sent once, whole.
  fireEvent.input(reason, { target: { value: "  Not a real bug @jo  " } });
  expect(dialog().textContent).not.toContain("Keep the reason to 500 characters");
  fireEvent.click(within(dialog()).getByRole("button", { name: "Dismiss finding" }));
  await waitFor(() => expect(mocks.dismissFinding).toHaveBeenCalledTimes(1));
  expect(mocks.dismissFinding).toHaveBeenCalledWith("", "run-1", "d1", "Not a real bug @jo");
  // Someone else dismissed it first: the run is read again, theirs stands.
  await waitFor(() => expect(mocks.run.mock.calls.length).toBeGreaterThanOrEqual(2));
});

it("round 12 lead D11: a half-typed dismiss reason comes back after the dialog closes (or a reload)", async () => {
  sessionStorage.clear();
  const posted = f({
    id: "keep",
    commentUrl: "https://github.com/o/r/pull/482#discussion_r3",
    canDismiss: true,
  } as never);
  mocks.run.mockResolvedValue(detail({}, { findings: [posted] }));
  mount();
  const card = await screen.findByTestId("finding");
  if (!within(card).queryByTestId("dismiss-finding"))
    fireEvent.click(card.querySelector(".rv-finding-toggle")!);
  fireEvent.click(within(card).getByTestId("dismiss-finding"));
  fireEvent.input(await screen.findByTestId("dismiss-reason"), {
    target: { value: "Half a reason" },
  });
  const dialog = screen.getByTestId("dismiss-reason").closest("dialog") as HTMLElement;
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByTestId("dismiss-reason")).toBeNull());
  fireEvent.click(within(screen.getByTestId("finding")).getByTestId("dismiss-finding"));
  const again = (await screen.findByTestId("dismiss-reason")) as HTMLTextAreaElement;
  expect(again.value).toBe("Half a reason");
  expect(screen.getByTestId("dismiss-draft-restored")).toBeTruthy();
  expect(mocks.dismissFinding).not.toHaveBeenCalled();
});

type StreamOptions = {
  onOpen?: () => void;
  onEvent: (event: string, data: string, id: string) => void;
  onError?: (error: unknown) => number | undefined;
};

const traceEvents = [
  { seq: 1, type: "attempt", attempt: 1 },
  {
    seq: 2,
    t: 1,
    type: "plan",
    plan: {
      lenses: ["correctness", "security, data and concurrency", "contracts across files"],
      concurrency: 8,
      files: [
        {
          path: "pkg/ratelimit/limiter.go",
          additions: 60,
          deletions: 2,
          tier: "high",
          lenses: 3,
          hunks: [[40, 100]],
        },
        {
          path: "pkg/ratelimit/limiter_test.go",
          additions: 40,
          deletions: 0,
          tier: "low",
          lenses: 1,
          hunks: [[1, 40]],
        },
      ],
    },
  },
  {
    seq: 3,
    t: 2,
    type: "agent.start",
    agent: "L0:pkg/ratelimit/limiter.go",
    lens: 0,
    paths: ["pkg/ratelimit/limiter.go"],
  },
  {
    seq: 4,
    t: 2,
    type: "agent.start",
    agent: "L1:pkg/ratelimit/limiter.go",
    lens: 1,
    paths: ["pkg/ratelimit/limiter.go"],
  },
  {
    seq: 5,
    t: 2,
    type: "agent.start",
    agent: "L0:pkg/ratelimit/limiter_test.go",
    lens: 0,
    paths: ["pkg/ratelimit/limiter_test.go"],
  },
  {
    seq: 6,
    t: 3,
    type: "agent.tool",
    agent: "L0:pkg/ratelimit/limiter.go",
    tool: "file_read",
    path: "pkg/ratelimit/limiter.go",
    line: 57,
  },
  {
    seq: 7,
    t: 4,
    type: "agent.finding",
    agent: "L1:pkg/ratelimit/limiter.go",
    path: "pkg/ratelimit/limiter.go",
    line: 57,
    severity: "critical",
  },
  {
    seq: 8,
    t: 5,
    type: "agent.end",
    agent: "L0:pkg/ratelimit/limiter_test.go",
    outcome: "completed",
  },
];

it("shows the live swarm of review agents from the run's event stream", async () => {
  mocks.run.mockResolvedValue(
    detail(
      { status: "running", startedAt: new Date().toISOString(), autofix: undefined },
      { findings: [], summary: undefined, context: undefined },
    ),
  );
  let options: StreamOptions | undefined;
  mocks.stream.mockImplementation((_path: string, opts: unknown) => {
    options = opts as StreamOptions;
    options.onOpen?.();
    return new Promise<void>(() => {});
  });
  mount();
  await screen.findByTestId("run-waiting");
  await waitFor(() => expect(options).toBeDefined());
  expect(mocks.stream.mock.calls[0]![0]).toBe("/events//run-1");
  options!.onEvent("events", JSON.stringify({ events: traceEvents }), "8");
  const swarm = await screen.findByTestId("run-swarm");
  await waitFor(() => expect(screen.getByTestId("swarm-running").textContent).toBe("2"));
  expect(swarm.dataset.source).toBe("events");
  expect(screen.getAllByTestId("swarm-file").map((el) => el.textContent)).toEqual([
    "pkg/ratelimit/limiter.go",
    "pkg/ratelimit/limiter_test.go",
  ]);
  // Three lenses × two files, the test file in the first lens only.
  const cells = screen.getAllByTestId("swarm-cell");
  expect(cells.map((c) => c.dataset.state)).toEqual([
    "running",
    "running",
    "none",
    "done",
    "none",
    "none",
  ]);
  expect(screen.getAllByTestId("swarm-mark")).toHaveLength(1);
  expect(screen.getByTestId("swarm-candidates").textContent).toBe("1");
  expect(screen.getByTestId("run-rail").querySelector("[aria-current=step]")!.textContent).toBe(
    "Reviewing",
  );
  // The verifier's phase moves the rail on, which the poll alone never did.
  options!.onEvent(
    "events",
    JSON.stringify({ events: [{ seq: 9, t: 6, type: "phase", phase: "verify" }] }),
    "9",
  );
  await waitFor(() =>
    expect(screen.getByTestId("run-rail").querySelector("[aria-current=step]")!.textContent).toBe(
      "Verifying",
    ),
  );
  // A status frame refetches the run straight away.
  const calls = mocks.run.mock.calls.length;
  options!.onEvent("status", JSON.stringify({ status: "publishing" }), "");
  await waitFor(() => expect(mocks.run.mock.calls.length).toBeGreaterThan(calls));
});

it("keeps the step list when the backend has no event stream", async () => {
  mocks.run.mockResolvedValue(
    detail(
      { status: "running", startedAt: new Date().toISOString(), autofix: undefined },
      { findings: [], summary: undefined, context: undefined },
    ),
  );
  mocks.stream.mockImplementation((_path: string, opts: unknown) => {
    return new Promise<void>((_resolve, reject) => {
      try {
        (opts as StreamOptions).onError?.(new APIError(404, "Not Found"));
      } catch (error) {
        reject(error);
      }
    });
  });
  mount();
  const waiting = await screen.findByTestId("run-waiting");
  expect(waiting.querySelector(".rv-timeline")).toBeTruthy();
  expect(screen.queryByTestId("run-swarm")).toBeNull();
});

it("shows how a finished run's agents split the diff, from its recorded timings", async () => {
  mocks.run.mockResolvedValue(
    detail(
      {},
      {
        passes: 2,
        timings: {
          setupSeconds: 3,
          indexSeconds: 1,
          groups: [
            {
              lens: 0,
              paths: ["pkg/ratelimit/limiter.go"],
              queuedSeconds: 0,
              runSeconds: 40,
              calls: 8,
              outcome: "completed",
            },
            {
              lens: 1,
              paths: ["pkg/ratelimit/limiter.go"],
              queuedSeconds: 2,
              runSeconds: 35,
              calls: 7,
              outcome: "completed",
            },
            {
              lens: 0,
              paths: ["pkg/ratelimit/middleware.go"],
              queuedSeconds: 1,
              runSeconds: 22,
              calls: 5,
              outcome: "completed",
            },
          ],
        },
      },
    ),
  );
  mount();
  const card = await screen.findByTestId("run-trace");
  expect(card.textContent).toContain("How Ditto reviewed this");
  expect(within(card).getByTestId("run-swarm").dataset.source).toBe("timings");
  expect(within(card).getByTestId("swarm-agents").textContent).toBe("3");
  expect(card.textContent).toContain("up to 3 at once");
  // On a phone the card is below every finding: the jump row links it.
  const jumpAgents = screen.getByTestId("jump-agents");
  expect(jumpAgents.getAttribute("href")).toBe("#rv-trace");
  expect(jumpAgents.textContent).toContain("3");
  expect(card.id).toBe("rv-trace");
  // First in the main column, ahead of the summary and the findings.
  const findingsCard = document.getElementById("rv-findings")!;
  expect(
    card.compareDocumentPosition(findingsCard) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

it("says a skipped attempt spent nothing, and draws no earlier attempt's agents (DITTO-694)", async () => {
  // A retry of the same head, refused by a budget before the engine ran.
  mocks.run.mockResolvedValue({
    ...detail(
      { status: "skipped", autofix: undefined, attempts: 1, chargedCredits: 0 },
      { findings: [], summary: undefined, context: undefined, timings: undefined },
    ),
    attempts: [
      {
        attempt: 1,
        status: "completed",
        chargedCredits: 500_000_000,
        startedAt: new Date(Date.now() - 3_600_000).toISOString(),
        summary: { findings: 0, posted: 0, withheld: 0, maxSeverity: "", reproduced: 0 },
        result: { findings: [] },
      },
    ],
  });
  // Events are stored per run: the stream still holds attempt 1's swarm.
  let streamed = false;
  mocks.stream.mockImplementation(async (_path: string, opts: unknown) => {
    const o = opts as StreamOptions;
    o.onOpen?.();
    o.onEvent("events", JSON.stringify({ events: traceEvents }), "8");
    o.onEvent("done", JSON.stringify({ status: "skipped" }), "");
    streamed = true;
  });
  mount();
  const note = await screen.findByTestId("same-head");
  expect(note.textContent).toContain(
    "This attempt was skipped before Ditto reviewed anything; nothing was spent.",
  );
  expect(note.textContent).not.toMatch(/spent a new budget/);
  await waitFor(() => expect(streamed).toBe(true));
  // Let the trace fold its frame (rAF or its 250 ms timer).
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(screen.queryByTestId("run-trace")).toBeNull();
  expect(screen.queryByTestId("jump-agents")).toBeNull();
});

it("keeps duplicates collapsed in the same review out of the headline, earlier comments and pending fixes (DITTO-694)", async () => {
  const fix = { existingCode: "x := 1", suggestion: "x := 2", startLine: 57 };
  mocks.run.mockResolvedValue(
    detail(
      { autofix: undefined },
      {
        findings: [
          f({ id: "kept", title: "Bucket never refills", issueKey: "bucket_refill", ...fix }),
          f({
            id: "merged-1",
            title: "Refill window never resets",
            issueKey: "refill_window",
            status: "duplicate",
            collapsed: true,
            ...fix,
          }),
          f({
            id: "merged-2",
            title: "Refill counter is stale",
            issueKey: "refill_counter",
            status: "duplicate",
            collapsed: true,
            ...fix,
          }),
        ],
      },
    ),
  );
  mount();
  const headline = await screen.findByTestId("public-headline");
  expect(headline.dataset.count).toBe("1");
  expect(headline.textContent).toContain("counts 1 issue");
  expect(screen.queryByTestId("public-earlier")).toBeNull();
  expect(screen.queryByTestId("public-earlier-uncounted")).toBeNull();
  expect(screen.getByTestId("public-merged").textContent).toContain(
    "merged into another finding in this review",
  );
  expect(screen.getByTestId("patch-contents").textContent).toBe("1 fix not yet applied");
  expect(screen.getAllByTestId("finding-merged")).toHaveLength(2);
});

// Run df7bfdee on be-3377: the engine's collapsed duplicate carried its
// posted primary's id, and every card read "Merged into another finding".
it("keeps a posted finding's card when a collapsed duplicate shares its id (DITTO-694)", async () => {
  mocks.run.mockResolvedValue(
    detail(
      { autofix: undefined },
      {
        findings: [
          f({ id: "f_885041ce859b", title: "Discount applied twice", issueKey: "discount_twice" }),
          f({
            id: "f_9ad9b502d291",
            title: "Discount rounds up",
            issueKey: "discount_round",
            status: "duplicate",
            collapsed: true,
          }),
          f({
            id: "f_885041ce859b",
            title: "Discount applied twice again",
            issueKey: "discount_twice",
            status: "duplicate",
            collapsed: true,
          }),
        ],
      },
    ),
  );
  mount();
  await screen.findByTestId("public-headline");
  expect(screen.getAllByTestId("finding-merged")).toHaveLength(2);
  expect(screen.getAllByText("Inline on the PR")).toHaveLength(1);
});

// DITTO-798: attempt 3 was skipped for the monthly budget and cost exactly
// nothing, but total minus earlier attempts left ~1e-18 in floating point, so
// the page said "<$0.0001" and "Every attempt is billed".
it("says a zero-cost skipped attempt was not billed (DITTO-798)", async () => {
  const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const done = { findings: 0, posted: 0, withheld: 0, maxSeverity: "", reproduced: 0 };
  mocks.run.mockResolvedValue({
    ...detail(
      {
        status: "skipped",
        autofix: undefined,
        attempts: 2,
        chargedCredits: 15_327_439,
        creditsPerDollar: 1_000_000_000,
      },
      { findings: [], summary: undefined, context: undefined, timings: undefined },
    ),
    attempts: [
      {
        attempt: 1,
        status: "completed",
        chargedCredits: 8_968_951,
        startedAt: at(2),
        summary: done,
        result: { findings: [] },
      },
      {
        attempt: 2,
        status: "completed",
        chargedCredits: 6_358_488,
        startedAt: at(1),
        summary: done,
        result: { findings: [] },
      },
    ],
  });
  mount();
  const note = await screen.findByTestId("attempt-note");
  expect(note.textContent).toContain("was not billed ($0.00)");
  expect(note.textContent).not.toContain("<$0.0001");
  expect(note.textContent).not.toContain("Every attempt is billed");
  const tile = screen.getByTestId("figure-cost").textContent ?? "";
  expect(tile).toContain("not billed this attempt ($0.00)");
  expect(tile).not.toContain("<$0.0001");
});

// DITTO-798: with the repository paused, the run page still offered Retry and
// the backend queued attempt 4. Retry is withheld with resume guidance.
it("offers no retry on a paused repository and says to resume it (DITTO-798)", async () => {
  mocks.list.mockResolvedValue({
    repositories: [{ ...repository, enabled: false }],
    runs: [],
    beta: true,
  });
  mocks.run.mockResolvedValue({
    ...detail(
      { status: "skipped", autofix: undefined },
      { findings: [], summary: undefined, context: undefined, timings: undefined },
    ),
    repository: { ...repository, enabled: false },
  });
  mount();
  const note = await screen.findByTestId("retry-paused");
  expect(note.textContent).toContain("Resume reviews for this repository first");
  expect(screen.queryByTestId("retry-run")).toBeNull();
  expect(mocks.retry).not.toHaveBeenCalled();
});

// Review on console#143: with no recorded cost, the attempt is not itemized;
// it is never claimed to be free.
it("never calls an attempt with an unrecorded cost not billed (DITTO-798)", async () => {
  const done = { findings: 0, posted: 0, withheld: 0, maxSeverity: "", reproduced: 0 };
  mocks.run.mockResolvedValue({
    ...detail(
      {
        status: "failed",
        autofix: undefined,
        attempts: 1,
        chargedCredits: undefined,
        creditsPerDollar: undefined,
      },
      { findings: [], summary: undefined, context: undefined, timings: undefined },
    ),
    attempts: [
      {
        attempt: 1,
        status: "completed",
        startedAt: new Date().toISOString(),
        summary: done,
        result: { findings: [] },
      },
    ],
  });
  mount();
  const note = await screen.findByTestId("attempt-note");
  expect(note.textContent).not.toContain("not billed");
  expect(note.textContent).toContain("not itemized");
});

it("offers Approve and run on a run held for contributor approval", async () => {
  mocks.run.mockResolvedValue(
    detail(
      {
        status: "skipped",
        skipKind: "approval_required",
        prAuthor: "nbaldwin1989",
        autofix: undefined,
        error:
          "@nbaldwin1989 is an outside contributor, and this repository requires a maintainer's approval before Ditto reviews their commits.",
      },
      { findings: undefined, summary: undefined },
    ),
  );
  mount();
  const notice = await screen.findByTestId("approval-required");
  expect(notice.textContent).toContain("@nbaldwin1989 is an outside contributor");
  expect(notice.textContent).toContain("Nothing was sent to a model or charged.");
  expect(notice.textContent).toContain("/ditto review");
  expect(notice.textContent).toContain("A new push needs approval again.");
  // Not the spend-skip advice: nothing re-checks a held run on its own.
  expect(screen.queryByTestId("skip-action")).toBeNull();
  const button = screen.getByTestId("retry-run");
  expect(button.textContent).toContain("Approve and run");
  fireEvent.click(button);
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("Approve the review of #482?");
  expect(dialog.textContent).toContain("is from an outside contributor");
  expect(within(dialog).getByTestId("retry-approval").textContent).toContain("9f03d7e");
  expect(mocks.retry).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Approve and run" }));
  await waitFor(() => expect(mocks.retry).toHaveBeenCalledWith("", "run-1"));
});

it("tells a member who cannot approve who can", async () => {
  mocks.manage = () => false;
  mocks.run.mockResolvedValue(
    detail(
      {
        status: "skipped",
        skipKind: "approval_required",
        autofix: undefined,
        error: "@sam is an outside contributor.",
      },
      { findings: undefined, summary: undefined },
    ),
  );
  mount();
  const notice = await screen.findByTestId("approval-required");
  expect(notice.textContent).toContain("A workspace manager can approve it here");
  expect(screen.queryByTestId("retry-run")).toBeNull();
});
