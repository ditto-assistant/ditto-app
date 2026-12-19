/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InferenceEndpoint, InferenceModelSeen } from "@heyditto/api-client";
import { toast } from "@heyditto/console-ui";
import { EndpointActivity } from "./endpoints/EndpointActivity";
import { EndpointSubagents, subagentRows } from "./endpoints/EndpointSubagents";
import { EndpointTraffic, trafficByKind } from "./endpoints/EndpointTraffic";

const mocks = vi.hoisted(() => ({
  sessions: vi.fn(),
  stats: vi.fn(),
  modelsSeen: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    inferenceAPI: {
      ...actual.inferenceAPI,
      sessions: mocks.sessions,
      stats: mocks.stats,
      modelsSeen: mocks.modelsSeen,
      update: mocks.update,
    },
  };
});

const endpoint = {
  id: "endpoint-1",
  slug: "klyro",
  companyId: "",
  kindRoutes: { aside: "openai/gpt-5.6-nano" },
  subagentRoutes: { "claude-opus-5": "anthropic/claude-sonnet-5" },
} as unknown as InferenceEndpoint;

const seen = (requested: string, kinds: Record<string, number>): InferenceModelSeen => ({
  requested,
  resolvedModel: "",
  count: Object.values(kinds).reduce((a, b) => a + b, 0),
  lastSeenAt: "",
  kinds,
  subagentCount: 0,
  subagentKinds: {},
  subagentRule: "",
  subagentModel: "",
});

const subagent = (
  requested: string,
  kinds: Record<string, number>,
  rule = "",
  model = "",
): InferenceModelSeen => ({
  ...seen(requested, kinds),
  subagentCount: Object.values(kinds).reduce((a, b) => a + b, 0),
  subagentKinds: kinds,
  subagentRule: rule,
  subagentModel: model,
});

function renderWith(view: () => import("solid-js").JSX.Element) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(() => <QueryClientProvider client={client}>{view()}</QueryClientProvider>);
}

function renderActivity(
  initialView?: "traffic" | "subagents" | "sessions" | "providers" | "models",
) {
  renderWith(() => <EndpointActivity endpoint={endpoint} initialView={initialView} />);
}

/** The editable copies, as Behavior › Model & routing renders them. */
function renderTrafficRoutes(canManage = true) {
  renderWith(() => (
    <EndpointTraffic endpoint={endpoint} canManage={canManage} variant="settings" />
  ));
}
function renderSubagentRoutes(canManage = true) {
  renderWith(() => <EndpointSubagents endpoint={endpoint} canManage={canManage} />);
}

describe("EndpointActivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sessions.mockResolvedValue([]);
    mocks.stats.mockResolvedValue([]);
    mocks.modelsSeen.mockResolvedValue([]);
    mocks.update.mockImplementation(async (_id: string, input: object) => ({
      ...endpoint,
      ...input,
    }));
  });
  afterEach(() => cleanup());

  it("opens on the summary and asks for no view's data", async () => {
    renderActivity();
    expect(await screen.findByTestId("router-savings")).toBeTruthy();
    expect(mocks.sessions).not.toHaveBeenCalled();
    expect(mocks.stats).not.toHaveBeenCalled();
    expect(mocks.modelsSeen).not.toHaveBeenCalled();
  });

  it("opens sessions only when asked", async () => {
    renderActivity("sessions");
    await waitFor(() => expect(mocks.sessions).toHaveBeenCalled());
    expect(mocks.modelsSeen).not.toHaveBeenCalled();
  });

  /**
   * The views are the first thing on the tab: below a screen and a half of
   * savings and health, both blind testers scrolled past without seeing them.
   */
  it("puts the view switcher above every report", () => {
    renderActivity();
    const switcher = screen.getByRole("button", { name: "Sub-agents" });
    const savings = screen.getByTestId("router-savings");
    expect(
      switcher.compareDocumentPosition(savings) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("opens traffic only when asked", async () => {
    renderActivity("traffic");
    await waitFor(() => expect(mocks.modelsSeen).toHaveBeenCalled());
    expect(mocks.sessions).not.toHaveBeenCalled();
  });

  /** `?tab=providers` used to be a tab; it now has to land on this view. */
  it("opens on the view a deep link named", async () => {
    renderActivity("providers");
    await waitFor(() => expect(mocks.stats).toHaveBeenCalled());
    expect(mocks.sessions).not.toHaveBeenCalled();
  });

  it("offers every report as a view of one section", () => {
    renderActivity();
    for (const label of [
      "Savings & health",
      "Traffic",
      "Sub-agents",
      "Sessions & traces",
      "Providers",
      "Models seen",
    ]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
  });

  it("shows traffic per archetype with the endpoint's routes", async () => {
    mocks.modelsSeen.mockResolvedValue([
      seen("claude-sonnet-5", { chat: 30, tool_round: 60 }),
      seen("claude-haiku-4-5", { aside: 8, title: 2 }),
    ]);
    renderActivity("traffic");
    await waitFor(() =>
      expect(screen.getByTestId("traffic-count-aside").textContent).toBe("10 · 10%"),
    );
    expect(screen.getByTestId("traffic-count-tool_round").textContent).toBe("60 · 60%");
    expect(screen.getByText(/2 recorded as title/)).toBeTruthy();
    expect(screen.getByTestId("traffic-route-aside").textContent).toContain("gpt-5.6-nano");
  });

  /**
   * Activity reports; Behavior changes behavior. The pickers used to live on
   * both, and a second copy of a control is a second place to look for it.
   */
  it("shows routes without any control to change them", async () => {
    mocks.modelsSeen.mockResolvedValue([
      seen("claude-haiku-4-5", { aside: 8 }),
      subagent("claude-opus-5", { chat: 4 }, "claude-opus-5", "anthropic/claude-sonnet-5"),
    ]);
    renderActivity("traffic");
    await screen.findByTestId("traffic-count-aside");
    expect(screen.getByTestId("traffic-route-aside").textContent).toContain("gpt-5.6-nano");
    expect(screen.queryByRole("button", { name: /with the requested model/ })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/Picks save immediately/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sub-agents" }));
    await screen.findByTestId("subagent-count-claude-opus-5");
    expect(screen.getByTestId("subagent-route-claude-opus-5").textContent).toContain(
      "claude-sonnet-5",
    );
    expect(screen.queryByRole("button", { name: /Remove the sub-agent rule/ })).toBeNull();
    expect(screen.queryByTestId("subagent-add")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  /** A row without its own rule runs on the catch-all, and must say so. */
  it("names the catch-all rule on a read-only row that inherits it", async () => {
    mocks.modelsSeen.mockResolvedValue([
      subagent("claude-haiku-4-5", { chat: 3 }, "*", "anthropic/claude-sonnet-5"),
    ]);
    renderWith(() => (
      <EndpointSubagents
        endpoint={
          { ...endpoint, subagentRoutes: { "*": "anthropic/claude-sonnet-5" } } as InferenceEndpoint
        }
        canManage={false}
        readOnly
      />
    ));
    await screen.findByTestId("subagent-count-claude-haiku-4-5");
    expect(screen.getByTestId("subagent-route-claude-haiku-4-5").textContent).toContain(
      "Any-other-model rule",
    );
  });
});

describe("EndpointTraffic routes (Behavior)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockImplementation(async (_id: string, input: object) => ({
      ...endpoint,
      ...input,
    }));
  });
  afterEach(() => cleanup());

  it("clears an archetype route with one PATCH of kindRoutes alone", async () => {
    mocks.modelsSeen.mockResolvedValue([seen("claude-haiku-4-5", { aside: 8 })]);
    renderTrafficRoutes();
    const clear = await screen.findByRole("button", {
      name: "Serve asides with the requested model",
    });
    fireEvent.click(clear);
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith(
      "endpoint-1",
      { kindRoutes: {} },
      { surface: "console" },
    );
  });

  it("does not offer route changes to someone who cannot manage the endpoint", async () => {
    mocks.modelsSeen.mockResolvedValue([seen("claude-haiku-4-5", { aside: 8 })]);
    renderTrafficRoutes(false);
    await screen.findByTestId("traffic-count-aside");
    expect(screen.queryByRole("button", { name: /with the requested model/ })).toBeNull();
    expect(screen.getByText(/Owners and admins of this endpoint change its routes/)).toBeTruthy();
  });
});

describe("EndpointSubagents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockImplementation(async (_id: string, input: object) => ({
      ...endpoint,
      ...input,
    }));
  });
  afterEach(() => cleanup());

  it("shows sub-agent traffic by the rule that governs it", async () => {
    mocks.modelsSeen.mockResolvedValue([
      subagent(
        "claude-opus-5",
        { chat: 10, tool_round: 90 },
        "claude-opus-5",
        "anthropic/claude-sonnet-5",
      ),
      subagent("claude-sonnet-5", { tool_round: 40 }),
      seen("gpt-6-luna", { chat: 50 }),
    ]);
    renderActivity("subagents");
    await waitFor(() =>
      expect(screen.getByTestId("subagents-total").textContent).toContain("140 sub-agent requests"),
    );
    expect(screen.getByTestId("subagent-count-claude-opus-5").textContent).toBe("100");
    expect(screen.getByTestId("subagent-route-claude-opus-5").textContent).toContain(
      "claude-sonnet-5",
    );
    // Main-loop-only models are not sub-agent rows.
    expect(screen.queryByTestId("subagent-count-gpt-6-luna")).toBeNull();
  });

  it("saves a rule for a seen model with one PATCH of subagentRoutes alone", async () => {
    mocks.modelsSeen.mockResolvedValue([subagent("claude-opus-5", { chat: 4 }, "claude-opus-5")]);
    renderSubagentRoutes();
    const remove = await screen.findByRole("button", {
      name: "Remove the sub-agent rule for claude-opus-5",
    });
    const saved = vi.spyOn(toast, "success");
    fireEvent.click(remove);
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith(
      "endpoint-1",
      { subagentRoutes: {} },
      { surface: "console" },
    );
    // Confirmed like the background-request picks beside it.
    await waitFor(() =>
      expect(saved).toHaveBeenCalledWith(
        "Saved: sub-agents asking for claude-opus-5 use the requested model",
      ),
    );
    saved.mockRestore();
  });

  it("counts a model literally named * on the catch-all row", async () => {
    mocks.modelsSeen.mockResolvedValue([
      subagent("*", { chat: 3 }, "*", "z-ai/glm-5.3-flash"),
      subagent("claude-opus-5", { chat: 7 }, "claude-opus-5"),
    ]);
    renderActivity("subagents");
    await waitFor(() =>
      expect(screen.getByTestId("subagents-total").textContent).toContain("10 sub-agent requests"),
    );
    expect(screen.getByTestId("subagent-count-any").textContent).toBe("3");
    expect(screen.getByTestId("subagent-count-claude-opus-5").textContent).toBe("7");
  });

  it("does not offer rule changes to someone who cannot manage the endpoint", async () => {
    mocks.modelsSeen.mockResolvedValue([subagent("claude-opus-5", { chat: 4 }, "claude-opus-5")]);
    renderSubagentRoutes(false);
    await screen.findByTestId("subagent-count-claude-opus-5");
    expect(screen.queryByRole("button", { name: /Remove the sub-agent rule/ })).toBeNull();
    expect(screen.queryByTestId("subagent-add")).toBeNull();
  });
});

describe("subagentRows", () => {
  it("groups ids under the named rule they match and keeps catch-all ids separate", () => {
    const rows = subagentRows(
      [
        subagent(
          "claude-sonnet-5",
          { tool_round: 30 },
          "anthropic/claude-sonnet-5",
          "z-ai/glm-5.3-flash",
        ),
        subagent(
          "sonnet",
          { chat: 5, title: 2 },
          "anthropic/claude-sonnet-5",
          "z-ai/glm-5.3-flash",
        ),
        subagent("gpt-6-luna", { chat: 9 }, "*", "openai/gpt-5.6-mini"),
        seen("claude-opus-5", { chat: 100 }),
      ],
      {
        "anthropic/claude-sonnet-5": "z-ai/glm-5.3-flash",
        "claude-fable-5-1": "anthropic/claude-opus-5",
        "*": "openai/gpt-5.6-mini",
      },
    );
    expect(rows.map((row) => [row.key, row.count])).toEqual([
      ["anthropic/claude-sonnet-5", 37],
      ["gpt-6-luna", 9],
      ["claude-fable-5-1", 0],
    ]);
    expect(rows[0]!.requested.map((entry) => entry.id)).toEqual(["claude-sonnet-5", "sonnet"]);
    // `title` folds into asides, as on the Traffic view.
    expect(rows[0]!.kinds).toEqual([
      { kind: "tool_round", count: 30 },
      { kind: "chat", count: 5 },
      { kind: "aside", count: 2 },
    ]);
  });
});

describe("subagentRows catch-all", () => {
  it("never gives a model literally named * a second catch-all row", () => {
    const rows = subagentRows([subagent("*", { chat: 3 }, "*", "z-ai/glm-5.3-flash")], {
      "*": "z-ai/glm-5.3-flash",
    });
    expect(rows.map((row) => row.key)).toEqual([]);
  });
});

describe("trafficByKind", () => {
  it("folds older labels into the archetype that serves them and drops unknown kinds", () => {
    const rows = trafficByKind([
      seen("a", { aside: 3, title: 2, auto_review: 1, responses: 99 }),
      seen("b", { aside: 4 }),
    ]);
    const aside = rows.find((row) => row.kind === "aside")!;
    expect(aside.count).toBe(10);
    expect(aside.models).toEqual([
      { requested: "a", count: 6 },
      { requested: "b", count: 4 },
    ]);
    expect(aside.legacy.map((entry) => entry.label).sort()).toEqual(["auto_review", "title"]);
    expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(10);
    expect(rows.map((row) => row.kind)).toEqual([
      "chat",
      "tool_round",
      "aside",
      "compaction",
      "structured_output",
      "probe",
    ]);
  });
});
