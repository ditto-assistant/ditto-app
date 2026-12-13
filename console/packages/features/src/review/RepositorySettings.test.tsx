import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmHost } from "@heyditto/console-ui";
import { modelCatalogAPI, type ReviewRepository } from "@heyditto/api-client";
import { reviewSettingsDirty } from "./leaveGuard";
import { pushCapText } from "./model";
import { ReviewRepositoryPage } from "./RepositorySettings";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  endpoints: vi.fn(),
  removeEndpoint: vi.fn(),
  members: vi.fn(),
  manage: (): boolean => true,
}));
vi.mock("@heyditto/console-core", async (original) => ({
  ...(await original<typeof import("@heyditto/console-core")>()),
  useAuth: () => ({ user: () => ({ userID: "review-user" }) }),
  useWorkspace: () => ({
    companyId: () => (mocks.manage() ? "" : "org"),
    canManage: () => mocks.manage(),
  }),
}));
vi.mock("@heyditto/api-client", async (original) => ({
  ...(await original<typeof import("@heyditto/api-client")>()),
  reviewAPI: mocks,
  inferenceAPI: { list: mocks.endpoints, remove: mocks.removeEndpoint },
  companyAPI: { members: mocks.members },
  modelCatalogAPI: { list: vi.fn().mockResolvedValue([]) },
}));

/** A row saved before v2: none of the new settings are present. */
const legacyRepo: ReviewRepository = {
  id: "repo-1",
  repoId: 1,
  companyId: null,
  fullName: "omniaura/router-api",
  endpointId: "ep-1",
  enabled: true,
  verify: true,
  reviewDrafts: false,
  instructions: "",
  budgetCents: 100,
  maxMinutes: 30,
  lastError: "",
};

const navigate = vi.fn();
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(() => (
    <QueryClientProvider client={client}>
      <ReviewRepositoryPage repositoryId="repo-1" navigate={navigate} />
      <ConfirmHost />
    </QueryClientProvider>
  ));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.manage = () => true;
  mocks.list.mockResolvedValue({
    repositories: [
      legacyRepo,
      { ...legacyRepo, id: "repo-2", fullName: "omniaura/console-web", endpointId: "ep-1" },
    ],
    runs: [],
    beta: true,
  });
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
  mocks.endpoints.mockResolvedValue({
    endpoints: [
      { id: "ep-1", name: "Ditto Review", model: "z-ai/glm-5.3-flash", companyId: "" },
      { id: "ep-2", name: "Fable · Work", model: "gm/fable-5.1", companyId: "" },
      { id: "ep-org", name: "Org", model: "x", companyId: "org" },
    ],
  });
  mocks.save.mockImplementation(async (_c: string, input: object) => ({ ...legacyRepo, ...input }));
  mocks.remove.mockResolvedValue(undefined);
});
afterEach(cleanup);

it("shows the size policy and preserves a smaller explicit ceiling", async () => {
  mocks.list.mockResolvedValue({
    repositories: [{ ...legacyRepo, maxMinutes: 20, scaleReviewWindow: true }],
    runs: [],
    beta: true,
  });
  mount();
  await screen.findByTestId("review-settings");
  expect(screen.getByTestId("review-window-policy").textContent).toContain(
    "up to 20 minutes through 15 files; up to 20 minutes at 40 or more",
  );
  expect((screen.getByRole("spinbutton", { name: /Maximum time/ }) as HTMLInputElement).value).toBe(
    "20",
  );
  const maximum = screen.getByRole("spinbutton", { name: /Maximum time/ });
  for (const value of ["", "0", "46", "5.5"]) {
    fireEvent.input(maximum, { target: { value } });
    expect(screen.getByTestId("review-window-policy").textContent).toBe(
      "Effective window: available once the time limit is a whole number from 5 to 45 minutes.",
    );
  }
  fireEvent.input(maximum, { target: { value: "20" } });
  fireEvent.click(screen.getByRole("switch", { name: "Scale time with PR size" }));
  expect(screen.getByTestId("review-window-policy").textContent).toContain(
    "20 minutes for every PR",
  );
  fireEvent.input(screen.getByRole("spinbutton", { name: /Time limit/ }), {
    target: { value: "" },
  });
  expect(screen.getByTestId("review-window-policy").textContent).toContain(
    "available once the time limit is a whole number from 5 to 45",
  );
});

it("shows no save bar until something changes, and discards back to the saved state", async () => {
  mount();
  await screen.findByTestId("review-settings");
  expect(screen.queryByTestId("save-bar")).toBeNull();
  expect(reviewSettingsDirty()).toBe(false);
  fireEvent.click(screen.getByTestId("mode-autofix"));
  expect(await screen.findByTestId("save-bar")).toBeTruthy();
  // The route's leave guard reads this to block navigation away.
  expect(reviewSettingsDirty()).toBe(true);
  expect(screen.getByTestId("autofix-options")).toBeTruthy();
  // CI repair is a second opt-in: switching to Autofix leaves it off.
  expect(screen.getByRole("switch", { name: "Also repair failing CI" })).toHaveProperty(
    "checked",
    false,
  );
  expect(screen.getByTestId("autofix-facts").textContent).toContain("revert its commit");
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(reviewSettingsDirty()).toBe(false);
  expect(screen.queryByTestId("save-bar")).toBeNull();
  expect(screen.queryByTestId("autofix-options")).toBeNull();
  // Changing a value and changing it back is not a change.
  const budget = screen.getByTestId("budget");
  fireEvent.input(budget, { target: { value: "2" } });
  expect(screen.getByTestId("save-bar")).toBeTruthy();
  fireEvent.input(budget, { target: { value: "1.00" } });
  expect(screen.queryByTestId("save-bar")).toBeNull();
});

it("validates against the backend limits before saving", async () => {
  mount();
  await screen.findByTestId("review-settings");
  fireEvent.input(screen.getByTestId("budget"), { target: { value: "0" } });
  expect(await screen.findByText("Use a budget between $0.01 and $100.")).toBeTruthy();
  fireEvent.input(screen.getByRole("spinbutton", { name: /Comments per review/ }), {
    target: { value: "60" },
  });
  expect(screen.getByText("Use 1 to 50 comments.")).toBeTruthy();
  fireEvent.click(screen.getByTestId("save-settings"));
  expect(await screen.findByText("Fix 2 problems to save")).toBeTruthy();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("saves the changed settings, and the required fields, in the PUT body", async () => {
  mount();
  await screen.findByTestId("review-settings");
  fireEvent.click(screen.getByTestId("mode-autofix"));
  fireEvent.input(screen.getByRole("spinbutton", { name: /Pushes per pull request/ }), {
    target: { value: "4" },
  });
  fireEvent.click(screen.getByRole("switch", { name: "Also repair failing CI" }));
  fireEvent.click(screen.getByTestId("trigger-mention"));
  fireEvent.change(screen.getByTestId("min-severity"), { target: { value: "high" } });
  fireEvent.input(screen.getByTestId("min-confidence"), { target: { value: "85" } });
  fireEvent.click(screen.getByTestId("add-path-filter"));
  fireEvent.input(screen.getByRole("textbox", { name: "Rule 1 glob" }), {
    target: { value: "pkg/**" },
  });
  // "Add exclude" then a glob without "!" stays an exclude.
  fireEvent.click(screen.getByTestId("add-path-exclude"));
  fireEvent.input(screen.getByRole("textbox", { name: "Rule 2 glob" }), {
    target: { value: "**/*.pb.go" },
  });
  fireEvent.click(screen.getByTestId("add-path-instruction"));
  fireEvent.input(screen.getByRole("textbox", { name: "Instruction 1 path" }), {
    target: { value: "pkg/database/**" },
  });
  fireEvent.input(screen.getByRole("textbox", { name: "Instruction 1 text" }), {
    target: { value: "Scope every query." },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Review endpoint" }), {
    target: { value: "ep-2" },
  });
  fireEvent.click(
    screen.getByRole("switch", { name: "Include a walkthrough in the summary review" }),
  );
  fireEvent.click(screen.getByTestId("save-settings"));
  // Turning Autofix on is confirmed, with what it will and will not do.
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("Dismiss stale pull request approvals");
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Turn on Autofix" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save).toHaveBeenCalledWith("", {
    fullName: "omniaura/router-api",
    endpointId: "ep-2",
    enabled: true,
    verify: true,
    reviewDrafts: false,
    instructions: "",
    budgetCents: 100,
    maxMinutes: 30,
    mode: "autofix",
    trigger: "mention",
    minSeverity: "high",
    minConfidence: 85,
    postSummary: false,
    pathFilters: ["pkg/**", "!**/*.pb.go"],
    pathInstructions: [{ path: "pkg/database/**", instructions: "Scope every query." }],
    autofixCi: true,
    autofixMaxPushes: 4,
  });
  // Untouched optional settings are left out: the backend keeps what is saved.
  expect(mocks.save.mock.calls[0]![1]).not.toHaveProperty("maxComments");
  expect(mocks.save.mock.calls[0]![1]).not.toHaveProperty("allowFixCommand");
  // Saved: the bar goes away because the form now matches what the server has.
  await waitFor(() => expect(screen.queryByTestId("save-bar")).toBeNull());
});

it("keeps each rule's kind explicit and says which rule decided", async () => {
  mount();
  await screen.findByTestId("review-settings");
  fireEvent.click(screen.getByTestId("add-path-filter"));
  fireEvent.input(screen.getByRole("textbox", { name: "Rule 1 glob" }), {
    target: { value: "pkg/**" },
  });
  fireEvent.click(screen.getByTestId("add-path-exclude"));
  const glob = screen.getByRole("textbox", { name: "Rule 2 glob" });
  fireEvent.input(glob, { target: { value: "**/*_gen.go" } });
  // The row keeps focus while typing: rows are keyed by position.
  expect(screen.getByRole("textbox", { name: "Rule 2 glob" })).toBe(glob);
  const rules = screen.getAllByTestId("path-rule");
  expect(rules.map((rule) => rule.dataset.mode)).toEqual(["include", "exclude"]);
  // Switching a row's kind is a select, not a typed prefix.
  fireEvent.change(screen.getByRole("combobox", { name: "Rule 2 kind" }), {
    target: { value: "include" },
  });
  expect(screen.getAllByTestId("path-rule")[1]!.dataset.mode).toBe("include");
  fireEvent.change(screen.getByRole("combobox", { name: "Rule 2 kind" }), {
    target: { value: "exclude" },
  });
  const probe = screen.getByTestId("path-probe");
  fireEvent.input(probe, { target: { value: "pkg/api/review.go" } });
  expect(screen.getByTestId("path-probe-result").dataset.included).toBe("true");
  expect(screen.getByTestId("path-probe-reason").textContent).toBe("rule 1 includes pkg/**.");
  fireEvent.input(probe, { target: { value: "pkg/models/user_gen.go" } });
  expect(screen.getByTestId("path-probe-result").dataset.included).toBe("false");
  expect(screen.getByTestId("path-probe-reason").textContent).toBe(
    "rule 2 excludes **/*_gen.go. Excludes always win.",
  );
  fireEvent.input(probe, { target: { value: "web/app.ts" } });
  expect(screen.getByTestId("path-probe-reason").textContent).toContain(
    "matches none of the include rules (pkg/**)",
  );
});

it("says the endpoint is shared, and states ranges before any error", async () => {
  mount();
  await screen.findByTestId("review-settings");
  expect(screen.getByTestId("endpoint-sharing").textContent).toContain(
    "shared with 1 other repository (omniaura/console-web)",
  );
  expect(screen.getByTestId("endpoint-model-link").getAttribute("href")).toBe(
    "/endpoints/ep-1?tab=behavior&section=model#endpoint-settings-model",
  );
  expect(screen.getByText(/\$0\.01 to \$100 per review\./)).toBeTruthy();
  expect(screen.getByTestId("limits-explained").textContent).toContain(
    "one limit shared with omniaura/console-web",
  );
  // Soft limit, stated as one: never "caps".
  expect(screen.getByText(/stops starting new work at 90% of this budget/)).toBeTruthy();
  expect(screen.getByTestId("review-model")).toBeTruthy();
});

it("removes the repository only after typing its name", async () => {
  mount();
  await screen.findByTestId("review-settings");
  fireEvent.click(screen.getByTestId("remove-repository"));
  const dialog = await screen.findByRole("dialog");
  const confirmButton = within(dialog).getByRole("button", { name: "Remove repository" });
  expect(confirmButton).toHaveProperty("disabled", true);
  fireEvent.input(within(dialog).getByRole("textbox"), {
    target: { value: "omniaura/router-api" },
  });
  fireEvent.click(confirmButton);
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith("", "repo-1"));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("/review"));
});

it("is read-only for members", async () => {
  mocks.manage = () => false;
  mount();
  await screen.findByTestId("review-settings");
  expect(screen.getByText("Read-only access")).toBeTruthy();
  expect(screen.getByTestId("mode-autofix")).toHaveProperty("disabled", true);
  expect(screen.getByTestId("remove-repository")).toHaveProperty("disabled", true);
  await waitFor(() =>
    expect(document.getElementById("rv-remove-why")?.textContent).toContain("Ask Pat Lee"),
  );
  // Nothing a member does here can mark the page dirty or show a save bar.
  expect(screen.queryByTestId("save-bar")).toBeNull();
});

it("lets a path rule change the severity threshold, and the tester reports it", async () => {
  mount();
  await screen.findByTestId("review-settings");
  fireEvent.click(screen.getByTestId("add-path-instruction"));
  fireEvent.input(screen.getByRole("textbox", { name: "Instruction 1 path" }), {
    target: { value: "billing/**" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Instruction 1 severity" }), {
    target: { value: "low" },
  });
  const probe = screen.getByTestId("path-probe");
  fireEvent.input(probe, { target: { value: "billing/charge.go" } });
  expect(screen.getByTestId("path-probe-severity").textContent).toBe(
    "Posts Low and above (instruction 1).",
  );
  fireEvent.input(probe, { target: { value: "api/x.go" } });
  expect(screen.getByTestId("path-probe-severity").textContent).toBe(
    "Posts Medium and above (the repository minimum).",
  );
  // A severity override needs no guidance text to be saved.
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  expect(mocks.save.mock.calls[0]![1].pathInstructions).toEqual([
    { path: "billing/**", instructions: "", minSeverity: "low" },
  ]);
});

it("flags an empty rule on a second Add (never on blur), and normalises a typed !", async () => {
  mount();
  await screen.findByTestId("review-settings");
  fireEvent.click(screen.getByTestId("add-path-exclude"));
  const glob = screen.getByRole("textbox", { name: "Rule 1 glob" });
  expect(glob.getAttribute("aria-invalid")).not.toBe("true");
  expect(screen.queryByText("Enter a glob, or remove this row.")).toBeNull();
  // Round 15 (intended): a blur doesn't flag it (the error moving the Add
  // buttons under a press lost the click); a second Add does.
  fireEvent.blur(glob);
  expect(screen.queryByText("Enter a glob, or remove this row.")).toBeNull();
  fireEvent.click(screen.getByTestId("add-path-filter"));
  expect(await screen.findByText("Enter a glob, or remove this row.")).toBeTruthy();
  fireEvent.input(glob, { target: { value: "!**/*_gen.go" } });
  expect((screen.getByRole("textbox", { name: "Rule 1 glob" }) as HTMLInputElement).value).toBe(
    "**/*_gen.go",
  );
  expect(screen.getByTestId("bang-note")).toBeTruthy();
  expect(screen.getAllByTestId("path-rule")[0]!.dataset.mode).toBe("exclude");
});

it("says @ditto fix can push in Suggest mode, and saves it turned off", async () => {
  mount();
  await screen.findByTestId("review-settings");
  expect(screen.getByTestId("suggest-writes").textContent?.replace(/\s+/g, " ")).toBe(
    "Ditto never writes to the branch on its own; a maintainer with write access can ask it to push its suggestions with @ditto fix (turn off below)",
  );
  fireEvent.click(
    screen.getByRole("switch", {
      name: "Let maintainers ask Ditto to push fixes with @ditto fix",
    }),
  );
  expect(screen.getByTestId("suggest-writes").textContent).toContain("@ditto fix is turned off");
  // A rule for a path the filters exclude saves, with a warning that it never applies.
  fireEvent.click(screen.getByTestId("add-path-exclude"));
  fireEvent.input(screen.getByRole("textbox", { name: "Rule 1 glob" }), {
    target: { value: "vendor/**" },
  });
  fireEvent.click(screen.getByTestId("add-path-instruction"));
  fireEvent.input(screen.getByRole("textbox", { name: "Instruction 1 path" }), {
    target: { value: "vendor/**" },
  });
  fireEvent.input(screen.getByRole("textbox", { name: "Instruction 1 text" }), {
    target: { value: "Check licences." },
  });
  expect((await screen.findByTestId("warning-pathInstructions.0.path")).textContent).toMatch(
    /^This rule never applies: vendor\/\*\* is not reviewed/,
  );
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0]![1]).toMatchObject({ allowFixCommand: false });
});

it("tells members why the budget fields are greyed out, next to them", async () => {
  mocks.manage = () => false;
  mount();
  expect((await screen.findByTestId("budget-readonly")).textContent).toContain(
    "Only owners and admins can change the budget or time limit",
  );
});

it("offers, never by default, to delete the saved endpoint when no other repository uses it", async () => {
  mocks.list.mockResolvedValue({ repositories: [legacyRepo], runs: [], beta: true });
  mocks.endpoints.mockResolvedValue({
    endpoints: [
      {
        id: "ep-1",
        name: "Ditto Review",
        slug: "ditto-review",
        model: "z-ai/glm-5.3-flash",
        companyId: "",
        spendLimitTokens: null,
      },
      { id: "ep-2", name: "Fable · Work", model: "gm/fable-5.1", companyId: "" },
    ],
  });
  mocks.removeEndpoint.mockResolvedValue(undefined);
  mount();
  await screen.findByTestId("review-settings");
  // An unsaved endpoint change: removal is about the saved endpoint, ep-1.
  fireEvent.change(screen.getByRole("combobox", { name: "Review endpoint" }), {
    target: { value: "ep-2" },
  });
  fireEvent.click(screen.getByTestId("remove-repository"));
  const dialog = await screen.findByRole("dialog");
  // Backend main deletes a removed repository's runs, and says nothing else.
  expect(within(dialog).getByTestId("remove-history").textContent).toContain(
    "Its review history in Ditto Review, and the spend records shown for it here, are deleted too.",
  );
  expect(dialog.textContent).not.toContain("(removed)");
  const box = within(within(dialog).getByTestId("remove-endpoint-too")).getByRole(
    "checkbox",
  ) as HTMLInputElement;
  expect(box.checked).toBe(false);
  expect(within(dialog).getByTestId("remove-endpoint-too").textContent).toContain(
    "Also archive the endpoint Ditto Review",
  );
  expect(dialog.textContent).toContain("Its keys, and anything else sending requests to it");
  fireEvent.click(box);
  fireEvent.input(within(dialog).getByRole("textbox"), {
    target: { value: "omniaura/router-api" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove repository" }));
  await waitFor(() => expect(mocks.removeEndpoint).toHaveBeenCalledWith("ep-1"));
  expect(mocks.removeEndpoint).toHaveBeenCalledTimes(1);
});

it("says a removed repository's history stays only when the backend keeps it", async () => {
  mocks.list.mockResolvedValue({
    repositories: [legacyRepo],
    removedRepositories: [],
    runs: [],
    beta: true,
  });
  mount();
  await screen.findByTestId("review-settings");
  fireEvent.click(screen.getByTestId("remove-repository"));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByTestId("remove-history").textContent).toContain(
    "stay in Ditto Review's spend history as omniaura/router-api (removed)",
  );
});

it("keeps another manager's concurrent changes: only the changed field is applied", async () => {
  mount();
  await screen.findByTestId("review-settings");
  // Tab B saved a new budget and comment cap after this page loaded.
  mocks.list.mockResolvedValue({
    repositories: [{ ...legacyRepo, budgetCents: 250, maxComments: 20 }],
    runs: [],
    beta: true,
  });
  fireEvent.input(screen.getByTestId("min-confidence"), { target: { value: "85" } });
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  const body = mocks.save.mock.calls[0]![1];
  expect(body).toMatchObject({ minConfidence: 85, budgetCents: 250 });
  expect(body).not.toHaveProperty("maxComments");
});

it("reorders path instructions, since the last matching rule's minimum wins", async () => {
  mount();
  await screen.findByTestId("review-settings");
  for (const [path, severity] of [
    ["internal/auth/**", "low"],
    ["internal/**", "critical"],
  ] as const) {
    fireEvent.click(screen.getByTestId("add-path-instruction"));
    const rows = screen.getAllByRole("textbox", { name: /Instruction \d+ path/ });
    fireEvent.input(rows.at(-1)!, { target: { value: path } });
    fireEvent.change(screen.getAllByTestId("instruction-severity").at(-1)!, {
      target: { value: severity },
    });
  }
  expect((await screen.findByTestId("warning-pathInstructions.0.path")).textContent).toMatch(
    /Instruction 2 \(internal\/\*\*\) comes later/,
  );
  fireEvent.click(screen.getAllByTestId("instruction-down")[0]!);
  await waitFor(() => expect(screen.queryByTestId("warning-pathInstructions.0.path")).toBeNull());
  expect(
    (screen.getByRole("textbox", { name: "Instruction 1 path" }) as HTMLInputElement).value,
  ).toBe("internal/**");
});

it("shows Resolve fixed threads only when the backend has it, and sends it only when changed", async () => {
  mount();
  await screen.findByTestId("review-settings");
  // Backend main: no such field, so no switch that would silently do nothing.
  expect(screen.queryByRole("switch", { name: "Resolve fixed threads" })).toBeNull();
  cleanup();
  mocks.list.mockResolvedValue({
    repositories: [{ ...legacyRepo, resolveFixedThreads: true }],
    runs: [],
    beta: true,
  });
  mount();
  await screen.findByTestId("review-settings");
  // Another change alone does not send it.
  fireEvent.click(
    screen.getByRole("switch", { name: "Include a walkthrough in the summary review" }),
  );
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0]![1]).not.toHaveProperty("resolveFixedThreads");
  cleanup();
  mount();
  await screen.findByTestId("review-settings");
  fireEvent.click(screen.getByRole("switch", { name: "Resolve fixed threads" }));
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.save.mock.calls[1]![1]).toMatchObject({ resolveFixedThreads: false });
});

it("shows Fast mode only when the backend has it, and saves the switch (DITTO-691)", async () => {
  mount();
  await screen.findByTestId("review-settings");
  // A backend before fast mode: no switch that would silently do nothing.
  expect(screen.queryByRole("switch", { name: "Fast mode" })).toBeNull();
  fireEvent.click(
    screen.getByRole("switch", { name: "Include a walkthrough in the summary review" }),
  );
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0]![1]).not.toHaveProperty("fastMode");
  cleanup();
  mocks.list.mockResolvedValue({
    repositories: [{ ...legacyRepo, fastMode: false }],
    runs: [],
    beta: true,
  });
  mount();
  await screen.findByTestId("review-settings");
  const fast = screen.getByRole("switch", { name: "Fast mode" });
  const hint = () =>
    document.getElementById(fast.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
  expect(hint()).toMatch(/about 2\.5× the per-token cost/);
  fireEvent.click(fast);
  expect(hint()).toMatch(/GLM-5\.3-FlashX instead of the endpoint's model/);
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.save.mock.calls[1]![1]).toMatchObject({ fastMode: true });
});

it("shows Token efficiency mode only when the backend has it, and saves the switch", async () => {
  mount();
  await screen.findByTestId("review-settings");
  expect(screen.queryByRole("switch", { name: "Token efficiency mode" })).toBeNull();
  fireEvent.click(
    screen.getByRole("switch", { name: "Include a walkthrough in the summary review" }),
  );
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0]![1]).not.toHaveProperty("efficientMode");
  cleanup();
  mocks.list.mockResolvedValue({
    repositories: [{ ...legacyRepo, efficientMode: true }],
    runs: [],
    beta: true,
  });
  mount();
  await screen.findByTestId("review-settings");
  const efficient = screen.getByRole("switch", { name: "Token efficiency mode" });
  const hint = () =>
    document.getElementById(efficient.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
  expect(hint()).toMatch(/final-only PR updates/);
  fireEvent.click(efficient);
  expect(hint()).toMatch(/live progress comment updates/);
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.save.mock.calls[1]![1]).toMatchObject({ efficientMode: false });
});

it("shows Contributor approval only when the backend has it, and saves the choice", async () => {
  mount();
  await screen.findByTestId("review-settings");
  // A backend before contributor approval: no setting that would do nothing.
  expect(screen.queryByTestId("contributor-approval")).toBeNull();
  fireEvent.click(
    screen.getByRole("switch", { name: "Include a walkthrough in the summary review" }),
  );
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  expect(mocks.save.mock.calls[0]![1]).not.toHaveProperty("contributorApproval");
  cleanup();
  mocks.list.mockResolvedValue({
    repositories: [{ ...legacyRepo, contributorApproval: "auto" }],
    runs: [],
    beta: true,
  });
  mount();
  await screen.findByTestId("review-settings");
  const select = screen.getByTestId("contributor-approval") as HTMLSelectElement;
  expect(select.value).toBe("auto");
  expect([...select.options].map((o) => o.value)).toEqual([
    "auto",
    "first_time_contributors",
    "all_outside_collaborators",
    "off",
  ]);
  expect(screen.getByTestId("contributor-approval-how").textContent).toContain("/ditto review");
  fireEvent.change(select, { target: { value: "all_outside_collaborators" } });
  fireEvent.click(screen.getByTestId("save-settings"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  expect(mocks.save.mock.calls[1]![1]).toMatchObject({
    contributorApproval: "all_outside_collaborators",
  });
  fireEvent.change(select, { target: { value: "off" } });
  expect(screen.queryByTestId("contributor-approval-how")).toBeNull();
});

it("shows the same per-review bound and push cap on every settings surface (D1, D2, round 9 M2)", async () => {
  vi.mocked(modelCatalogAPI.list).mockResolvedValue([
    {
      id: "z-ai/glm-5.3-flash",
      name: "GLM 5.3 Flash",
      maker: "z-ai",
      created: 1,
      inputPerMillion: 0.4,
      outputPerMillion: 1.6,
    },
  ] as unknown as Awaited<ReturnType<typeof modelCatalogAPI.list>>);
  mocks.list.mockResolvedValue({
    repositories: [legacyRepo],
    runs: [
      {
        id: "run-1",
        repositoryId: "repo-1",
        prNumber: 3,
        headSha: "abc",
        status: "completed",
        createdAt: "2026-09-20T00:00:00Z",
        chargedCredits: 60_000_000,
        creditsPerDollar: 1e9,
        result: {
          inputTokens: 90_000,
          outputTokens: 6_000,
          passes: 2,
          models: { review: "z-ai/glm-5.3-flash" },
        },
      },
    ],
    beta: true,
  });
  mount();
  await screen.findByTestId("review-settings");
  // The figure each rendered surface states, read from its text: a surface
  // that computed its own bound would disagree here.
  const dollars = (text: string, pattern: RegExp) => pattern.exec(text)?.[1] ?? "(none)";
  const worst = (await screen.findByTestId("estimate-worst")).textContent!;
  const page = dollars(worst, /^Ditto stops this review at \$([\d.]+)$/);
  // The budget field's hint says the budget is the bound, in words.
  const hint = /so a review costs at most its budget/.test(document.body.textContent!)
    ? page
    : "(none)";
  fireEvent.click(screen.getByTestId("mode-autofix"));
  fireEvent.click(screen.getByLabelText(/Also repair failing CI/));
  const ciHint = dollars(document.body.textContent!, /at most \$([\d.]+) per repair\./);
  fireEvent.click(screen.getByTestId("save-settings"));
  const cost = (await screen.findByTestId("autofix-confirm-cost")).textContent!;
  const ci = screen.getByTestId("autofix-confirm-ci").textContent!;
  const pushes = screen.getByTestId("autofix-confirm-pushes").textContent!;
  const figures = {
    page,
    hint,
    ciHint,
    consentPush: dollars(cost, /at most \$([\d.]+) per push/),
    consentRepair: dollars(ci, /at most \$([\d.]+) per repair/),
  };
  // Every surface: the $1.00 budget, the bound backend main enforces.
  expect(figures).toEqual({
    page: "1.00",
    hint: "1.00",
    ciHint: "1.00",
    consentPush: "1.00",
    consentRepair: "1.00",
  });
  expect(`${cost} ${ci} ${worst}`).not.toMatch(/in flight|at most about/);
  // One push-cap sentence: CI repair PRs count against the same limit on both surfaces.
  const cap = screen.getByRole("spinbutton", { name: /Pushes per pull request/ });
  expect(pushes).toContain(pushCapText((cap as HTMLInputElement).value));
  expect(document.body.textContent).toContain(
    `1 to 5; this repository's limit is set here. ${pushCapText((cap as HTMLInputElement).value)}`,
  );
  expect(mocks.save).not.toHaveBeenCalled();
});

it("never says a paused repository can still be reviewed from the console (DITTO-694)", async () => {
  mount();
  await screen.findByTestId("review-settings");
  const enabled = screen.getByRole("switch", { name: "Reviews enabled" });
  const hint = () =>
    document.getElementById(enabled.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
  // The backend refuses a manual review of a paused repository (409 "Resume
  // reviews for this repository first"), so neither caption may promise one.
  expect(hint()).toMatch(/^On: /);
  expect(hint()).not.toMatch(/can still start a review/i);
  expect(hint()).toContain("You can't start a review from the console either.");
  fireEvent.click(enabled);
  expect(hint()).toMatch(/^Paused: /);
  expect(hint()).not.toMatch(/can still start a review/i);
  expect(hint()).toContain(
    "You can't start a review from the console either until you turn this on.",
  );
});

it("edits every skip rule and keeps it through an unrelated save", async () => {
  let current = { ...legacyRepo, revision: 3, skipRules: { authors: ["existing[bot]"] } };
  mocks.list.mockImplementation(async () => ({ repositories: [current], runs: [], beta: true }));
  mocks.save.mockImplementation(async (_scope, body) => {
    current = { ...current, ...body, revision: current.revision + 1 };
    return current;
  });
  mount();
  await screen.findByTestId("pr-skip-rules");
  for (const [key, text] of [
    ["headBranches", "dependabot/*"],
    ["baseBranches", "release/*"],
    ["titles", "chore(i18n):*"],
    ["authors", "dependabot[bot]"],
    ["labels", "skip-review"],
  ]) {
    fireEvent.input(screen.getByTestId(`skip-${key}`), { target: { value: text } });
  }
  fireEvent.click(screen.getByRole("switch", { name: "Skip PRs authored by bots" }));
  fireEvent.click(screen.getByTestId("save-settings-top"));
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  const sent = mocks.save.mock.calls.at(-1)![1];
  expect(sent.skipRules).toEqual({
    headBranches: ["dependabot/*"],
    baseBranches: ["release/*"],
    titles: ["chore(i18n):*"],
    authors: ["dependabot[bot]"],
    labels: ["skip-review"],
    bots: true,
  });
  expect(sent.ifRevision).toBe(3);
});

it("hides skip controls from backends without support", async () => {
  mount();
  await screen.findByTestId("review-settings");
  expect(screen.queryByTestId("pr-skip-rules")).toBeNull();
});
