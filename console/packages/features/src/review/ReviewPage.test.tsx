import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSignal } from "solid-js";
import type { ReviewRepository, ReviewRun } from "@heyditto/api-client";
import { ConfirmHost } from "@heyditto/console-ui";
import { APIError } from "@heyditto/console-core";
import { requestRunsScroll } from "./context";
import { legacyHashTab, ReviewPage, type ReviewTab } from "./ReviewPage";

/** The overview is tabbed: a panel's controls are hidden until its tab is open. */
async function openTab(name: string) {
  fireEvent.click(await screen.findByRole("tab", { name: new RegExp(`^${name}`) }));
}

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  run: vi.fn(),
  githubStatus: vi.fn(),
  repositories: vi.fn(),
  createEndpoint: vi.fn(),
  save: vi.fn(),
  pulls: vi.fn(),
  reviewPull: vi.fn(),
  endpoints: vi.fn(),
  catalog: vi.fn(),
  members: vi.fn(),
  authorize: vi.fn(),
  company: (): string => "",
  manage: (): boolean => true,
}));
vi.mock("@heyditto/console-core", async (original) => ({
  ...(await original<typeof import("@heyditto/console-core")>()),
  useAuth: () => ({ user: () => ({ userID: "review-user" }) }),
  useWorkspace: () => ({
    companyId: () => mocks.company(),
    canManage: () => mocks.manage(),
    companies: () => [
      { id: "org-a", slug: "a", name: "Omni Aura", kind: "company", role: "member" },
    ],
    select: vi.fn(),
  }),
}));
vi.mock("@heyditto/api-client", async (original) => ({
  ...(await original<typeof import("@heyditto/api-client")>()),
  reviewAPI: mocks,
  inferenceAPI: { list: mocks.endpoints },
  modelCatalogAPI: { list: mocks.catalog },
  companyAPI: { members: mocks.members },
}));

const repository = (overrides: Partial<ReviewRepository> = {}): ReviewRepository => ({
  id: "repo-1",
  repoId: 1,
  companyId: null,
  fullName: "omniaura/router-api",
  endpointId: "ep-1",
  enabled: true,
  verify: true,
  reviewDrafts: false,
  instructions: "Scope queries.",
  budgetCents: 150,
  maxMinutes: 30,
  lastError: "",
  mode: "autofix",
  trigger: "auto",
  minSeverity: "medium",
  minConfidence: 80,
  maxComments: 10,
  postSummary: true,
  pathFilters: ["pkg/**"],
  pathInstructions: [{ path: "pkg/db/**", instructions: "Scope by owner." }],
  autofixCi: false,
  autofixMaxPushes: 3,
  ...overrides,
});
const now = Date.now();
const run = (overrides: Partial<ReviewRun>): ReviewRun => ({
  id: "run-1",
  repositoryId: "repo-1",
  prNumber: 482,
  headSha: "9f03d7e1b2c3",
  status: "completed",
  error: "",
  reviewUrl: "",
  createdAt: new Date(now - 3_600_000).toISOString(),
  startedAt: new Date(now - 3_600_000).toISOString(),
  finishedAt: new Date(now - 3_300_000).toISOString(),
  trigger: "poll",
  prTitle: "Add per-endpoint rate limiting",
  prAuthor: "sam",
  summary: { findings: 3, posted: 2, withheld: 1, maxSeverity: "critical", reproduced: 1 },
  chargedCredits: 430_000_000,
  creditsPerDollar: 1_000_000_000,
  result: {},
  ...overrides,
});

const navigate = vi.fn();
function mount(props: { tab?: ReviewTab } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(() => (
    <QueryClientProvider client={client}>
      <ReviewPage navigate={navigate} {...props} />
      <ConfirmHost />
    </QueryClientProvider>
  ));
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.company = () => "";
  mocks.manage = () => true;
  mocks.list.mockResolvedValue({ repositories: [], runs: [], beta: true });
  mocks.githubStatus.mockResolvedValue({ connected: true });
  mocks.repositories.mockResolvedValue({
    repos: [{ id: 1, fullName: "ditto-assistant/example", private: true }],
  });
  mocks.endpoints.mockResolvedValue({ endpoints: [] });
  mocks.catalog.mockResolvedValue([]);
  mocks.createEndpoint.mockResolvedValue({ id: "default-review" });
  mocks.save.mockImplementation(async (_company: string, input: { fullName: string }) => ({
    ...repository(),
    ...input,
    id: "saved-repo",
  }));
  mocks.pulls.mockResolvedValue({ pulls: [] });
  mocks.members.mockResolvedValue([
    {
      id: "1",
      userUid: "u1",
      email: "pat@x",
      name: "Pat Lee",
      handle: "pat",
      role: "owner",
      status: "active",
      createdAt: "",
    },
    {
      id: "2",
      userUid: "u2",
      email: "sam@x",
      name: "Sam Rivera",
      handle: "sam",
      role: "admin",
      status: "active",
      createdAt: "",
    },
    {
      id: "3",
      userUid: "u3",
      email: "jo@x",
      name: "Jo Park",
      handle: "jo",
      role: "member",
      status: "active",
      createdAt: "",
    },
  ]);
  mocks.authorize.mockResolvedValue({ url: "https://github.com/login", state: "s" });
});
afterEach(cleanup);

async function addRepository() {
  const add = await screen.findByTestId("review-add-repository");
  // Enabled once the GitHub connection is known.
  await waitFor(() => expect(add).toHaveProperty("disabled", false));
  fireEvent.click(add);
  await screen.findByRole("option", { name: /ditto-assistant\/example/ });
  fireEvent.change(screen.getByRole("listbox", { name: "Repositories you can access on GitHub" }), {
    target: { value: "ditto-assistant/example" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add and configure" }));
}

it("explains a plan refusal during personal setup without blaming workspace roles", async () => {
  mocks.createEndpoint.mockRejectedValue(
    new APIError(403, "Review is unavailable", "forbidden", {
      problem: "Ditto Review requires an active Flex, Plus, or Pro plan",
    }),
  );
  mount();
  await addRepository();
  expect(
    await screen.findByText("Ditto Review requires an active Flex, Plus, or Pro plan."),
  ).toBeTruthy();
  expect(screen.queryByText(/Only workspace managers/)).toBeNull();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("directs people refused by GitHub to their GitHub admin and installation request", async () => {
  mocks.save.mockRejectedValue(
    new APIError(400, "invalid Ditto Review configuration", "", {
      field: "fullName",
      problem: "Ditto could not link this repository.",
    }),
  );
  mount();
  await addRepository();
  expect(
    await screen.findByText(
      /Ditto couldn't save these settings: repository:.*Ask your GitHub organization admin to install Ditto Code/,
    ),
  ).toBeTruthy();
  const help = screen.getByTestId("add-github-admin-help");
  expect(help.textContent).toMatch(/ask your GitHub organization admin to install Ditto Code/);
  expect(
    within(help).getByRole("link", { name: "Install or request Ditto Code" }).getAttribute("href"),
  ).toBe("https://github.com/apps/ditto-code/installations/new");
});

it("filters and clears repository search without saving until a choice is submitted", async () => {
  mount();
  const add = await screen.findByTestId("review-add-repository");
  await waitFor(() => expect(add).toHaveProperty("disabled", false));
  fireEvent.click(add);
  await screen.findByRole("option", { name: /ditto-assistant\/example/ });
  const search = screen.getByRole("searchbox", { name: "Filter repositories" });
  const list = screen.getByRole("listbox", {
    name: "Repositories you can access on GitHub",
  }) as HTMLSelectElement;
  const allOptions = list.options.length;
  fireEvent.input(search, { target: { value: "EXAMPLE" } });
  expect(list.options).toHaveLength(2);
  expect(fireEvent.keyDown(search, { key: "Enter" })).toBe(false);
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.input(search, { target: { value: "unmatched" } });
  expect(screen.getByRole("option", { name: "No matches" })).toHaveProperty("disabled", true);
  fireEvent.input(search, { target: { value: "" } });
  expect(list.options).toHaveLength(allOptions);
  fireEvent.change(list, { target: { value: "ditto-assistant/example" } });
  fireEvent.click(screen.getByRole("button", { name: "Add and configure" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
});

it("adds a repository with the v2 defaults, then opens its settings", async () => {
  mount();
  await addRepository();
  expect(
    screen.getByText(
      /with a \$1\.00 budget and a time limit that scales with PR size, up to 45 minutes per review/,
    ),
  ).toBeTruthy();
  expect(screen.getByText(/requests changes on a high-severity finding/)).toBeTruthy();
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith("", {
      fullName: "ditto-assistant/example",
      endpointId: "default-review",
      // Round 13 (intended change, evaluator D1): added paused by default.
      enabled: false,
      verify: true,
      reviewDrafts: false,
      instructions: "",
      budgetCents: 100,
      maxMinutes: 45,
      scaleReviewWindow: true,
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
      // Off for a new repository (#3080's default): Ditto never writes to a branch until asked.
      allowFixCommand: false,
      // Verdicts on (the Omni Aura baseline): approve when clean, request changes at high.
      reviewVerdicts: true,
      blockingSeverity: "high",
    }),
  );
  expect(mocks.createEndpoint).toHaveBeenCalledWith("");
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("/review/repositories/saved-repo"));
});

it("lists repair PRs Ditto could not close, for managers only", async () => {
  const abandonedRepairs = [
    {
      fullName: "o/r",
      pullNumber: 12,
      branch: "ditto/ci-fix/11-abc",
      abandonedAt: new Date().toISOString(),
    },
    {
      fullName: "o/r",
      pullNumber: 0,
      branch: "ditto/ci-fix/13-def",
      abandonedAt: new Date().toISOString(),
    },
  ];
  mocks.list.mockResolvedValue({
    repositories: [repository()],
    runs: [],
    beta: true,
    abandonedRepairs,
  });
  mount();
  const notice = await screen.findByTestId("abandoned-repairs");
  expect(notice.textContent).toContain("Ditto couldn't close 2 stale repair pull requests");
  const links = notice.querySelectorAll("a");
  expect(links[0]!.getAttribute("href")).toBe("https://github.com/o/r/pull/12");
  // No number known: search the repository's PRs by branch.
  expect(links[1]!.getAttribute("href")).toContain("head%3Aditto%2Fci-fix%2F13-def");
  cleanup();
  mocks.manage = () => false;
  mocks.company = () => "org-a";
  mount();
  await screen.findAllByTestId("review-repository");
  expect(screen.queryByTestId("abandoned-repairs")).toBeNull();
});

it("keeps organization members read-only", async () => {
  mocks.company = () => "org-a";
  mocks.manage = () => false;
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [], beta: true });
  mount();
  expect((await screen.findByTestId("review-role")).textContent).toBe("member");
  // Members are told who can act, by name, and are never asked to connect GitHub.
  await waitFor(() =>
    expect(screen.getByTestId("review-managers").textContent).toBe(
      "Owners and admins: Pat Lee (@pat), Sam Rivera (@sam)",
    ),
  );
  expect(screen.queryByTestId("review-setup")).toBeNull();
  expect(screen.queryByText("Connect GitHub")).toBeNull();
  expect(screen.queryByTestId("review-add-repository")).toBeNull();
  expect(screen.queryByTestId("review-pull-request")).toBeNull();
  await openTab("Repositories");
  expect(await screen.findByRole("switch", { name: /^Reviews for / })).toHaveProperty(
    "disabled",
    true,
  );
  expect(mocks.list).toHaveBeenCalledWith("org-a");
});

it("discards an unfinished setup when the workspace changes", async () => {
  const [company, setCompany] = createSignal("");
  mocks.company = company;
  let resolve!: (value: { id: string }) => void;
  mocks.createEndpoint.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  mount();
  await addRepository();
  await waitFor(() => expect(mocks.createEndpoint).toHaveBeenCalled());
  setCompany("org-b");
  resolve({ id: "old-workspace-endpoint" });
  await waitFor(() => expect(mocks.list).toHaveBeenCalledWith("org-b"));
  expect(mocks.save).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Add and configure" })).toBeNull();
});

it("shows setup errors without claiming a save", async () => {
  mocks.createEndpoint.mockRejectedValue(new Error("No endpoint slots available"));
  mount();
  await addRepository();
  await screen.findByText("No endpoint slots available");
  expect(mocks.save).not.toHaveBeenCalled();
});

it("renders the KPI strip, repository cards and a filterable runs table", async () => {
  mocks.list.mockResolvedValue({
    repositories: [
      repository(),
      repository({
        id: "repo-2",
        fullName: "omniaura/docs-site",
        enabled: false,
        mode: "suggest",
        trigger: "mention",
        lastError: "Reinstall the GitHub App.",
      }),
    ],
    runs: [
      run({}),
      run({
        id: "run-2",
        repositoryId: "repo-2",
        prNumber: 88,
        prTitle: "Docs typo",
        status: "failed",
        trigger: "mention",
        chargedCredits: 0,
        summary: { findings: 0, posted: 0, withheld: 0, maxSeverity: "", reproduced: 0 },
      }),
    ],
    beta: true,
  });
  mount();
  expect((await screen.findByTestId("kpi-reviews")).textContent).toContain("2");
  expect(screen.getByTestId("kpi-posted").textContent).toContain("2");
  expect(screen.getByTestId("kpi-spend").textContent).toContain("$0.43");
  const cards = screen.getAllByTestId("review-repository");
  expect(cards).toHaveLength(2);
  expect(within(cards[0]!).getByText("Autofix")).toBeTruthy();
  // Round 13 (intended change, copy D14): a paused repository that also
  // lost the app's permission says both.
  expect(within(cards[1]!).getAllByText(/^Paused/).length).toBeGreaterThan(0);
  expect(within(cards[1]!).getByText("Mention (@ditto)")).toBeTruthy();
  expect(within(cards[1]!).getByText("Reinstall the GitHub App.")).toBeTruthy();

  expect(screen.getAllByTestId("review-run-row")).toHaveLength(2);
  fireEvent.change(screen.getByRole("combobox", { name: "Status" }), {
    target: { value: "failed" },
  });
  expect(screen.getAllByTestId("review-run-row").map((row) => row.dataset.runId)).toEqual([
    "run-2",
  ]);
  fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "" } });
  fireEvent.input(screen.getByTestId("runs-search"), { target: { value: "rate" } });
  expect(screen.getAllByTestId("review-run-row").map((row) => row.dataset.runId)).toEqual([
    "run-1",
  ]);
  fireEvent.input(screen.getByTestId("runs-search"), { target: { value: "" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Severity" }), {
    target: { value: "none" },
  });
  expect(screen.getAllByTestId("review-run-row").map((row) => row.dataset.runId)).toEqual([
    "run-2",
  ]);
  // Rows open the run in-app.
  fireEvent.click(within(screen.getByTestId("review-run-row")).getByRole("link"));
  expect(navigate).toHaveBeenCalledWith("/review/runs/run-2");
});

it("pauses a repository without dropping its v2 settings", async () => {
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [], beta: true });
  mount();
  await openTab("Repositories");
  fireEvent.click(await screen.findByRole("switch", { name: /^Reviews for / }));
  // Round 12: the switch asks first and says what pausing does.
  const ask = await screen.findByRole("button", { name: "Pause reviews" });
  expect(document.body.textContent).toContain("@ditto review and @ditto fix comments are ignored");
  fireEvent.click(ask);
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  // Only `enabled` changes: the v2 settings are left out, so the backend
  // keeps what is saved (and a concurrent edit of them survives).
  const body = mocks.save.mock.calls[0]![1];
  expect(body).toMatchObject({ enabled: false, fullName: "omniaura/router-api", budgetCents: 150 });
  for (const key of ["mode", "minConfidence", "pathFilters", "pathInstructions", "autofixCi"])
    expect(body).not.toHaveProperty(key);
});

it("keeps the switch on while pausing asks, and after Cancel", async () => {
  // Round 12 QA: a native checkbox flips on click before the confirm opens,
  // so a cancelled pause left the card reading "paused" when it wasn't.
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [], beta: true });
  mount();
  await openTab("Repositories");
  const toggle = (await screen.findByRole("switch", {
    name: /^Reviews for /,
  })) as HTMLInputElement;
  expect(toggle.checked).toBe(true);
  fireEvent.click(toggle);
  await screen.findByRole("button", { name: "Pause reviews" });
  expect(toggle.checked).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Pause reviews" })).toBeNull());
  expect(toggle.checked).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
});

it("starts a manual review from the open pull requests and opens the new run", async () => {
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [], beta: true });
  mocks.pulls.mockResolvedValue({
    pulls: [
      {
        number: 482,
        title: "Add per-endpoint rate limiting",
        author: "sam",
        draft: false,
        headSha: "9f03d7e",
        baseRef: "main",
        updatedAt: new Date().toISOString(),
        url: "",
      },
      {
        number: 477,
        title: "Drop legacy routes",
        author: "pat",
        draft: true,
        headSha: "1a2b3c4",
        baseRef: "main",
        updatedAt: new Date().toISOString(),
        url: "",
      },
    ],
  });
  mocks.reviewPull.mockResolvedValue({ runId: "new-run" });
  mount();
  await screen.findAllByTestId("review-repository");
  fireEvent.click(screen.getByTestId("review-pull-request"));
  // One repository: it is preselected and its open pull requests load.
  const pulls = await screen.findAllByTestId("open-pull");
  expect(pulls).toHaveLength(2);
  expect(mocks.pulls).toHaveBeenCalledWith("", "repo-1");
  expect(within(pulls[1]!).getByText("Draft")).toBeTruthy();
  fireEvent.input(screen.getByRole("searchbox", { name: "Filter open pull requests" }), {
    target: { value: "legacy" },
  });
  expect(screen.getAllByTestId("open-pull")).toHaveLength(1);
  // No catalog price for the endpoint's model: no "stops at" claim (round 10 M6).
  expect(screen.getByTestId("manual-cost").textContent).toContain(
    "Ditto couldn't confirm this model's price",
  );
  expect(screen.getByTestId("manual-cost").textContent).not.toContain("Ditto stops this review");
  fireEvent.click(screen.getByRole("button", { name: "Review #477 now" }));
  await waitFor(() => expect(mocks.reviewPull).toHaveBeenCalledWith("", "repo-1", 477));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("/review/runs/new-run"));
});

it("guides first run: connect, then add, then review, each blocked step saying why", async () => {
  mocks.githubStatus.mockResolvedValue({ connected: false });
  mount();
  const setup = await screen.findByTestId("review-setup");
  const state = (step: string) =>
    setup.querySelector(`[data-step="${step}"]`)?.getAttribute("data-state");
  expect(state("connect")).toBe("current");
  expect(screen.getByTestId("review-setup-add")).toHaveProperty("disabled", true);
  expect(within(setup).getByText("Connect GitHub first.")).toBeTruthy();
  expect(screen.getByTestId("review-setup-review")).toHaveProperty("disabled", true);
  expect(within(setup).getByText("Add a repository first.")).toBeTruthy();
  // The section button says why too, rather than sitting there disabled.
  expect(screen.getByTestId("review-add-repository")).toHaveProperty("disabled", true);
  expect(screen.getByText("Connect GitHub first.", { selector: "#review-add-why" })).toBeTruthy();
  // No dead-end primary button before there is anything to review.
  expect(screen.queryByTestId("review-pull-request")).toBeNull();
});

it("moves the checklist to the next step once GitHub is connected", async () => {
  mount();
  const setup = await screen.findByTestId("review-setup");
  await waitFor(() =>
    expect(setup.querySelector('[data-step="connect"]')?.getAttribute("data-state")).toBe("done"),
  );
  expect(setup.querySelector('[data-step="repository"]')?.getAttribute("data-state")).toBe(
    "current",
  );
  await waitFor(() =>
    expect(screen.getByTestId("review-setup-add")).toHaveProperty("disabled", false),
  );
  fireEvent.click(screen.getByTestId("review-setup-add"));
  expect(await screen.findByTestId("review-add-form")).toBeTruthy();
});

it("refuses a second review of a pull request that is already queued, and links to it", async () => {
  mocks.list.mockResolvedValue({
    repositories: [repository()],
    runs: [run({ id: "live-477", prNumber: 477, status: "queued" })],
    beta: true,
  });
  mocks.pulls.mockResolvedValue({
    pulls: [
      {
        number: 477,
        title: "Drop legacy routes",
        author: "pat",
        draft: false,
        headSha: "1a2b3c4",
        baseRef: "main",
        updatedAt: new Date().toISOString(),
        url: "",
      },
    ],
  });
  mount();
  await screen.findAllByTestId("review-repository");
  fireEvent.click(screen.getByTestId("review-pull-request"));
  const row = await screen.findByTestId("open-pull");
  expect(
    within(row).getByRole("button", { name: "#477 is already being reviewed" }),
  ).toHaveProperty("disabled", true);
  fireEvent.click(within(row).getByRole("link", { name: "View run" }));
  expect(navigate).toHaveBeenCalledWith("/review/runs/live-477");
});

it("reviews a pull request by number or pasted link, including ones not listed", async () => {
  mocks.list.mockResolvedValue({
    repositories: [repository(), repository({ id: "repo-2", fullName: "omniaura/docs-site" })],
    runs: [],
    beta: true,
  });
  mocks.reviewPull.mockResolvedValue({ runId: "by-link" });
  mount();
  await screen.findAllByTestId("review-repository");
  fireEvent.click(screen.getByTestId("review-pull-request"));
  const ref = await screen.findByTestId("manual-review-ref");
  fireEvent.input(ref, { target: { value: "https://github.com/acme/other/pull/9" } });
  expect(
    screen.getByText("acme/other is not set up for Ditto Review in this workspace."),
  ).toBeTruthy();
  expect(screen.getByTestId("manual-review-ref-submit")).toHaveProperty("disabled", true);
  // A link to a configured repository picks that repository.
  fireEvent.input(ref, {
    target: { value: "https://github.com/omniaura/docs-site/pull/91/files" },
  });
  const repoSelect = screen.getByTestId("manual-review-repository") as HTMLSelectElement;
  await waitFor(() => expect(repoSelect.value).toBe("repo-2"));
  fireEvent.click(screen.getByRole("button", { name: "Review #91" }));
  await waitFor(() => expect(mocks.reviewPull).toHaveBeenCalledWith("", "repo-2", 91));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("/review/runs/by-link"));
});

it("sends filter changes to the URL owner when one is given", async () => {
  const onFiltersChange = vi.fn();
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [run({})], beta: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(() => (
    <QueryClientProvider client={client}>
      <ReviewPage
        navigate={navigate}
        filters={{
          repositoryId: "",
          status: "failed",
          severity: "",
          trigger: "",
          author: "",
          query: "",
        }}
        onFiltersChange={onFiltersChange}
      />
    </QueryClientProvider>
  ));
  // The URL says failed, so the completed run is filtered out on arrival.
  expect(await screen.findByTestId("runs-empty")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox", { name: "Author" }), { target: { value: "sam" } });
  expect(onFiltersChange).toHaveBeenCalledWith(
    expect.objectContaining({ status: "failed", author: "sam" }),
  );
});

it("lets two repositories be paused at once without dropping either change", async () => {
  mocks.list.mockResolvedValue({
    repositories: [repository(), repository({ id: "repo-2", fullName: "omniaura/docs-site" })],
    runs: [],
    beta: true,
  });
  let release!: () => void;
  mocks.save.mockImplementationOnce(
    (_c: string, input: object) =>
      new Promise((resolve) => {
        release = () => resolve({ ...repository(), ...input });
      }),
  );
  mount();
  await openTab("Repositories");
  const toggles = await screen.findAllByRole("switch", { name: /^Reviews for / });
  fireEvent.click(toggles[0]!);
  fireEvent.click(await screen.findByRole("button", { name: "Pause reviews" }));
  // The first save is still in flight: busy, not disabled (a disabled
  // control drops keyboard focus), and a second toggle is ignored.
  await waitFor(() => expect(toggles[0]!.getAttribute("aria-busy")).toBe("true"));
  expect(toggles[0]).toHaveProperty("disabled", false);
  expect(toggles[1]).toHaveProperty("disabled", false);
  fireEvent.click(toggles[1]!);
  fireEvent.click(await screen.findByRole("button", { name: "Pause reviews" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.save.mock.calls.map((call) => call[1].fullName)).toEqual([
    "omniaura/router-api",
    "omniaura/docs-site",
  ]);
  release();
});

it("says where a searched PR lives when it is in another workspace", async () => {
  mocks.list.mockImplementation(async (companyId: string) =>
    companyId === "org-a"
      ? {
          repositories: [repository({ id: "org-repo" })],
          runs: [run({ id: "r57", prNumber: 57 })],
          beta: true,
        }
      : { repositories: [repository()], runs: [run({})], beta: true },
  );
  mount();
  fireEvent.input(await screen.findByTestId("runs-search"), { target: { value: "57" } });
  expect((await screen.findByTestId("runs-empty")).textContent).toContain(
    // Round 12: a search is named as a search, not "filters".
    'No reviews match "57" in Personal Ditto.',
  );
  const elsewhere = await screen.findByTestId("runs-elsewhere");
  expect(elsewhere.textContent).toContain("Omni Aura · 1");
});

it("shows spend by repository for the last 7 days and the mention command", async () => {
  mocks.list.mockResolvedValue({
    repositories: [
      repository(),
      repository({ id: "repo-2", fullName: "omniaura/docs-site", trigger: "mention" }),
    ],
    runs: [
      run({}),
      run({ id: "b", chargedCredits: 100_000_000 }),
      run({ id: "c", repositoryId: "repo-2", chargedCredits: 20_000_000 }),
      run({
        id: "old",
        createdAt: "2026-01-01T00:00:00Z",
        startedAt: "2026-01-01T00:00:00Z",
        finishedAt: "2026-01-01T00:05:00Z",
        chargedCredits: 9_000_000_000,
      }),
    ],
    beta: true,
  });
  mount();
  const rows = await screen.findAllByTestId("spend-row");
  expect(rows.map((row) => row.dataset.repositoryId)).toEqual(["repo-1", "repo-2"]);
  expect(rows[0]!.textContent).toContain("2 reviews");
  // One money format (cents; four places only under a cent): the amount cell
  // is exactly $0.53, never $0.5300 (the old four-place table format).
  expect(rows[0]!.querySelector(".rv-spend-usd")!.textContent).toBe("$0.53");
  const docs = screen.getAllByTestId("review-repository")[1]!;
  expect(within(docs).getByTestId("mention-command").textContent).toContain("@ditto review");
});

it("clears a stale error and names the repository when a PR does not exist", async () => {
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [], beta: true });
  mocks.reviewPull.mockRejectedValue(Object.assign(new Error("not open"), { status: 404 }));
  mount();
  await screen.findAllByTestId("review-repository");
  fireEvent.click(screen.getByTestId("review-pull-request"));
  fireEvent.input(await screen.findByTestId("manual-review-ref"), { target: { value: "9999" } });
  fireEvent.click(screen.getByTestId("manual-review-ref-submit"));
  const error = await screen.findByTestId("manual-review-error");
  expect(error.getAttribute("role")).toBe("alert");
  expect(error.textContent).toContain("PR #9999 was not found in omniaura/router-api");
  fireEvent.input(screen.getByTestId("manual-review-ref"), { target: { value: "12" } });
  expect(screen.queryByTestId("manual-review-error")).toBeNull();
});

it("labels spend with its range, counts failed attempts, and totals once", async () => {
  mocks.list.mockResolvedValue({
    repositories: [repository()],
    runs: [
      // Retried: attempt 1 failed at $0.97, attempt 2 finished for $0.03.
      run({ id: "retried", prNumber: 7, chargedCredits: 1_000_000_000, attempts: 1 }),
      run({
        id: "month",
        prNumber: 8,
        chargedCredits: 200_000_000,
        createdAt: new Date(now - 20 * 86_400_000).toISOString(),
        startedAt: new Date(now - 20 * 86_400_000).toISOString(),
        finishedAt: new Date(now - 20 * 86_400_000 + 300_000).toISOString(),
      }),
    ],
    beta: true,
  });
  mocks.run.mockResolvedValue({
    run: run({ id: "retried" }),
    result: {},
    repository: repository(),
    attempts: [{ attempt: 1, status: "failed", error: "timeout", chargedCredits: 970_000_000 }],
  });
  mount();
  expect((await screen.findByTestId("spend-range-label")).textContent).toBe("last 7 days");
  await waitFor(() => expect(screen.getByTestId("spend-waste").textContent).toContain("$0.97"));
  expect(mocks.run).toHaveBeenCalledWith("", "retried");
  expect(screen.getByTestId("spend-total").textContent).toContain("$1.00");
  fireEvent.change(screen.getByRole("combobox", { name: "Range" }), {
    target: { value: "30" },
  });
  expect(screen.getByTestId("spend-range-label").textContent).toBe("last 30 days");
  expect(screen.getByTestId("spend-total").textContent).toContain("$1.20");
  fireEvent.click(screen.getByTestId("spend-lines-toggle"));
  const lines = screen.getAllByTestId("spend-line");
  expect(lines.map((line) => line.dataset.wasted)).toEqual(["no", "yes", "no"]);
});

it("finds runs by repo#N, and the add flow asks when to review", async () => {
  mocks.list.mockResolvedValue({
    repositories: [repository(), repository({ id: "repo-2", fullName: "omniaura/console-web" })],
    runs: [run({}), run({ id: "cw", repositoryId: "repo-2", prNumber: 1307 })],
    beta: true,
  });
  mount();
  fireEvent.input(await screen.findByTestId("runs-search"), {
    target: { value: "console-web#1307" },
  });
  await waitFor(() =>
    expect(screen.getByTestId("runs-count").textContent).toBe("1 of 2 · any date"),
  );
  cleanup();
  mocks.list.mockResolvedValue({ repositories: [], runs: [], beta: true });
  mount();
  const add = await screen.findByTestId("review-add-repository");
  await waitFor(() => expect(add).toHaveProperty("disabled", false));
  fireEvent.click(add);
  await screen.findByRole("option", { name: /ditto-assistant\/example/ });
  fireEvent.change(screen.getByRole("listbox", { name: "Repositories you can access on GitHub" }), {
    target: { value: "ditto-assistant/example" },
  });
  fireEvent.click(screen.getByRole("radio", { name: /Only when mentioned/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add and configure" }));
  await waitFor(() => expect(mocks.save.mock.calls[0]![1]).toMatchObject({ trigger: "mention" }));
});

it("round 12: labels every repository public or private, and hides the monthly budget column where there is none", async () => {
  mocks.list.mockResolvedValue({
    repositories: [repository(), repository({ id: "repo-2", fullName: "omniaura/docs-site" })],
    runs: [],
    beta: true,
  });
  mount();
  const add = await screen.findByTestId("review-add-repository");
  await waitFor(() => expect(add).toHaveProperty("disabled", false));
  fireEvent.click(add);
  const option = await screen.findByRole("option", { name: /ditto-assistant\/example/ });
  expect(option.textContent).toMatch(/ · (public|private)$/);
  // No repository carries monthlyBudgetUsd here (a backend before #3075):
  // the compare table has no Monthly budget column at all.
  fireEvent.click(screen.getByText("Compare settings across these repositories"));
  const table = await screen.findByTestId("compare-settings");
  expect(table.textContent).not.toContain("Monthly budget");
});

it("opens on Reviews, and each tab shows its own panel", async () => {
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [run({})], beta: true });
  mount();
  const reviews = await screen.findByRole("tab", { name: /^Reviews/ });
  expect(reviews.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByTestId("panel-reviews").hidden).toBe(false);
  expect(screen.getByTestId("panel-spend").hidden).toBe(true);
  // The tiles are the tabs' index: Spend opens the Spend tab.
  fireEvent.click(await screen.findByTestId("kpi-spend"));
  expect(screen.getByTestId("panel-spend").hidden).toBe(false);
  expect(screen.getByTestId("panel-reviews").hidden).toBe(true);
  expect(screen.getByRole("tab", { name: /^Spend/ }).getAttribute("aria-selected")).toBe("true");
  // Arrow keys move along the tabs (the ARIA tabs pattern).
  fireEvent.keyDown(screen.getByRole("tab", { name: /^Spend/ }), { key: "ArrowRight" });
  expect(screen.getByTestId("panel-repositories").hidden).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: /^Repositories/ }));
});

it("scopes the figures to the repository chosen once for every tab", async () => {
  mocks.list.mockResolvedValue({
    repositories: [repository(), repository({ id: "repo-2", fullName: "omniaura/docs-site" })],
    runs: [run({}), run({ id: "run-2", repositoryId: "repo-2", prNumber: 88 })],
    beta: true,
  });
  mount();
  const figure = async () =>
    (await screen.findByTestId("kpi-reviews")).querySelector(".v")?.textContent;
  expect(await figure()).toBe("2");
  fireEvent.change(screen.getByTestId("scope-repository"), { target: { value: "repo-2" } });
  await waitFor(async () => expect(await figure()).toBe("1"));
  // The same choice filters Recent reviews.
  expect(screen.getAllByTestId("review-run-row")).toHaveLength(1);
});

it("sends links from before the tabs to the tab that holds the section", () => {
  expect(legacyHashTab("#rv-recent")).toBe("reviews");
  expect(legacyHashTab("#rv-week-title")).toBe("findings");
  expect(legacyHashTab("#rv-disagree-title")).toBe("findings");
  expect(legacyHashTab("#rv-spend-title")).toBe("spend");
  expect(legacyHashTab("#rv-wow-title")).toBe("spend");
  expect(legacyHashTab("#rv-repositories")).toBe("repositories");
  expect(legacyHashTab("#rv-github")).toBe("repositories");
  expect(legacyHashTab("#finding-abc")).toBeNull();
  expect(legacyHashTab("")).toBeNull();
});

it("opens an older #rv-spend-title link on the Spend tab", async () => {
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [run({})], beta: true });
  history.replaceState(null, "", "#rv-spend-title");
  try {
    mount();
    await waitFor(() => expect(screen.getByTestId("panel-spend").hidden).toBe(false));
    expect(screen.getByTestId("panel-reviews").hidden).toBe(true);
  } finally {
    history.replaceState(null, "", location.pathname);
  }
});

it("answers whether anything needs you, and lists failed reviews no one re-ran", async () => {
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [run({})], beta: true });
  mount();
  // Nothing waiting is said, not left blank.
  expect((await screen.findByTestId("needs-clear")).textContent).toContain("Nothing needs you");
  cleanup();
  mocks.list.mockResolvedValue({
    repositories: [repository()],
    runs: [run({}), run({ id: "run-2", prNumber: 77, status: "failed", error: "budget" })],
    beta: true,
  });
  mount();
  const failed = await screen.findByTestId("needs-failed");
  expect(failed.textContent).toContain("1 review failed");
  expect(screen.queryByTestId("needs-clear")).toBeNull();
  await openTab("Spend");
  const scrolled = vi.fn();
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scrolled;
  try {
    fireEvent.click(within(failed).getByRole("button", { name: "Show it" }));
    expect(screen.getByTestId("panel-reviews").hidden).toBe(false);
    await waitFor(() => expect(screen.getAllByTestId("review-run-row")).toHaveLength(1));
    // …and the list is brought into view, not left wherever the page was.
    await waitFor(() =>
      expect(scrolled.mock.contexts.some((el) => (el as Element).id === "rv-panel-reviews")).toBe(
        true,
      ),
    );
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

it("still scrolls to an older link's section when ?tab= picks the tab", async () => {
  mocks.list.mockResolvedValue({ repositories: [repository()], runs: [run({})], beta: true });
  history.replaceState(null, "", "#rv-spend-title");
  const scrolled = vi.fn();
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scrolled;
  try {
    mount({ tab: "spend" });
    await waitFor(() =>
      expect(scrolled.mock.contexts.some((el) => (el as Element).id === "rv-spend-title")).toBe(
        true,
      ),
    );
  } finally {
    Element.prototype.scrollIntoView = original;
    history.replaceState(null, "", location.pathname);
  }
});

for (const after of ["layout shift", "scrollbar drag", "wheel while it settles"] as const) {
  it(`after the page's own smooth scroll, a ${after} ${after === "layout shift" ? "lines the runs table up again" : "is left alone"}`, async () => {
    mocks.list.mockResolvedValue({ repositories: [repository()], runs: [run({})], beta: true });
    // The page's smooth scroll lands at 500 after 50 ms. Then either content
    // above the table grows (the table drifts 100 px), or the reader drags
    // the scrollbar, which fires no wheel, key or pointer event.
    let scrollY = 0;
    let shift = 0;
    const scrollDesc = Object.getOwnPropertyDescriptor(window, "scrollY");
    Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrollY });
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      return { ...rect.call(this), top: 500 - scrollY + shift } as DOMRect;
    };
    // Timed from the first scroll, as the page's 350 ms realignment is.
    const scrolled = vi.fn(() => {
      if (scrolled.mock.calls.length > 1) return;
      setTimeout(() => (scrollY = 500), 50);
      // The reader wheels while the page scroll is still settling; the
      // content above then grows anyway.
      if (after === "wheel while it settles")
        setTimeout(() => window.dispatchEvent(new Event("wheel")), 20);
      setTimeout(() => (after === "scrollbar drag" ? (scrollY = 900) : (shift = 100)), 220);
    });
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    try {
      requestRunsScroll();
      mount();
      await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
      await new Promise((r) => setTimeout(r, 500));
      expect(scrolled).toHaveBeenCalledTimes(after === "layout shift" ? 2 : 1);
    } finally {
      Element.prototype.scrollIntoView = original;
      Element.prototype.getBoundingClientRect = rect;
      if (scrollDesc) Object.defineProperty(window, "scrollY", scrollDesc);
    }
  });
}

it("offers no manual review of a paused repository, and says to resume it first (DITTO-694)", async () => {
  mocks.list.mockResolvedValue({
    repositories: [repository({ enabled: false })],
    runs: [],
    beta: true,
  });
  mocks.pulls.mockResolvedValue({
    pulls: [
      {
        number: 482,
        title: "Add per-endpoint rate limiting",
        author: "sam",
        draft: false,
        headSha: "9f03d7e",
        baseRef: "main",
        updatedAt: new Date().toISOString(),
        url: "",
      },
    ],
  });
  mocks.reviewPull.mockResolvedValue({ runId: "should-not-start" });
  mount();
  await screen.findAllByTestId("review-repository");
  fireEvent.click(screen.getByTestId("review-pull-request"));
  // The backend refuses it (409 "Resume reviews for this repository first").
  const note = await screen.findByTestId("manual-paused");
  expect(note.textContent).toContain("Resume reviews for this repository first");
  expect(note.textContent).not.toMatch(/still runs/i);
  expect(within(note).getByRole("link", { name: "settings" }).getAttribute("href")).toContain(
    "/review/repositories/repo-1",
  );
  const reviewNow = await screen.findByRole("button", { name: "Review #482 now" });
  expect(reviewNow).toHaveProperty("disabled", true);
  fireEvent.input(screen.getByTestId("manual-review-ref"), { target: { value: "482" } });
  const submit = screen.getByTestId("manual-review-ref-submit");
  expect(submit).toHaveProperty("disabled", true);
  fireEvent.click(reviewNow);
  fireEvent.submit(submit.closest("form")!);
  await Promise.resolve();
  expect(mocks.reviewPull).not.toHaveBeenCalled();
});
