/// <reference lib="dom" />
import { createSignal } from "solid-js";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupApprovalsForDecision, type ToolApproval } from "@heyditto/api-client";
import { APIError } from "@heyditto/console-core";
import { closeConfirm, ConfirmHost, Toaster } from "@heyditto/console-ui";
import { ApprovalHistory } from "./approvals/ApprovalHistory";
import { ApprovalLink } from "./approvals/ApprovalLink";
import { ApprovalsPanel } from "./approvals/ApprovalsPanel";

// Calls waiting on a person.
//
// The claim this page must never make is that approving resumes the run. It
// does not: the request that parked the call is over, and on a Code Mode
// endpoint the script that made it has finished and its workspace is gone.

const mocks = vi.hoisted(() => ({
  switchAccount: vi.fn(),
  list: vi.fn(),
  endpoints: vi.fn(),
  history: vi.fn(),
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  decideMany: vi.fn(),
  confirmNested: vi.fn(),
  uid: { current: "endpoint-owner" },
}));

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return {
    ...actual,
    useAuth: () => ({
      accounts: () => [{ userID: "other", email: "other@example.test", active: false }],
      switchAccount: mocks.switchAccount,
      user: () => ({ userID: mocks.uid.current, email: "", emailVerified: true }),
    }),
  };
});

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    inferenceAPI: { ...actual.inferenceAPI, list: mocks.endpoints },
    toolApprovalAPI: {
      ...actual.toolApprovalAPI,
      list: mocks.list,
      history: mocks.history,
      get: mocks.get,
      approve: mocks.approve,
      reject: mocks.reject,
      decideMany: mocks.decideMany,
      confirmNested: mocks.confirmNested,
    },
  };
});

function approval(overrides: Partial<ToolApproval> = {}): ToolApproval {
  return {
    id: "approval-1",
    status: "pending",
    surface: "inference_endpoint",
    endpointId: "endpoint-1",
    companyId: "omni",
    sessionId: "sess-1",
    requestId: "req-1",
    seq: 0,
    toolName: "github__delete_repo",
    toolTitle: "Delete repository",
    mcpServerId: "conn-github",
    summary: "github__delete_repo(repo: omniaura/legacy)",
    tier: "gated",
    tierSource: "annotations",
    resolution: "",
    error: "",
    createdAt: "2026-09-09T12:00:00Z",
    expiresAt: "2026-09-09T12:30:00Z",
    ...overrides,
  };
}

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(() => (
    <QueryClientProvider client={client}>
      <ApprovalsPanel companyId="omni" companyName="Omni Aura" />
      <ConfirmHost />
      <Toaster />
    </QueryClientProvider>
  ));
}

beforeEach(() => {
  mocks.endpoints.mockResolvedValue({
    endpoints: [{ id: "endpoint-1", name: "Fable · Work" }],
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("tool approvals queue", () => {
  it("says plainly that nothing has run", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    renderPanel();
    expect(await screen.findByText(/nothing here has run/i)).toBeTruthy();
    expect(screen.getByText("Delete repository")).toBeTruthy();
  });

  it("lets a manager inspect the named pending call beside its decision without executing it", async () => {
    mocks.list.mockResolvedValue({
      approvals: [approval({ arguments: { repo: "omniaura/legacy" } })],
      canDecide: true,
    });
    renderPanel();
    expect(await screen.findByText("Endpoint: Fable · Work")).toBeTruthy();
    const summary = screen.getByText("View call details");
    fireEvent.click(summary);
    expect(summary.closest("details")?.hasAttribute("open")).toBe(true);
    expect(screen.getByText("On approval")).toBeTruthy();
    expect(screen.getByText("This tool runs on its own. The agent is not resumed.")).toBeTruthy();
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.reject).not.toHaveBeenCalled();
  });

  it("shows the call's arguments, not just its name", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    renderPanel();
    expect(await screen.findByText("github__delete_repo(repo: omniaura/legacy)")).toBeTruthy();
  });

  // "The server said so" and "we guessed from the name" are different evidence
  // for the same decision.
  it("distinguishes a declared classification from an inferred one", async () => {
    mocks.list.mockResolvedValue({
      approvals: [
        approval(),
        approval({
          id: "approval-2",
          seq: 1,
          tierSource: "heuristic",
          toolTitle: "Deploy",
        }),
      ],
      canDecide: true,
    });
    renderPanel();
    expect(await screen.findByTitle("Classification: the server declared it")).toBeTruthy();
    expect(screen.getByTitle("Classification: inferred from its name")).toBeTruthy();
  });

  it("declines without a confirmation, because nothing happens", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    mocks.reject.mockResolvedValue(approval({ status: "rejected" }));
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: /don't run/i }));
    await waitFor(() => expect(mocks.reject).toHaveBeenCalledWith("approval-1"));
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  // Allowing is the irreversible half, so it is confirmed — and the
  // confirmation is where the "this does not resume the run" wording lives.
  it("confirms before running, and says it will not resume the run", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    mocks.approve.mockResolvedValue(approval({ status: "applied" }));
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: /^approve once$/i }));
    expect(await screen.findByText(/does not resume whatever the agent was doing/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /run it/i }));
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledWith("approval-1"));
  });

  it("keeps a failed approval in the confirmation dialog", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    mocks.approve.mockRejectedValueOnce(new Error("Approval expired"));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /^approve once$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /run it/i }));
    await waitFor(() =>
      expect(screen.getByRole("dialog").textContent).toContain("Approval expired"),
    );
  });

  it("groups calls to the same tool from one session into one decision", async () => {
    mocks.list.mockResolvedValue({
      approvals: [
        approval(),
        // Same tool, same session, a different run_code script: still one decision.
        approval({ id: "approval-2", requestId: "req-9", seq: 0 }),
        approval({
          id: "approval-3",
          toolName: "deploy",
          toolTitle: "Deploy service",
        }),
      ],
      canDecide: true,
    });
    renderPanel();
    expect(await screen.findByText("2 calls to Delete repository")).toBeTruthy();
    expect(screen.getByText("One call")).toBeTruthy();
    // Approve all / Deny all only where there is more than one call.
    expect(screen.getAllByRole("button", { name: /approve all/i })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /deny all/i })).toHaveLength(1);
  });

  it("denies a whole group with one click, without a confirmation", async () => {
    mocks.list.mockResolvedValue({
      approvals: [approval(), approval({ id: "approval-2", seq: 1 })],
      canDecide: true,
    });
    mocks.decideMany.mockResolvedValue([
      { id: "approval-1", approval: approval({ status: "rejected" }) },
      {
        id: "approval-2",
        approval: approval({ id: "approval-2", status: "rejected" }),
      },
    ]);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /deny all 2/i }));
    await waitFor(() =>
      expect(mocks.decideMany).toHaveBeenCalledWith(["approval-1", "approval-2"], "reject"),
    );
    expect(await screen.findByText("2 Delete repository calls were not run")).toBeTruthy();
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.reject).not.toHaveBeenCalled();
  });

  it("confirms Approve all with the calls it will run, then sends one batch", async () => {
    mocks.list.mockResolvedValue({
      approvals: [
        approval({ summary: "github__delete_repo(repo: a)" }),
        approval({
          id: "approval-2",
          seq: 1,
          summary: "github__delete_repo(repo: b)",
        }),
      ],
      canDecide: true,
    });
    mocks.decideMany.mockResolvedValue([
      { id: "approval-1", approval: approval({ status: "applied" }) },
      {
        id: "approval-2",
        approval: approval({ id: "approval-2", status: "applied" }),
      },
    ]);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /approve all 2/i }));
    expect(await screen.findByText(/does not resume whatever the agent was doing/i)).toBeTruthy();
    expect(mocks.decideMany).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /run all 2/i }));
    await waitFor(() =>
      expect(mocks.decideMany).toHaveBeenCalledWith(["approval-1", "approval-2"], "approve"),
    );
    expect(await screen.findByText("2 Delete repository calls ran")).toBeTruthy();
  });

  // One failed tool must not be reported as a clean batch.
  it("reports a partial batch honestly", async () => {
    mocks.list.mockResolvedValue({
      approvals: [approval(), approval({ id: "approval-2", seq: 1 })],
      canDecide: true,
    });
    mocks.decideMany.mockResolvedValue([
      { id: "approval-1", approval: approval({ status: "applied" }) },
      {
        id: "approval-2",
        approval: approval({
          id: "approval-2",
          status: "failed",
          error: "repo is archived",
        }),
      },
    ]);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /approve all 2/i }));
    fireEvent.click(await screen.findByRole("button", { name: /run all 2/i }));
    expect(
      await screen.findByText(
        /1 of 2 Delete repository calls ran; 1 failed and may have partly run — repo is archived/,
      ),
    ).toBeTruthy();
  });

  // A response that leaves calls without an outcome is not a clean batch.
  it("does not report an empty batch response as success", async () => {
    mocks.list.mockResolvedValue({
      approvals: [approval(), approval({ id: "approval-2", seq: 1 })],
      canDecide: true,
    });
    mocks.decideMany.mockResolvedValue([]);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /deny all 2/i }));
    expect(
      await screen.findByText(
        /0 of 2 Delete repository calls were not run; 2 not decided — 2 returned no outcome/,
      ),
    ).toBeTruthy();
  });

  it("offers a member no batch decision either", async () => {
    mocks.list.mockResolvedValue({
      approvals: [approval(), approval({ id: "approval-2", seq: 1 })],
      canDecide: false,
    });
    renderPanel();
    expect(await screen.findByText("2 calls to Delete repository")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /approve all/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /deny all/i })).toBeNull();
  });

  it("tells the operator when an allowed tool failed anyway", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    mocks.approve.mockResolvedValue(approval({ status: "failed", error: "repository not found" }));
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: /^approve once$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /run it/i }));
    expect(await screen.findByText(/repository not found/i)).toBeTruthy();
  });

  it("has an empty state that explains what would appear here", async () => {
    mocks.list.mockResolvedValue({ approvals: [], canDecide: true });
    renderPanel();
    expect(await screen.findByText(/nothing waiting/i)).toBeTruthy();
  });
  // Reading an organization's queue is wider than deciding it: an active member
  // may see what is held, only the endpoint's owner and the organization's
  // managers may release it. The server says which through `canDecide`, and the
  // panel ignored it — so a member was offered two buttons the API answers 404
  // to, and learned that only by clicking one.
  it("offers a member no decision the API would refuse", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: false });
    renderPanel();

    expect(await screen.findByText(/read-only/i)).toBeTruthy();
    // The queue is still readable — that is the point of the distinction.
    expect(screen.getByText("Delete repository")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Approve once$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /don't run/i })).toBeNull();
  });

  // And a manager keeps both, or the fix would have taken the feature away.
  it("offers a manager the decision", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    renderPanel();

    expect(await screen.findByRole("button", { name: /^Approve once$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /don't run/i })).toBeTruthy();
    expect(screen.queryByText(/read-only/i)).toBeNull();
  });
});

describe("always allow", () => {
  it("sends always=true only after a confirmation that names the consequence", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    mocks.approve.mockResolvedValue(approval({ status: "applied", resolution: "approved" }));
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: /^always approve$/i }));
    expect(await screen.findByText(/even with different arguments/i)).toBeTruthy();
    expect(mocks.approve).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^confirm always approve$/i }));
    await waitFor(() =>
      expect(mocks.approve).toHaveBeenCalledWith("approval-1", {
        always: true,
      }),
    );
  });

  // A call with no endpoint has no list to add the tool to.
  it("is not offered for a call that was not made through an endpoint", async () => {
    mocks.list.mockResolvedValue({
      approvals: [approval({ endpointId: "" })],
      canDecide: true,
    });
    renderPanel();
    await screen.findByRole("button", { name: /^Approve once$/ });
    expect(screen.queryByRole("button", { name: /^always approve$/i })).toBeNull();
  });
});

describe("approval history", () => {
  function renderHistory() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(() => (
      <QueryClientProvider client={client}>
        <ApprovalHistory companyId="omni" />
      </QueryClientProvider>
    ));
  }

  it("keeps an approved call, with the JSON it returned", async () => {
    mocks.history.mockResolvedValue({
      approvals: [
        approval({
          status: "applied",
          resolution: "approved",
          toolTitle: "Create issue",
          result: { key: "ENG-412" },
        }),
      ],
      nextBefore: "",
    });
    renderHistory();

    expect(await screen.findByText("Create issue")).toBeTruthy();
    expect(screen.getByText("approved")).toBeTruthy();
    expect(screen.getByText(/"key": "ENG-412"/)).toBeTruthy();
  });

  it("filters on the server, because the history is paged", async () => {
    mocks.history.mockResolvedValue({ approvals: [], nextBefore: "" });
    renderHistory();
    await screen.findByText(/no calls yet/i);

    fireEvent.click(screen.getByRole("button", { name: "Sensitive" }));
    await waitFor(() =>
      expect(mocks.history).toHaveBeenLastCalledWith({
        companyId: "omni",
        filter: "sensitive",
      }),
    );
  });

  it("separates what ran on its own from what a person approved", async () => {
    mocks.history.mockResolvedValue({
      approvals: [
        approval({
          id: "a",
          status: "applied",
          resolution: "auto",
          tier: "read",
          toolTitle: "List",
        }),
        approval({
          id: "b",
          status: "applied",
          resolution: "auto_allowed",
          toolTitle: "Comment",
        }),
        approval({ id: "c", status: "rejected", toolTitle: "Delete branch" }),
      ],
      nextBefore: "",
    });
    renderHistory();
    expect(await screen.findByText("ran")).toBeTruthy();
    expect(screen.getByText("always allowed")).toBeTruthy();
    expect(screen.getByText("declined")).toBeTruthy();
    // Only the gated rows are marked sensitive.
    expect(screen.getAllByText("sensitive", { selector: ".chip" })).toHaveLength(2);
  });
});

describe("approval link", () => {
  it("offers only signed-in accounts on a private 404 and retries the same ID after switching", async () => {
    mocks.get
      .mockRejectedValueOnce(new APIError(404, "tool approval not found"))
      .mockResolvedValue(approval());
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const open = () =>
      render(() => (
        <QueryClientProvider client={client}>
          <ApprovalLink id="approval-1" />
        </QueryClientProvider>
      ));
    const first = open();
    fireEvent.click(await screen.findByRole("button", { name: "Switch to other@example.test" }));
    expect(mocks.switchAccount).toHaveBeenCalledWith("other");
    expect(mocks.approve).not.toHaveBeenCalled();
    first.unmount();
    mocks.uid.current = "other";
    open();
    expect(await screen.findByRole("button", { name: "Approve once" })).toBeTruthy();
    expect(mocks.get).toHaveBeenLastCalledWith("approval-1");
    mocks.uid.current = "endpoint-owner";
  });

  it.each([
    { status: "expired" },
    { requiresPasskey: true },
    { toolName: "backroom__*" },
    { toolName: "personal_github_submit_review" },
  ])("withholds persistent approval for %o", async (overrides) => {
    mocks.get.mockResolvedValue(approval(overrides));
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <ApprovalLink id="approval-1" />
      </QueryClientProvider>
    ));
    await screen.findByTestId("approval-link");
    expect(screen.queryByRole("button", { name: "Always approve" })).toBeNull();
    if ("status" in overrides)
      expect(screen.queryByRole("button", { name: "Approve once" })).toBeNull();
  });

  it("opens a call in any state and decides a held one", async () => {
    mocks.get.mockResolvedValue(approval());
    mocks.approve.mockResolvedValue(approval({ status: "applied" }));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <ApprovalLink id="approval-1" />
        <ConfirmHost />
        <Toaster />
      </QueryClientProvider>
    ));
    expect(await screen.findByText(/held and has not run/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^approve once$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /run it/i }));
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledWith("approval-1"));
  });

  it("shows an already-approved call's result instead of an error", async () => {
    mocks.get.mockResolvedValue(
      approval({
        status: "applied",
        resolution: "approved",
        result: { key: "ENG-9" },
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <ApprovalLink id="approval-1" />
      </QueryClientProvider>
    ));
    expect(await screen.findByText(/"key": "ENG-9"/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^approve once$/i })).toBeNull();
  });
});

describe("groupApprovalsForDecision", () => {
  it("orders a group's calls in the order they were made", () => {
    const groups = groupApprovalsForDecision([
      approval({ id: "b", seq: 2 }),
      approval({ id: "a", seq: 1 }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.map((a) => a.id)).toEqual(["a", "b"]);
  });

  // "Approve all" must never sweep in a different tool, endpoint or session.
  it("splits on tool, endpoint and session", () => {
    const groups = groupApprovalsForDecision([
      approval({ id: "a" }),
      approval({ id: "b", toolName: "github__delete_branch" }),
      approval({ id: "c", endpointId: "endpoint-2" }),
      approval({ id: "d", sessionId: "sess-2" }),
      approval({ id: "e", tier: "read" }),
    ]);
    expect(groups).toHaveLength(5);
  });

  // Rows with no session or request id are unrelated calls, and bundling them
  // into one "" group would present them as a single decision.
  it("keeps origin-less rows apart", () => {
    const groups = groupApprovalsForDecision([
      approval({ id: "a", sessionId: "", requestId: "" }),
      approval({ id: "b", sessionId: "", requestId: "" }),
    ]);
    expect(groups).toHaveLength(2);
  });
});

describe("approval history paging", () => {
  // The review finding: a slow "older calls" request resolving after the filter
  // changed appended the old filter's rows to the new list.
  it("drops an older page that resolves after the filter changed", async () => {
    let release: (page: { approvals: ToolApproval[]; nextBefore: string }) => void = () => {};
    mocks.history.mockImplementation((input: { filter: string; before?: string }) => {
      if (input.before) return new Promise((resolve) => (release = resolve));
      return Promise.resolve({
        approvals: [
          approval({
            id: `${input.filter}-1`,
            status: "applied",
            toolTitle: `first ${input.filter}`,
          }),
        ],
        nextBefore: input.filter === "all" ? "2026-01-01T00:00:00Z" : "",
      });
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <ApprovalHistory companyId="omni" />
      </QueryClientProvider>
    ));
    fireEvent.click(await screen.findByRole("button", { name: /older calls/i }));
    fireEvent.click(screen.getByRole("button", { name: "Sensitive" }));
    await screen.findByText("first sensitive");

    release({
      approvals: [approval({ id: "stale", toolTitle: "stale row" })],
      nextBefore: "",
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("stale row")).toBeNull();
  });

  it("tells the person when older calls fail to load", async () => {
    mocks.history.mockImplementation((input: { before?: string }) =>
      input.before
        ? Promise.reject(new Error("history unavailable"))
        : Promise.resolve({
            approvals: [approval({ status: "applied" })],
            nextBefore: "cursor",
          }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <ApprovalHistory companyId="omni" />
        <Toaster />
      </QueryClientProvider>
    ));
    fireEvent.click(await screen.findByRole("button", { name: /older calls/i }));
    expect(await screen.findByText("history unavailable")).toBeTruthy();
  });

  // Review finding: paged rows and the cursor were component-local, so switching
  // company showed the previous company's older calls under the new one.
  it("does not carry older pages across a company switch", async () => {
    mocks.history.mockImplementation((input: { companyId: string; before?: string }) =>
      Promise.resolve(
        input.before
          ? {
              approvals: [
                approval({
                  id: `${input.companyId}-old`,
                  toolTitle: `older ${input.companyId}`,
                }),
              ],
              nextBefore: "",
            }
          : {
              approvals: [
                approval({
                  id: `${input.companyId}-new`,
                  status: "applied",
                  toolTitle: `newest ${input.companyId}`,
                }),
              ],
              nextBefore: "cursor",
            },
      ),
    );
    const [company, setCompany] = createSignal("acme");
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <ApprovalHistory companyId={company()} />
      </QueryClientProvider>
    ));
    fireEvent.click(await screen.findByRole("button", { name: /older calls/i }));
    await screen.findByText("older acme");

    setCompany("globex");
    await screen.findByText("newest globex");
    expect(screen.queryByText("older acme")).toBeNull();
    expect(screen.queryByText("newest acme")).toBeNull();
  });

  // Review finding: when page one refetched with a newer cursor, the rows it
  // pushed off the top were in neither page one nor the older page kept on
  // screen. The older page is dropped instead of leaving that gap.
  it("drops loaded older pages when the refreshed first page moves on", async () => {
    let firstPage = 0;
    mocks.history.mockImplementation((input: { before?: string }) => {
      if (input.before) {
        return Promise.resolve({
          approvals: [approval({ id: "old-1", toolTitle: "older row" })],
          nextBefore: "",
        });
      }
      firstPage += 1;
      return Promise.resolve(
        firstPage === 1
          ? {
              approvals: [
                approval({
                  id: "p1",
                  status: "applied",
                  toolTitle: "page one",
                }),
              ],
              nextBefore: "cursor-1",
            }
          : {
              approvals: [
                approval({
                  id: "p0",
                  status: "applied",
                  toolTitle: "brand new",
                }),
                approval({
                  id: "p1",
                  status: "applied",
                  toolTitle: "page one",
                }),
              ],
              nextBefore: "cursor-2",
            },
      );
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <ApprovalHistory companyId="omni" />
      </QueryClientProvider>
    ));
    fireEvent.click(await screen.findByRole("button", { name: /older calls/i }));
    await screen.findByText("older row");

    await client.invalidateQueries({ queryKey: ["tool-approvals"] });
    await screen.findByText("brand new");
    expect(screen.queryByText("older row")).toBeNull();
    expect(screen.getByRole("button", { name: /older calls/i })).toBeTruthy();
  });
});

// DITTO-1337: approving a held destructive app call re-runs it, the app files a
// second confirmation instead of executing, and the queue used to call that
// "ran". It must read as approved-but-not-run, with its deadline, until the one
// person who can confirm it does.
describe("approved calls waiting on a second confirmation", () => {
  // The confirm dialog is a page-wide singleton; one left open by a test would
  // hide the next test's dialog behind it.
  afterEach(() => closeConfirm());
  const future = () => new Date(Date.now() + 25 * 60_000).toISOString();
  function awaiting(overrides: Partial<ToolApproval> = {}): ToolApproval {
    return approval({
      id: "approval-9",
      status: "awaiting_confirmation",
      resolution: "approved",
      toolName: "jira__delete_issue",
      toolTitle: "Delete issue",
      summary: "jira__delete_issue(issue: DITTO-1278)",
      error: 'Approved here, but jira marks "Delete Issue" as destructive, so it has NOT run yet.',
      confirmation: {
        status: "awaiting_confirmation",
        proposalId: "prop-1",
        confirmerUid: "endpoint-owner",
        appName: "jira",
        actionName: "Delete Issue",
        expiresAt: future(),
        confirmedByUid: "",
        confirmedAt: "",
        approvePath: "/api/v2/users/endpoint-owner/composio/actions/prop-1/approve",
        denyPath: "/api/v2/users/endpoint-owner/composio/actions/prop-1/deny",
      },
      ...overrides,
    });
  }

  it("shows it as not run, with its expiry, apart from the held calls", async () => {
    mocks.list.mockResolvedValue({ approvals: [awaiting(), approval()], canDecide: true });
    renderPanel();
    expect(await screen.findByText("approved — not run yet")).toBeTruthy();
    expect(screen.getByText(/expires in 25 minutes/)).toBeTruthy();
    expect(screen.getAllByText(/has NOT run yet/).length).toBeGreaterThan(0);
    // Not offered for re-approval or swept into a held group's Approve all.
    const section = screen.getByTestId("awaiting-confirmation");
    expect(section.textContent).not.toMatch(/^Approve once$/m);
    expect(screen.getByTestId("approvals-list").textContent).not.toContain("Delete issue");
  });

  it("lets its confirmer run it, through the server's own route, after a confirmation", async () => {
    mocks.list.mockResolvedValue({ approvals: [awaiting()], canDecide: true });
    mocks.confirmNested.mockResolvedValue(undefined);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /confirm and run/i }));
    expect(await screen.findByText(/did not run when this call was approved/i)).toBeTruthy();
    expect(mocks.confirmNested).not.toHaveBeenCalled();
    const dialogButtons = screen.getAllByRole("button", { name: /confirm and run/i });
    fireEvent.click(dialogButtons[dialogButtons.length - 1]!);
    await waitFor(() =>
      expect(mocks.confirmNested).toHaveBeenCalledWith(
        expect.objectContaining({ id: "approval-9" }),
        "approve",
      ),
    );
  });

  it("tells anyone else who has to confirm it, and offers them no button", async () => {
    mocks.uid.current = "admin-user";
    try {
      mocks.list.mockResolvedValue({ approvals: [awaiting()], canDecide: true });
      renderPanel();
      expect(await screen.findByText(/Only endpoint-owner can confirm this/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /confirm and run/i })).toBeNull();
    } finally {
      mocks.uid.current = "endpoint-owner";
    }
  });

  it("never toasts an approval that filed a confirmation as having run", async () => {
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    mocks.approve.mockResolvedValue(awaiting({ id: "approval-1" }));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /^approve once$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /run it/i }));
    expect(
      await screen.findByText(/has not run yet: it needs a second confirmation before/i),
    ).toBeTruthy();
    // The row it returned is labelled "Delete issue"; it must not say it ran.
    expect(screen.queryByText(/^Delete issue ran/)).toBeNull();
  });

  it("says when the call's own approval was what confirmed it", async () => {
    mocks.history.mockResolvedValue({
      approvals: [
        awaiting({
          status: "applied",
          error: "",
          result: { deleted: "DITTO-1278" },
          confirmation: {
            ...awaiting().confirmation!,
            status: "approved",
            confirmedByUid: "endpoint-owner",
            confirmedAt: "2026-11-02T05:40:00Z",
            approvePath: "",
            denyPath: "",
          },
        }),
      ],
      nextBefore: "",
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(() => (
      <QueryClientProvider client={client}>
        <ApprovalHistory companyId="omni" />
      </QueryClientProvider>
    ));
    expect(await screen.findByText("approved")).toBeTruthy();
    expect(screen.getByText(/'s own approval/)).toBeTruthy();
    expect(screen.getByText("confirmed, and the action ran")).toBeTruthy();
  });

  it("reads as needing confirmation, then expired, in the history", async () => {
    mocks.history.mockResolvedValue({
      approvals: [
        awaiting(),
        awaiting({
          id: "approval-10",
          status: "expired",
          error: "…it expired at 2026-10-23T02:42:12Z. It did not run.",
          confirmation: {
            ...awaiting().confirmation!,
            status: "expired",
            expiresAt: "2026-10-23T02:42:12Z",
            approvePath: "",
            denyPath: "",
          },
        }),
      ],
      nextBefore: "",
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(() => (
      <QueryClientProvider client={client}>
        <ApprovalHistory companyId="omni" />
      </QueryClientProvider>
    ));
    expect(await screen.findByText("needs a second confirmation")).toBeTruthy();
    expect(screen.getByText(/expires in 25 minutes/)).toBeTruthy();
    expect(screen.getAllByText("expired").length).toBeGreaterThan(0);
    expect(screen.queryByText("approved")).toBeNull();
  });
});

// Runs last: its never-settling decision leaves the page-wide decision guard
// held for the rest of the file.
describe("decision guard feedback", () => {
  // Review finding: a confirmation opened before another decision started was
  // discarded without a word.
  it("says so when a confirmed decision is blocked by one already running", async () => {
    mocks.get.mockResolvedValue(approval());
    mocks.list.mockResolvedValue({ approvals: [approval()], canDecide: true });
    mocks.reject.mockReturnValue(new Promise(() => {}));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <ApprovalLink id="approval-1" />
        <ApprovalsPanel companyId="omni" companyName="Omni" />
        <ConfirmHost />
        <Toaster />
      </QueryClientProvider>
    ));
    const allows = await screen.findAllByRole("button", { name: /^approve once$/i });
    fireEvent.click(allows[allows.length - 1]!);
    await screen.findByRole("button", { name: /run it/i });

    fireEvent.click(screen.getAllByRole("button", { name: /don't run/i })[0]!);
    fireEvent.click(screen.getByRole("button", { name: /run it/i }));
    expect(await screen.findByText(/another approval decision is still in progress/i)).toBeTruthy();
    expect(mocks.approve).not.toHaveBeenCalled();
  });
});
