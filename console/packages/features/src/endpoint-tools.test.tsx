/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@heyditto/api-client";
import type { EndpointToolCatalog, InferenceEndpoint, MCPTool } from "@heyditto/api-client";
import { Toaster } from "@heyditto/console-ui";
import { EndpointTools } from "./endpoints/EndpointTools";

// What an endpoint may call, and what happens when it calls something
// dangerous.
//
// The failure this guards against is subtle and was live: the picker read the
// SIGNED-IN USER's connected servers, so a manager configuring an organization
// endpoint saw their own account's tools — neither what they could select nor
// what the endpoint would run. Everything here reads the endpoint.

const mocks = vi.hoisted(() => ({
  endpointTools: vi.fn(),
  update: vi.fn(),
  access: vi.fn(),
  connections: vi.fn(),
}));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    inferenceAPI: {
      ...actual.inferenceAPI,
      endpointTools: mocks.endpointTools,
      update: mocks.update,
      access: mocks.access,
      connections: mocks.connections,
    },
  };
});

function tool(overrides: Partial<MCPTool> = {}): MCPTool {
  return {
    name: "github__list_issues",
    title: "List issues",
    description: "List issues in a repository",
    kind: "read",
    group: "mcp: GitHub",
    enabled: true,
    requiresApproval: false,
    mcpServerId: "conn-github",
    tier: "read",
    tierSource: "annotations",
    ...overrides,
  };
}

function endpoint(overrides: Partial<InferenceEndpoint> = {}): InferenceEndpoint {
  return {
    id: "endpoint-1",
    companyId: "omni",
    slug: "fleet",
    name: "Fleet",
    model: "openai/gpt-4o",
    kgId: "",
    systemPrompt: "",
    streamGranularity: "tool",
    spendPeriod: "never",
    spendLimitTokens: null,
    spentTokens: 0,
    tools: [],
    aliases: {},
    modelRoutes: {},
    kindRoutes: {},
    subagentRoutes: {},
    modelMode: "default",
    billingMode: "ditto",
    routingMode: "cheap",
    providerOptions: {},
    contextCompaction: "balanced",
    memoryDepth: 5,
    maxToolRounds: 8,
    codeMode: true,
    toolApprovalMode: "park",
    autoApproveTools: [],
    requiredConnections: [],
    optionalConnections: [],
    recallEnabled: true,
    recordEnabled: true,
    recordTrace: false,
    recordAttachments: true,
    createdByUid: "",
    status: "active",
    activation: null,
    accessPolicy: null,
    createdAt: "2026-08-01T00:00:00Z",
    updatedAt: "2026-09-01T00:00:00Z",
    ...overrides,
  } as InferenceEndpoint;
}

function catalog(overrides: Partial<EndpointToolCatalog> = {}): EndpointToolCatalog {
  return {
    tools: [
      tool(),
      tool({
        name: "github__delete_repo",
        title: "Delete repository",
        description: "Permanently delete a repository",
        kind: "write",
        requiresApproval: true,
        tier: "gated",
        tierSource: "annotations",
      }),
    ],
    selected: [],
    toolApprovalMode: "park",
    autoApproveTools: [],
    unavailableSources: [],
    ...overrides,
  };
}

/**
 * `endpointCanManage` is the endpoint's OWN answer, which is allowed to widen
 * the org-level `canManage` gate. Left undefined, the endpoint names nobody and
 * the org role decides — the default every other test here wants.
 */
async function renderTools(
  props: {
    canManage?: boolean;
    endpointCanManage?: boolean;
    endpoint?: InferenceEndpoint;
  } = {},
) {
  mocks.access.mockResolvedValue(
    props.endpointCanManage === undefined ? {} : { canManage: props.endpointCanManage },
  );
  if (!mocks.connections.getMockImplementation())
    mocks.connections.mockResolvedValue({ connections: [], known: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rendered = render(() => (
    <QueryClientProvider client={client}>
      <EndpointTools endpoint={props.endpoint ?? endpoint()} canManage={props.canManage ?? true} />
      <Toaster />
    </QueryClientProvider>
  ));
  // Nothing is listed until someone searches; search for the source under test.
  await search("github");
  const exceptions = screen.queryByText(/^Run specific tools without asking/);
  if (exceptions) fireEvent.click(exceptions);
  const choices = screen.queryByText(/^Choose exceptions/);
  if (choices) fireEvent.click(choices);
  return { ...rendered, client };
}

/** Type into the picker's search, the only way the catalog is shown. */
async function search(term: string) {
  fireEvent.input(await screen.findByTestId("endpoint-tools-filter"), {
    target: { value: term },
  });
}

describe("endpoint tools", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("reads the catalog from the endpoint, not the caller", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    await renderTools();
    await waitFor(() => expect(mocks.endpointTools).toHaveBeenCalledWith("endpoint-1"));
    expect(await screen.findByText("List issues")).toBeTruthy();
  });

  it("marks a tool the server itself called destructive", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    await renderTools();
    await waitFor(() => expect(screen.getByText("Delete repository")).toBeTruthy());
    const chip = screen.getByTitle("The server says this changes or deletes things.");
    expect(chip.textContent).toContain("Changes data");
  });

  it.each([
    { available: true, label: "Requires approval" },
    { available: false, label: "Changes data" },
  ])(
    "describes approval only for a selected available destructive tool ($available)",
    async ({ available, label }) => {
      mocks.endpointTools.mockResolvedValue(
        catalog({
          tools: [
            tool({
              name: "github__delete_repo",
              title: "Delete repository",
              requiresApproval: true,
              enabled: available,
            }),
          ],
          selected: ["github__delete_repo"],
        }),
      );
      await renderTools();
      await waitFor(() =>
        expect(
          screen.getByTitle("The server says this changes or deletes things.").textContent,
        ).toContain(label),
      );
    },
  );

  // A connection that could not be opened contributes NO tools, so the catalog
  // it is missing from looks exactly like a catalog that never had them. These
  // guard the only signal that tells the two apart — observed live on
  // 2026-10-21, where a server the Connections screen called "connected" left
  // 198 selected tools invisible with no error on the page.
  describe("a connection that could not be opened", () => {
    const dead = {
      serverId: "srv-dead",
      name: "Sn118 backroom",
      prefix: "sn118_backroom",
      reason: "oauth_not_connected",
      reconnectUrl: "https://app.heyditto.ai/connections/mcp",
      personal: true,
    };

    it("names the connection, says its tools are absent, and offers the repair", async () => {
      mocks.endpointTools.mockResolvedValue(catalog({ unavailableSources: [dead] }));
      await renderTools();
      expect(await screen.findByText("A connection could not be opened")).toBeTruthy();
      expect(screen.getByText(/Sn118 backroom/)).toBeTruthy();
      expect(screen.getByText(/its authorization is gone/)).toBeTruthy();
      const link = screen.getByRole("link", { name: "Reconnect it" });
      expect(link.getAttribute("href")).toBe("https://app.heyditto.ai/connections/mcp");
    });

    it.each(["javascript:alert(1)", "data:text/html,unsafe", "http://app.test", "invalid"])(
      "does not render an unsafe reconnect URL: %s",
      async (reconnectUrl) => {
        mocks.endpointTools.mockResolvedValue(
          catalog({ unavailableSources: [{ ...dead, reconnectUrl }] }),
        );
        await renderTools();
        expect(await screen.findByText(/Reconnect it in Ditto settings\./)).toBeTruthy();
        expect(screen.queryByRole("link", { name: "Reconnect it" })).toBeNull();
      },
    );

    it("matches search tokens across the unavailable source's prefix and name", async () => {
      mocks.endpointTools.mockResolvedValue(
        catalog({ unavailableSources: [{ ...dead, name: "Operations" }] }),
      );
      await renderTools();
      await waitFor(() => expect(screen.getByText("List issues")).toBeTruthy());
      fireEvent.input(screen.getByTestId("endpoint-tools-filter"), {
        target: { value: "sn118 operations" },
      });
      expect(await screen.findByText("That connection could not be opened")).toBeTruthy();
      expect(screen.queryByText("No matching tools")).toBeNull();
    });

    it("sends an organization's connection to whoever connected it, with no link", async () => {
      mocks.endpointTools.mockResolvedValue(
        catalog({ unavailableSources: [{ ...dead, personal: false }] }),
      );
      await renderTools();
      expect(
        await screen.findByText(/Whoever connected it for this organization needs to reconnect it/),
      ).toBeTruthy();
      expect(screen.queryByRole("link", { name: "Reconnect it" })).toBeNull();
    });

    it("answers a search for its tools with the reason, not 'No matching tools'", async () => {
      mocks.endpointTools.mockResolvedValue(catalog({ unavailableSources: [dead] }));
      await renderTools();
      await waitFor(() => expect(screen.getByText("List issues")).toBeTruthy());
      fireEvent.input(screen.getByTestId("endpoint-tools-filter"), {
        target: { value: "sn118_backroom" },
      });
      expect(await screen.findByText("That connection could not be opened")).toBeTruthy();
      expect(screen.queryByText("No matching tools")).toBeNull();
    });

    it("keeps the ordinary empty state for a search that matches nothing at all", async () => {
      mocks.endpointTools.mockResolvedValue(catalog({ unavailableSources: [dead] }));
      await renderTools();
      await waitFor(() => expect(screen.getByText("List issues")).toBeTruthy());
      fireEvent.input(screen.getByTestId("endpoint-tools-filter"), {
        target: { value: "zzzz-nothing-matches" },
      });
      expect(await screen.findByText("No matching tools")).toBeTruthy();
    });

    it("says nothing when every connection opened", async () => {
      mocks.endpointTools.mockResolvedValue(catalog());
      await renderTools();
      await waitFor(() => expect(screen.getByText("List issues")).toBeTruthy());
      expect(screen.queryByText(/could not be opened/)).toBeNull();
    });
  });

  it("lists no tools until someone searches, and says what can be added", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    await renderTools();
    await search("");
    await waitFor(() =>
      expect(screen.queryAllByRole("checkbox", { name: /list issues/i })).toHaveLength(0),
    );
    expect(screen.getByText(/2 tools from 1 source can be added/)).toBeTruthy();
    expect(screen.getByText(/Nothing shared yet/)).toBeTruthy();
    // A shortcut fills the search rather than listing the source.
    fireEvent.click(screen.getByRole("button", { name: "GitHub (server)" }));
    expect(await screen.findByRole("checkbox", { name: /list issues/i })).toBeTruthy();
  });

  it("reports a search that matches nothing", async () => {
    mocks.endpointTools.mockResolvedValue(catalog({ selected: ["github__list_issues"] }));
    await renderTools();
    await search("unmatched-query");
    expect(await screen.findByText("No matching tools")).toBeTruthy();
  });

  // A guess and a declaration are different evidence, and an operator deciding
  // what an endpoint may run should be able to tell them apart.
  it("says when the classification was inferred from a name", async () => {
    mocks.endpointTools.mockResolvedValue(
      catalog({
        tools: [
          tool({
            name: "acme__nuke_everything",
            title: "Nuke everything",
            requiresApproval: true,
            tier: "gated",
            tierSource: "heuristic",
          }),
        ],
      }),
    );
    await renderTools();
    await waitFor(() =>
      expect(screen.getByTitle("Judged destructive from its name.")).toBeTruthy(),
    );
  });

  it("saves a selection as it is made, without a save button", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    mocks.update.mockResolvedValue(endpoint({ tools: ["github__list_issues"] }));
    await renderTools();

    const checkbox = await screen.findByRole("checkbox", { name: /list issues/i });
    fireEvent.click(checkbox);
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    const [id, input] = mocks.update.mock.calls[0] as [string, { tools: string[] }];
    expect(id).toBe("endpoint-1");
    expect(input.tools).toContain("github__list_issues");
  });

  it("changes the approval policy", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    mocks.update.mockResolvedValue(endpoint({ toolApprovalMode: "warn" }));
    await renderTools();

    const select = await screen.findByRole("combobox", { name: "Approval policy" });
    fireEvent.change(select, { target: { value: "warn" } });
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("endpoint-1", { toolApprovalMode: "warn" }),
    );
  });

  // Client approvals hand the gate to whoever runs the session, so the page
  // says so the moment it is on rather than leaving it to a hint.
  it("hands approval to the coding agent on native MCP and says what that means", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    mocks.update.mockResolvedValue(endpoint({ clientApprovals: true }));
    await renderTools();

    expect(screen.queryByText(/approval is handed to the client/i)).toBeNull();
    const toggle = await screen.findByRole("checkbox", {
      name: /let the coding agent ask on native mcp/i,
    });
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("endpoint-1", { clientApprovals: true }),
    );
    expect(await screen.findByText(/approval is handed to the client/i)).toBeTruthy();
  });

  // Someone else's change that lands while this tab is saving must not be lost
  // when the save finishes.
  it("applies an endpoint change that arrived during a save once it ends", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    let finish!: (value: InferenceEndpoint) => void;
    mocks.update.mockReturnValue(new Promise<InferenceEndpoint>((resolve) => (finish = resolve)));
    const [current, setCurrent] = createSignal(endpoint());
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(() => (
      <QueryClientProvider client={client}>
        <EndpointTools endpoint={current()} canManage />
        <Toaster />
      </QueryClientProvider>
    ));

    fireEvent.click(
      await screen.findByRole("checkbox", { name: /let the coding agent ask on native mcp/i }),
    );
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("endpoint-1", { clientApprovals: true }),
    );
    // Another manager turned it off while our save was in flight.
    setCurrent(endpoint({ clientApprovals: false, autoApproveTools: ["x"] }));
    finish(endpoint({ clientApprovals: true }));
    await waitFor(() =>
      expect(
        (
          screen.getByRole("checkbox", {
            name: /let the coding agent ask on native mcp/i,
          }) as HTMLInputElement
        ).checked,
      ).toBe(false),
    );
  });

  // Warn is the state an endpoint inherits because it predates approvals, and
  // it holds nothing. Saying so is the difference between a rollout and a
  // false sense of safety.
  it("warns that warn mode is not holding anything", async () => {
    mocks.endpointTools.mockResolvedValue(catalog({ toolApprovalMode: "warn" }));
    await renderTools();
    expect(await screen.findByText(/nothing is being held/i)).toBeTruthy();
  });

  it("offers pre-authorization only for gated tools that are selected", async () => {
    mocks.endpointTools.mockResolvedValue(catalog({ selected: ["github__delete_repo"] }));
    await renderTools();
    expect(
      await screen.findByRole("checkbox", { name: /run delete repository without asking/i }),
    ).toBeTruthy();
    // The read is selected in no scenario here, and a read is never held, so it
    // must never be offered as something to pre-authorize.
    expect(screen.queryByRole("checkbox", { name: /run list issues without asking/i })).toBeNull();
  });

  it("counts and names only selected gated approval exceptions", async () => {
    mocks.endpointTools.mockResolvedValue(
      catalog({
        selected: ["github__delete_repo"],
        autoApproveTools: ["retired_tool", "github__list_issues"],
      }),
    );
    await renderTools();
    expect(screen.getByText("Run specific tools without asking (0)")).toBeTruthy();
    expect(screen.queryByText(/Allowed without asking:/)).toBeNull();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /run delete repository without asking/i }),
    );
    await waitFor(() =>
      expect(screen.getByText("Run specific tools without asking (1)")).toBeTruthy(),
    );
    expect(screen.getByText("Allowed without asking: Delete repository.")).toBeTruthy();
  });

  // Leaving a de-selected tool pre-authorized would silently re-authorize it if
  // it were ever selected again.
  it("drops a pre-authorization when the tool is de-selected", async () => {
    mocks.endpointTools.mockResolvedValue(
      catalog({ selected: ["github__delete_repo"], autoApproveTools: ["github__delete_repo"] }),
    );
    mocks.update.mockResolvedValue(endpoint());
    await renderTools();

    fireEvent.click(await screen.findByRole("checkbox", { name: /^delete repository/i }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    const [, input] = mocks.update.mock.calls[0] as [
      string,
      { tools: string[]; autoApproveTools: string[] },
    ];
    expect(input.tools).not.toContain("github__delete_repo");
    expect(input.autoApproveTools).not.toContain("github__delete_repo");
  });

  it("explains what Code Mode does to this selection", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    await renderTools();
    expect(await screen.findByText(/code mode is on/i)).toBeTruthy();
  });

  // The Access tab beside this one resolves `canManage` as
  // `access.canManage ?? the org role`, so a member named on the endpoint may
  // manage it. This tab has to agree, or the two disagree about who may edit.
  it("lets a member named on the endpoint edit it", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    await renderTools({ canManage: false, endpointCanManage: true });

    const checkbox = await screen.findByRole("checkbox", { name: /list issues/i });
    await waitFor(() => expect(checkbox.hasAttribute("disabled")).toBe(false));
    expect(screen.queryByText(/read-only/i)).toBeNull();
  });

  // And it may only widen. An endpoint that says no does not overrule a manager.
  it("keeps a manager in control when the endpoint names nobody", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    await renderTools({ canManage: true });

    const checkbox = await screen.findByRole("checkbox", { name: /list issues/i });
    await waitFor(() => expect(checkbox.hasAttribute("disabled")).toBe(false));
  });

  it("gives a member no control the API would refuse", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    await renderTools({ canManage: false });

    await waitFor(() => expect(screen.getByText("Read-only", { exact: true })).toBeTruthy());
    const readOnlyCheckbox = await screen.findByRole("checkbox", { name: /list issues/i });
    expect(readOnlyCheckbox.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("combobox", { name: "Approval policy" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("enables an entire group in one request without authorizing destructive tools", async () => {
    mocks.endpointTools.mockResolvedValue(catalog({ selected: ["other_tool"] }));
    mocks.update.mockResolvedValue(endpoint());
    await renderTools();
    fireEvent.click(screen.getByRole("button", { name: "Share all GitHub (server) tools" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
      tools: ["other_tool", "github__list_issues", "github__delete_repo"],
      autoApproveTools: [],
    });
    expect(screen.getByRole("combobox", { name: "Approval policy" })).toHaveProperty(
      "value",
      "park",
    );
  });

  it("blocks overlapping saves and restores the previous selection on failure", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    let rejectSave!: (cause: Error) => void;
    mocks.update.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectSave = reject;
        }),
    );
    await renderTools();
    fireEvent.click(screen.getByRole("button", { name: "Share all GitHub (server) tools" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("checkbox", { name: /list issues/i })).toHaveProperty("disabled", true);
    rejectSave(new Error("offline"));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("status")
          .some((status) => /Your previous settings are restored/.test(status.textContent ?? "")),
      ).toBe(true),
    );
    expect(screen.getByRole("checkbox", { name: /list issues/i })).toHaveProperty("checked", false);
    expect(screen.getByRole("button", { name: "Share all GitHub (server) tools" })).toHaveProperty(
      "disabled",
      false,
    );
  });

  it.each(["selection", "policy", "exception"] as const)(
    "keeps pending %s settings when a background catalog refetch returns old values",
    async (change) => {
      const before = catalog({
        selected: ["github__delete_repo"],
        autoApproveTools: ["github__delete_repo"],
      });
      mocks.endpointTools.mockResolvedValue(before);
      let resolveSave!: (result: InferenceEndpoint) => void;
      mocks.update.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveSave = resolve;
          }),
      );
      const { client } = await renderTools();
      if (change === "selection") {
        fireEvent.click(screen.getByRole("checkbox", { name: /^delete repository/i }));
      } else if (change === "exception") {
        fireEvent.click(
          screen.getByRole("checkbox", { name: /^Run Delete repository without asking/i }),
        );
      } else {
        fireEvent.change(screen.getByRole("combobox", { name: "Approval policy" }), {
          target: { value: "off" },
        });
      }
      await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
      const stale = {
        ...before,
        tools: before.tools.map((entry) => ({ ...entry, title: `${entry.title} refreshed` })),
      };
      mocks.endpointTools.mockResolvedValue(stale);
      await client.refetchQueries({ queryKey: queryKeys.endpointTools("endpoint-1") });
      // The changed label proves the refetch has rendered before inspecting settings.
      const refreshed = await screen.findByRole("checkbox", {
        name: /^delete repository refreshed/i,
      });
      expect(refreshed).toHaveProperty("checked", change !== "selection");
      expect(screen.getByRole("combobox", { name: "Approval policy" })).toHaveProperty(
        "value",
        change === "policy" ? "off" : "park",
      );
      if (change === "selection")
        expect(screen.queryByText(/^Run specific tools without asking/)).toBeNull();
      if (change === "exception")
        expect(
          screen.getByRole("checkbox", {
            name: /^Run Delete repository refreshed without asking/i,
          }),
        ).toHaveProperty("checked", false);
      const confirmed =
        change === "selection"
          ? { ...stale, selected: [], autoApproveTools: [] }
          : change === "policy"
            ? { ...stale, toolApprovalMode: "off" }
            : { ...stale, autoApproveTools: [] };
      mocks.endpointTools.mockResolvedValue(confirmed);
      resolveSave(endpoint());
      await waitFor(() => expect(refreshed).toHaveProperty("disabled", false));
      expect(refreshed).toHaveProperty("checked", change !== "selection");
      expect(screen.getByRole("combobox", { name: "Approval policy" })).toHaveProperty(
        "value",
        change === "policy" ? "off" : "park",
      );
    },
  );

  it("resets inspection state and does not roll back a different endpoint after a delayed failure", async () => {
    mocks.access.mockResolvedValue({ canManage: true });
    mocks.endpointTools.mockImplementation((id: string) =>
      Promise.resolve(
        catalog({
          selected: id === "endpoint-2" ? ["github__list_issues"] : [],
          toolApprovalMode: id === "endpoint-2" ? "warn" : "park",
        }),
      ),
    );
    let rejectSave!: (cause: Error) => void;
    mocks.update.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectSave = reject;
        }),
    );
    const [current, setCurrent] = createSignal(endpoint());
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(() => (
      <QueryClientProvider client={client}>
        <EndpointTools endpoint={current()} canManage />
        <Toaster />
      </QueryClientProvider>
    ));
    await search("github");
    fireEvent.click(screen.getByRole("button", { name: "Share all GitHub (server) tools" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    setCurrent(endpoint({ id: "endpoint-2", name: "Second endpoint" }));
    // A different endpoint starts from its own (empty) search.
    await waitFor(() =>
      expect((screen.getByTestId("endpoint-tools-filter") as HTMLInputElement).value).toBe(""),
    );
    await search("github");
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: /list issues/i })).toHaveProperty(
        "checked",
        true,
      ),
    );
    rejectSave(new Error("offline"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Share all GitHub (server) tools" }),
      ).toHaveProperty("disabled", false),
    );
    expect(screen.getByRole("checkbox", { name: /list issues/i })).toHaveProperty("checked", true);
    expect(screen.getByRole("combobox", { name: "Approval policy" })).toHaveProperty(
      "value",
      "warn",
    );
  });

  it("keeps inspection state when the same endpoint refreshes", async () => {
    mocks.access.mockResolvedValue({ canManage: true });
    mocks.endpointTools.mockResolvedValue(catalog({ selected: ["github__list_issues"] }));
    const [current, setCurrent] = createSignal(endpoint());
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(() => (
      <QueryClientProvider client={client}>
        <EndpointTools endpoint={current()} canManage />
      </QueryClientProvider>
    ));
    await search("github");
    await screen.findByRole("checkbox", { name: /list issues/i });
    setCurrent(endpoint({ name: "Renamed endpoint" }));
    await waitFor(() =>
      expect((screen.getByTestId("endpoint-tools-filter") as HTMLInputElement).value).toBe(
        "github",
      ),
    );
    expect(screen.getByRole("checkbox", { name: /list issues/i })).toHaveProperty("checked", true);
  });
});

// DITTO-2393: the two ways a team uses a tool, and required vs optional for
// the second. Each assertion is on the PATCH the backend would receive, since
// that is what decides whose account a tool acts as.
describe("share with the team vs teammates connect their own", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    mocks.connections.mockReset();
  });

  const jira = (overrides: Partial<MCPTool> = {}) =>
    tool({
      name: "jira__search_issues",
      title: "Jira: search issues",
      description: "Search issues",
      group: "Jira",
      mcpServerId: undefined,
      ...overrides,
    });
  const jiraCatalog = (overrides: Partial<EndpointToolCatalog> = {}) =>
    catalog({
      tools: [
        ...catalog().tools,
        jira(),
        jira({
          name: "jira__delete_issue",
          title: "Jira: delete issue",
          requiresApproval: true,
          tier: "gated",
          tierSource: "catalog",
        }),
      ],
      ...overrides,
    });

  it("puts enabled tools in the shared list and removes a source in one request", async () => {
    mocks.endpointTools.mockResolvedValue(jiraCatalog({ selected: ["github__list_issues"] }));
    mocks.update.mockResolvedValue(endpoint());
    await renderTools();
    await search("");
    const shared = await screen.findByRole("region", { name: "Shared with your team" });
    expect(shared.textContent).toContain("GitHub (server)");
    expect(shared.textContent).toContain("1 of 2 tools");
    fireEvent.click(
      screen.getByRole("button", { name: "Remove GitHub (server) from this endpoint" }),
    );
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("endpoint-1", { tools: [], autoApproveTools: [] }),
    );
  });

  it("has teammates connect an app themselves, pinned and enabled in one save", async () => {
    mocks.endpointTools.mockResolvedValue(jiraCatalog());
    mocks.update.mockResolvedValue(endpoint());
    await renderTools();
    await search("jira");
    fireEvent.click(
      await screen.findByRole("button", { name: "Have teammates connect Jira themselves" }),
    );
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
      requiredConnections: ["jira"],
      optionalConnections: [],
      tools: ["jira__search_issues", "jira__delete_issue"],
      autoApproveTools: [],
    });
    // Required is the default, and the page says what required means.
    const row = document.querySelector('[data-required-app="jira"]')!;
    expect(row.textContent).toContain("Required: a teammate who has not connected it is refused");
    expect(document.querySelector('[data-enabled-source="Jira"]')).toBeNull();
  });

  it("marks a team-connect app optional, and back to required", async () => {
    mocks.endpointTools.mockResolvedValue(jiraCatalog({ selected: ["jira__search_issues"] }));
    mocks.update.mockResolvedValue(endpoint());
    await renderTools({ endpoint: endpoint({ requiredConnections: ["jira"] }) });
    const group = await screen.findByRole("group", {
      name: "Is Jira required or optional for teammates",
    });
    const row = document.querySelector('[data-required-app="jira"]')!;
    fireEvent.click(within(group).getByRole("button", { name: "Optional" }));
    // Moving between the lists is one write: the row is never unmounted, which
    // it was when required and optional were set one after the other.
    expect(row.isConnected).toBe(true);
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
        requiredConnections: [],
        optionalConnections: ["jira"],
      }),
    );
    await waitFor(() =>
      expect(
        within(group).getByRole("button", { name: "Optional" }).getAttribute("aria-pressed"),
      ).toBe("true"),
    );
    expect(
      screen.getByText(/A teammate who has not connected it just does not get these tools/),
    ).toBeTruthy();
    // The save holds the controls; the next change waits for it.
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "Required" }).hasAttribute("disabled")).toBe(
        false,
      ),
    );
    fireEvent.click(within(group).getByRole("button", { name: "Required" }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenLastCalledWith("endpoint-1", {
        requiredConnections: ["jira"],
        optionalConnections: [],
      }),
    );
    expect(row.isConnected).toBe(true);
  });

  it("removes a team-connect app and its tools in ONE save, so nothing falls back to shared", async () => {
    mocks.endpointTools.mockResolvedValue(
      jiraCatalog({ selected: ["jira__search_issues", "github__list_issues"] }),
    );
    mocks.update.mockResolvedValue(endpoint());
    await renderTools({ endpoint: endpoint({ optionalConnections: ["jira"] }) });
    fireEvent.click(await screen.findByRole("button", { name: "Remove Jira from this endpoint" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
      requiredConnections: [],
      optionalConnections: [],
      tools: ["github__list_issues"],
      autoApproveTools: [],
    });
  });

  it("restores who connects an app when the save fails", async () => {
    mocks.endpointTools.mockResolvedValue(jiraCatalog({ selected: ["jira__search_issues"] }));
    mocks.update.mockRejectedValue(new Error("offline"));
    await renderTools({ endpoint: endpoint({ requiredConnections: ["jira"] }) });
    const group = await screen.findByRole("group", {
      name: "Is Jira required or optional for teammates",
    });
    fireEvent.click(within(group).getByRole("button", { name: "Optional" }));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("status")
          .some((status) => /Your previous settings are restored/.test(status.textContent ?? "")),
      ).toBe(true),
    );
    expect(
      within(group).getByRole("button", { name: "Required" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  // An endpoint-level manage grant may change which tools are on, but who
  // connects an app is organization policy the backend refuses to that member.
  it("lets an endpoint manager choose tools but not who connects an app", async () => {
    mocks.endpointTools.mockResolvedValue(jiraCatalog({ selected: ["jira__search_issues"] }));
    await renderTools({
      canManage: false,
      endpointCanManage: true,
      endpoint: endpoint({ requiredConnections: ["jira"] }),
    });
    expect(screen.getByLabelText("Approval policy").hasAttribute("disabled")).toBe(true);
    await search("jira");
    const checkbox = await screen.findByRole("checkbox", { name: /jira: delete issue/i });
    await waitFor(() => expect(checkbox.hasAttribute("disabled")).toBe(false));
    expect(
      screen.getByText(/An organization owner or admin chooses which apps teammates connect/),
    ).toBeTruthy();
    const group = screen.getByRole("group", { name: "Is Jira required or optional for teammates" });
    expect(within(group).getByRole("button", { name: "Optional" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(
      screen
        .getByRole("button", { name: "Remove Jira from this endpoint" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("never sends optionalConnections to a backend that does not have it", async () => {
    mocks.endpointTools.mockResolvedValue(jiraCatalog());
    mocks.update.mockResolvedValue(endpoint());
    await renderTools({ endpoint: endpoint({ optionalConnections: undefined }) });
    await search("jira");
    fireEvent.click(
      await screen.findByRole("button", { name: "Have teammates connect Jira themselves" }),
    );
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    const [, patch] = mocks.update.mock.calls[0] as [string, Record<string, unknown>];
    expect(patch.requiredConnections).toEqual(["jira"]);
    expect("optionalConnections" in patch).toBe(false);
    expect(screen.getByText(/cannot store optional apps yet/)).toBeTruthy();
    const group = screen.getByRole("group", { name: "Is Jira required or optional for teammates" });
    expect(within(group).getByRole("button", { name: "Optional" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("shows the viewer's own connection state for each team-connect app", async () => {
    mocks.connections.mockResolvedValue({
      connections: [
        {
          app: "jira",
          name: "Jira",
          connectUrl: "https://app.test/connect/jira",
          connected: false,
          required: true,
        },
        { app: "github", name: "GitHub", connectUrl: "", connected: true, required: false },
      ],
      known: true,
    });
    mocks.endpointTools.mockResolvedValue(jiraCatalog());
    await renderTools({
      endpoint: endpoint({ requiredConnections: ["jira"], optionalConnections: ["github"] }),
    });
    const jiraRow = await waitFor(() => {
      const row = document.querySelector('[data-required-app="jira"]');
      expect(row?.textContent).toContain("You have not connected it");
      return row!;
    });
    expect(
      within(jiraRow as HTMLElement)
        .getByRole("link", { name: "Connect yours" })
        .getAttribute("href"),
    ).toBe("https://app.test/connect/jira");
    expect(document.querySelector('[data-required-app="github"]')?.textContent).toContain(
      "Your connection",
    );
  });

  it("can still ask teammates for an app this endpoint's catalog does not carry", async () => {
    mocks.endpointTools.mockResolvedValue(catalog());
    mocks.update.mockResolvedValue(endpoint());
    await renderTools();
    await search("linear");
    fireEvent.click(
      await screen.findByRole("button", { name: /Teammates connect “linear” themselves/ }),
    );
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
        requiredConnections: ["linear"],
        optionalConnections: [],
      }),
    );
    await waitFor(() =>
      expect(document.querySelector('[data-required-app="linear"]')?.textContent).toContain(
        "No tools from this app in this endpoint's catalog yet",
      ),
    );
  });

  // The backend caps each list at 20 and refuses the whole save past it.
  it("offers no 21st required app", async () => {
    const full = Array.from({ length: 20 }, (_, index) => `app${index + 1}`);
    mocks.endpointTools.mockResolvedValue(jiraCatalog());
    await renderTools({ endpoint: endpoint({ requiredConnections: full }) });
    await search("jira");
    const add = await screen.findByRole("button", {
      name: "Have teammates connect Jira themselves",
    });
    expect(add.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/20 apps is the most each list can hold/)).toBeTruthy();
    // Moving one of the 20 to optional still has room there.
    const group = screen.getByRole("group", { name: "Is app1 required or optional for teammates" });
    expect(within(group).getByRole("button", { name: "Optional" }).hasAttribute("disabled")).toBe(
      false,
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  // Review (console#166): Remove must take every stored name of the app
  // and its exceptions, available or not, in this catalog or not — else a tool
  // that comes back later runs unpinned on the shared connection.
  it("removes every stored name of the app and its exceptions in one save", async () => {
    mocks.endpointTools.mockResolvedValue(
      jiraCatalog({
        tools: [
          ...jiraCatalog().tools,
          jira({ name: "jira__disabled", title: "Jira: disabled", enabled: false }),
        ],
        selected: ["jira__search_issues", "jira__disabled", "jira__absent", "github__list_issues"],
        autoApproveTools: ["jira__delete_issue", "jira__absent", "github__list_issues"],
      }),
    );
    mocks.update.mockResolvedValue(endpoint());
    await renderTools({ endpoint: endpoint({ requiredConnections: ["jira"] }) });
    fireEvent.click(await screen.findByRole("button", { name: "Remove Jira from this endpoint" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
      requiredConnections: [],
      optionalConnections: [],
      tools: ["github__list_issues"],
      autoApproveTools: ["github__list_issues"],
    });
  });

  it("has no team half on a personal endpoint", async () => {
    mocks.endpointTools.mockResolvedValue(jiraCatalog({ selected: ["jira__search_issues"] }));
    await renderTools({ endpoint: endpoint({ companyId: "" }) });
    await search("jira");
    expect(await screen.findByText("Enabled tools")).toBeTruthy();
    expect(screen.queryByText("Teammates connect their own")).toBeNull();
    expect(screen.queryByRole("button", { name: /teammates connect/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Enable all Jira tools" })).toBeTruthy();
  });
});

// Nov 7 report (DITTO-2393): Slack listed as a shared tool. The backend labels
// whose account each tool acts through; the picker must follow that label, not
// guess from the tool's name — native Slack is `slack_personal_*`.
describe("tools the backend labels as each teammate's own account", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    mocks.connections.mockReset();
  });

  const slack = (action: string, overrides: Partial<MCPTool> = {}) =>
    tool({
      name: `slack_personal_${action}`,
      title: `Slack: ${action.replace(/_/g, " ")}`,
      description: "Through your own Slack chat connection",
      group: "Slack",
      mcpServerId: undefined,
      appId: "slack",
      connection: "member",
      connectionApp: "slack",
      ...overrides,
    });
  const orgServer = (action: string) =>
    tool({
      name: `linear__${action}`,
      title: `Linear: ${action}`,
      group: "mcp: Linear",
      connection: "shared",
      connectionApp: undefined,
    });
  const google = tool({
    name: "gmail_search",
    title: "Gmail: search",
    group: "google",
    mcpServerId: undefined,
    connection: "member",
    connectionApp: undefined,
  });
  const labelled = (overrides: Partial<EndpointToolCatalog> = {}) =>
    catalog({
      tools: [
        slack("read_messages"),
        slack("send_message", { requiresApproval: true, tier: "gated", tierSource: "catalog" }),
        orgServer("search_issues"),
        google,
        tool({
          name: "search_web",
          title: "Search the web",
          group: "built-in",
          connection: "none",
        }),
      ],
      ...overrides,
    });

  it("never lists enabled Slack as shared; it waits under teammates as Not set", async () => {
    mocks.endpointTools.mockResolvedValue(
      labelled({ selected: ["slack_personal_read_messages", "slack_personal_send_message"] }),
    );
    await renderTools();
    await search("");
    const shared = await screen.findByRole("region", { name: "Shared with your team" });
    expect(shared.textContent).not.toContain("Slack");
    const row = await waitFor(() => {
      const found = document.querySelector('[data-member-source="slack"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    expect(row.textContent).toContain("2 of 2 tools enabled");
    expect(row.textContent).toContain("Not set");
    const group = within(row).getByRole("group", {
      name: "Is Slack required or optional for teammates",
    });
    for (const name of ["Required", "Optional"])
      expect(within(group).getByRole("button", { name }).getAttribute("aria-pressed")).toBe(
        "false",
      );
    // /connections only reports pinned apps; no claim about this one.
    expect(row.textContent).not.toContain("You have not connected it");
    expect(within(row).queryByRole("button", { name: /Share your Slack connection/ })).toBeNull();
  });

  it("finds Slack by a partial search and offers Required or Optional, never Share", async () => {
    mocks.endpointTools.mockResolvedValue(labelled());
    mocks.update.mockResolvedValue(endpoint());
    await renderTools();
    await search("slac");
    const hit = await waitFor(() => {
      const found = document.querySelector('[data-search-hit][data-tool-group="Slack"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    expect(hit.textContent).toContain("it cannot be shared");
    expect(within(hit).queryByRole("button", { name: /^Share / })).toBeNull();
    expect(
      within(hit).getByRole("button", { name: "Have teammates connect Slack themselves" }),
    ).toBeTruthy();
    fireEvent.click(within(hit).getByRole("button", { name: "Make Slack optional for teammates" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
      requiredConnections: [],
      optionalConnections: ["slack"],
      tools: ["slack_personal_read_messages", "slack_personal_send_message"],
      autoApproveTools: [],
    });
  });

  it("sets an enabled, unset Slack to Required, then Optional", async () => {
    mocks.endpointTools.mockResolvedValue(labelled({ selected: ["slack_personal_read_messages"] }));
    mocks.update.mockResolvedValue(endpoint());
    await renderTools();
    const group = await screen.findByRole("group", {
      name: "Is Slack required or optional for teammates",
    });
    fireEvent.click(within(group).getByRole("button", { name: "Required" }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
        requiredConnections: ["slack"],
        optionalConnections: [],
      }),
    );
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "Optional" }).hasAttribute("disabled")).toBe(
        false,
      ),
    );
    fireEvent.click(within(group).getByRole("button", { name: "Optional" }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenLastCalledWith("endpoint-1", {
        requiredConnections: [],
        optionalConnections: ["slack"],
      }),
    );
  });

  // be-4323 hosted run: every Slack tool was "not available to this endpoint"
  // (judged for the endpoint's own account), which hid Required/Optional.
  it("offers Required/Optional for a per-member app whose tools are unavailable to the endpoint", async () => {
    mocks.endpointTools.mockResolvedValue(
      labelled({
        tools: [
          slack("read_messages", { enabled: false }),
          slack("send_message", { enabled: false, requiresApproval: true }),
        ],
        selected: ["search_web"],
      }),
    );
    mocks.update.mockResolvedValue(endpoint());
    await renderTools();
    await search("slac");
    const pin = await screen.findByRole("button", {
      name: "Have teammates connect Slack themselves",
    });
    await waitFor(() => expect(pin.hasAttribute("disabled")).toBe(false));
    fireEvent.click(pin);
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    // Policy only: unavailable tools are never selected on the endpoint's behalf.
    expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
      requiredConnections: ["slack"],
      optionalConnections: [],
      tools: ["search_web"],
      autoApproveTools: [],
    });
  });

  it("keeps the organization's own server shareable and never team-connect", async () => {
    mocks.endpointTools.mockResolvedValue(labelled());
    await renderTools();
    await search("linear");
    const hit = await waitFor(() => {
      const found = document.querySelector('[data-search-hit][data-tool-group="mcp: Linear"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    expect(
      within(hit).getByRole("button", { name: "Share all Linear (server) tools" }),
    ).toBeTruthy();
    expect(within(hit).queryByRole("button", { name: /teammates/i })).toBeNull();
  });

  it("says when a per-user source cannot be Required or Optional", async () => {
    mocks.endpointTools.mockResolvedValue(labelled({ selected: ["gmail_search"] }));
    await renderTools();
    const row = await waitFor(() => {
      const found = document.querySelector('[data-member-source="source:google"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    expect(row.textContent).toContain("Required or Optional is not available for this app yet");
    expect(within(row).queryByRole("group")).toBeNull();
  });

  it("removes a stale native-named tool with its app", async () => {
    mocks.endpointTools.mockResolvedValue(
      labelled({
        selected: ["slack_personal_read_messages", "slack_personal_retired", "search_web"],
        autoApproveTools: ["slack_personal_retired"],
      }),
    );
    mocks.update.mockResolvedValue(endpoint());
    await renderTools({ endpoint: endpoint({ optionalConnections: ["slack"] }) });
    fireEvent.click(await screen.findByRole("button", { name: "Remove Slack from this endpoint" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith("endpoint-1", {
      requiredConnections: [],
      optionalConnections: [],
      tools: ["search_web"],
      autoApproveTools: [],
    });
  });

  // Review (console#166): an endpoint without optionalConnections cannot store
  // Optional; saving would report success and change nothing.
  it("refuses Optional on a backend that cannot store it", async () => {
    mocks.endpointTools.mockResolvedValue(labelled({ selected: ["slack_personal_read_messages"] }));
    await renderTools({ endpoint: endpoint({ optionalConnections: undefined }) });
    const group = await screen.findByRole("group", {
      name: "Is Slack required or optional for teammates",
    });
    fireEvent.click(within(group).getByRole("button", { name: "Optional" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  // Review (console#166): when no pin action is usable, plain Enable stays.
  it("keeps bulk Enable for someone who may edit tools but not member apps", async () => {
    mocks.endpointTools.mockResolvedValue(labelled());
    await renderTools({ canManage: false, endpointCanManage: true });
    await search("slack");
    const hit = await waitFor(() => {
      const found = document.querySelector('[data-search-hit][data-tool-group="Slack"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    await waitFor(() =>
      expect(
        within(hit)
          .getByRole("button", { name: "Enable all Slack tools" })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
  });

  // Review (console#166): Remove on an unpinned member entry turns its available
  // tools off and keeps an unavailable one's selection, like a shared source.
  it("keeps an unavailable tool's selection when removing an unpinned app", async () => {
    mocks.endpointTools.mockResolvedValue(
      labelled({
        tools: [slack("read_messages"), slack("send_message", { enabled: false })],
        selected: ["slack_personal_read_messages", "slack_personal_send_message", "search_web"],
      }),
    );
    mocks.update.mockResolvedValue(endpoint());
    await renderTools();
    fireEvent.click(await screen.findByRole("button", { name: "Remove Slack from this endpoint" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    const [, patch] = mocks.update.mock.calls[0] as [string, Record<string, unknown>];
    expect(patch.tools).toEqual(["slack_personal_send_message", "search_web"]);
    expect("requiredConnections" in patch).toBe(false);
  });

  it("keeps per-user tools in the one list on a personal endpoint", async () => {
    mocks.endpointTools.mockResolvedValue(labelled({ selected: ["slack_personal_read_messages"] }));
    await renderTools({ endpoint: endpoint({ companyId: "" }) });
    const enabled = await screen.findByRole("region", { name: "Enabled tools" });
    await waitFor(() => expect(enabled.textContent).toContain("Slack"));
    expect(screen.queryByText("Teammates connect their own")).toBeNull();
  });
});
