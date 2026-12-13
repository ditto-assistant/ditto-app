/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createSignal } from "solid-js";
import type { InferenceEndpoint } from "@heyditto/api-client";
import { APIError, formatDate } from "@heyditto/console-core";
import { ConfirmHost, Toaster } from "@heyditto/console-ui";
import { MoveEndpointLocation } from "./endpoints/EndpointLocation";
import { EndpointDetail, EndpointsList } from "./endpoints/EndpointsPanels";
import {
  createEndpointSettingsDraft,
  EndpointSettings,
} from "./endpoints/settings/EndpointSettings";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  locations: vi.fn(),
  agents: vi.fn(),
  move: vi.fn(),
  update: vi.fn(),
  tools: vi.fn(),
  savings: vi.fn(),
  health: vi.fn(),
  modelsSeen: vi.fn(),
  remove: vi.fn(),
  listArchived: vi.fn(),
  unarchive: vi.fn(),
}));

// The budget panel scopes the viewer's own keys by account.
vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return { ...actual, useAuth: () => ({ user: () => ({ userID: "user-1" }) }) };
});

beforeAll(() => {
  // jsdom exposes localStorage only for http origins; the inference base fallback reads it.
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  });
});

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    graphAPI: { ...actual.graphAPI, writableLocations: mocks.locations },
    inferenceAPI: {
      ...actual.inferenceAPI,
      list: mocks.list,
      create: mocks.create,
      update: mocks.update,
      tools: mocks.tools,
      savings: mocks.savings,
      health: mocks.health,
      modelsSeen: mocks.modelsSeen,
      remove: mocks.remove,
      listArchived: mocks.listArchived,
      unarchive: mocks.unarchive,
    },
    chatAgentAPI: { ...actual.chatAgentAPI, list: mocks.agents, move: mocks.move },
  };
});

/** EndpointSettings takes its draft from the detail shell; tests stand one up. */
function SettingsHarness(props: { endpoint: InferenceEndpoint; onSaved?: () => void }) {
  const draft = createEndpointSettingsDraft(() => props.endpoint);
  return (
    <EndpointSettings
      endpoint={props.endpoint}
      companies={[]}
      canManage
      onSaved={props.onSaved ?? (() => {})}
      draft={draft}
    />
  );
}

function renderList(companyId = "") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onOpen = vi.fn();
  render(() => (
    <QueryClientProvider client={client}>
      <EndpointsList companyId={companyId} contextLabel="personal" canCreate onOpen={onOpen} />
    </QueryClientProvider>
  ));
  return onOpen;
}

function renderDetail(
  detailEndpoint: InferenceEndpoint,
  canManage = false,
  initial: Pick<
    Parameters<typeof EndpointDetail>[0],
    "initialTab" | "initialActivityView" | "place"
  > = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(() => (
    <QueryClientProvider client={client}>
      <EndpointDetail
        endpoint={detailEndpoint}
        baseUrl="https://api.test/v1"
        companyId=""
        companies={[]}
        canManage={canManage}
        onDeleted={vi.fn()}
        {...initial}
      />
    </QueryClientProvider>
  ));
}

const endpoint: InferenceEndpoint = {
  id: "endpoint-1",
  codeMode: true,
  toolApprovalMode: "park",
  autoApproveTools: [],
  clientApprovals: false,
  requiredConnections: [],
  providerKeyIds: [],
  companyId: "",
  slug: "klyro",
  name: "Klyro",
  model: "openai/gpt-5.6-luna",
  kgId: "",
  systemPrompt: "",
  streamGranularity: "tool",
  failoverPolicy: {},
  failoverReturn: "session",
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
  routingMode: "balanced",
  createdByUid: "pat",
  serviceAccountId: "",
  serviceAccountName: "",
  status: "active",
  activation: null,
  accessPolicy: null,
  access: null,
  providerOptions: {},
  contextCompaction: "balanced",
  speculativeCompaction: "auto",
  memoryDepth: 5,
  maxToolRounds: 8,
  recallEnabled: true,
  recordEnabled: true,
  recordTrace: false,
  recordAttachments: true,
  createdAt: "",
  updatedAt: "",
};

describe("EndpointsList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.savings.mockResolvedValue({
      windowDays: 30,
      trackedSince: null,
      requests: 0,
      tokensSaved: 0,
      usdSaved: 0,
      usdBilled: 0,
      savedShare: 0,
      byStrategy: [],
      sessionLongevity: {
        reclaimedContextTokens: 0,
        estimatedTurnsAdded: 0,
        tokensPerTurn: 20_000,
        estTokensPerTurn: 20_000,
        observedTokensPerTurn: 0,
        usingObserved: false,
        observedTurns: 0,
        observedSessions: 0,
        tracedTurns: 0,
        percentLonger: 0,
      },
    });
    mocks.locations.mockResolvedValue([
      { kgID: "app-work", name: "Work memory", isMain: false, canWrite: true, companyID: "org-1" },
    ]);
  });
  afterEach(() => cleanup());

  it("lists endpoints for the active context and opens one", async () => {
    mocks.list.mockResolvedValue({
      baseUrl: "https://api.test/v1",
      limit: -1,
      used: 1,
      endpoints: [endpoint],
    });
    const onOpen = renderList("org-1");
    expect(await screen.findByText("Klyro")).toBeTruthy();
    expect(mocks.list).toHaveBeenCalledWith("org-1");
    fireEvent.click(screen.getByText("Klyro"));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ slug: "klyro" }));
  });

  it("creates an endpoint filed under the active organization", async () => {
    mocks.list.mockResolvedValue({
      baseUrl: "https://api.test/v1",
      limit: -1,
      used: 0,
      endpoints: [],
    });
    mocks.create.mockResolvedValue({ ...endpoint, id: "created", companyId: "org-1" });
    renderList("org-1");
    fireEvent.click(await screen.findByText("Create your first endpoint"));
    await screen.findByText("Work memory");
    fireEvent.change(screen.getByRole("combobox", { name: "Space" }), {
      target: { value: "app-work" },
    });
    fireEvent.click(await screen.findByText("Create endpoint"));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: "org-1", kgId: "app-work" }),
      ),
    );
  });

  it("disables creation at the plan limit", async () => {
    mocks.list.mockResolvedValue({
      baseUrl: "https://api.test/v1",
      limit: 1,
      used: 1,
      endpoints: [endpoint],
    });
    renderList();
    await screen.findByText("Klyro");
    expect((screen.getByText("New endpoint").closest("button") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText("Endpoint slots are full")).toBeTruthy();
  });

  it("does not present an unlimited endpoint's list-price counter as cash spent", async () => {
    renderDetail({ ...endpoint, spentTokens: 38_271_250_000_000 });
    expect(screen.queryByText("Spent")).toBeNull();
    expect(screen.queryByText("Budget usage")).toBeNull();
    expect(screen.getByTestId("fact-spend").textContent).toBe("no spend limit");
    // The savings report is a measurement and lives under Activity now, not
    // above the tab strip on every tab.
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    await screen.findByText(/No traffic in the last 30 days/);
  });

  it("keeps a configured enforcement counter as credit budget usage", () => {
    renderDetail({
      ...endpoint,
      spentTokens: 3_000_000_000,
      spendLimitTokens: 10_000_000_000,
      spendPeriod: "monthly",
    });
    expect(screen.getByTestId("fact-spend").textContent).toMatch(/of \$10(\.00)? · resets monthly/);
    expect(screen.queryByText("Spent")).toBeNull();
  });
});

describe("endpoint list failure recovery", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  it("waits for limits while pending, then permits creation and retry after a failed list", async () => {
    let rejectList!: (reason: Error) => void;
    mocks.list.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectList = reject;
      }),
    );
    renderList();
    const create = await screen.findByRole("button", { name: "New endpoint" });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Loading endpoints…")).toBeTruthy();
    rejectList(new Error("temporary failure"));
    await screen.findByText("Couldn't load endpoints");
    expect(screen.getByText("Endpoint count unavailable")).toBeTruthy();
    expect((create as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText("Loading endpoints…")).toBeNull();
    fireEvent.click(create);
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});

describe("EndpointDetail configuration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.locations.mockResolvedValue([]);
    mocks.tools.mockResolvedValue([]);
  });
  afterEach(() => cleanup());

  it("retains an edited field while applying fresh metadata to untouched configuration fields", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const [current, setCurrent] = createSignal(endpoint as InferenceEndpoint);
    render(() => (
      <QueryClientProvider client={client}>
        <SettingsHarness endpoint={current()} />
      </QueryClientProvider>
    ));

    const name = await screen.findByDisplayValue("Klyro");
    const modelPicker = () => screen.getByRole("combobox", { name: "Default model" });
    const initialModel = modelPicker();
    expect(initialModel.getAttribute("data-value")).toBe("openai/gpt-5.6-luna");
    name.focus();
    fireEvent.input(name, { target: { value: "Local endpoint draft" } });
    setCurrent({
      ...endpoint,
      name: "Remote endpoint name",
      model: "anthropic/claude-sonnet-4",
      updatedAt: "2026-09-09T12:00:00Z",
    });

    await waitFor(() => {
      expect((screen.getByDisplayValue("Local endpoint draft") as HTMLInputElement).value).toBe(
        "Local endpoint draft",
      );
      expect(modelPicker().getAttribute("data-value")).toBe("anthropic/claude-sonnet-4");
    });
    expect(document.activeElement).toBe(name);
    expect(initialModel).toBe(modelPicker());
  });
});

/**
 * ditto-assistant/backend#2629: the endpoint editor PATCHed the memory and
 * trace toggles and memory depth alongside the one control the owner changed,
 * with values that did not reflect the loaded row, and silently turned
 * recording and trace storage back on for an endpoint that proxies miner
 * source code.
 */
/**
 * Settings is four panels that save independently, so the edit state has to
 * outlive the panels themselves. The first attempt at this warned before
 * leaving instead, which fires on one typed character and still loses the
 * work if you say yes.
 */
describe("EndpointDetail keeps settings edits across a tab switch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.locations.mockResolvedValue([]);
    mocks.tools.mockResolvedValue([]);
    mocks.update.mockResolvedValue(endpoint);
  });
  afterEach(() => cleanup());

  it("finds the unsaved draft where it was left", async () => {
    renderDetail(endpoint, true);
    fireEvent.click(screen.getByRole("tab", { name: "Behavior" }));
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    const rounds = await screen.findByDisplayValue(String(endpoint.maxToolRounds));
    fireEvent.input(rounds, { target: { value: "37" } });

    fireEvent.click(screen.getByRole("tab", { name: "Connect" }));
    await waitFor(() => expect(screen.queryByDisplayValue("37")).toBeNull());

    // The tab reopens on the section last open in it, with the edit intact.
    fireEvent.click(screen.getByRole("tab", { name: "Behavior" }));
    expect(await screen.findByDisplayValue("37")).toBeTruthy();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("keeps a rename typed in the ⋯ dialog after the dialog closes", async () => {
    renderDetail(endpoint, true);
    fireEvent.click(screen.getByRole("button", { name: "More actions for Klyro" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    fireEvent.input(await screen.findByTestId("endpoint-name"), {
      target: { value: "half-typed name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "More actions for Klyro" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    expect(await screen.findByDisplayValue("half-typed name")).toBeTruthy();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("EndpointDetail saves only what changed", () => {
  /** Recall, recording and traces off, no memories injected. */
  const privateEndpoint: InferenceEndpoint = {
    ...endpoint,
    name: "screener",
    memoryDepth: 0,
    recallEnabled: false,
    recordEnabled: false,
    recordTrace: false,
    recordAttachments: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.locations.mockResolvedValue([]);
    mocks.tools.mockResolvedValue([]);
    mocks.update.mockResolvedValue(endpoint);
    mocks.savings.mockResolvedValue({
      windowDays: 30,
      trackedSince: null,
      requests: 0,
      tokensSaved: 0,
      usdSaved: 0,
      usdBilled: 0,
      savedShare: 0,
      byStrategy: [],
      sessionLongevity: {
        reclaimedContextTokens: 0,
        estimatedTurnsAdded: 0,
        tokensPerTurn: 20_000,
        estTokensPerTurn: 20_000,
        observedTokensPerTurn: 0,
        usingObserved: false,
        observedTurns: 0,
        observedSessions: 0,
        tracedTurns: 0,
        percentLonger: 0,
      },
    });
  });
  afterEach(() => cleanup());

  function renderConfig(configEndpoint: InferenceEndpoint) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const onSaved = vi.fn();
    render(() => (
      <QueryClientProvider client={client}>
        <SettingsHarness endpoint={configEndpoint} onSaved={onSaved} />
        <Toaster />
      </QueryClientProvider>
    ));
    return onSaved;
  }

  /** Every panel carries its own Save, named after the panel. */
  const savePanel = (title: string) => screen.getByText(`Save ${title}`);

  it("keeps failover off by default and requires a cap before saving an opt-in", async () => {
    mocks.list.mockResolvedValue({
      baseUrl: "https://router.test/v1",
      endpoints: [privateEndpoint],
    });
    renderConfig(privateEndpoint);
    const toggle = screen.getByRole("switch", { name: "Allow failover" });
    expect((toggle as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole("spinbutton", { name: "Fallback request limit (USD)" })).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("combobox", { name: "Fallback model" })).toBeTruthy();
    fireEvent.click(savePanel("model & routing"));
    await screen.findByText("Set a positive fallback request limit before enabling failover.");
    expect(mocks.update).not.toHaveBeenCalled();
    await waitFor(() =>
      expect((savePanel("model & routing") as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.input(screen.getByRole("spinbutton", { name: "Fallback request limit (USD)" }), {
      target: { value: "0.25" },
    });
    fireEvent.click(savePanel("model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1]).toEqual({
      failover: { enabled: true, model: "", maxCostUsd: 0.25 },
    });
  });

  it("reports an above-maximum fallback limit before saving", async () => {
    mocks.list.mockResolvedValue({ endpoints: [privateEndpoint] });
    renderConfig(privateEndpoint);
    fireEvent.click(screen.getByRole("switch", { name: "Allow failover" }));
    fireEvent.input(screen.getByRole("spinbutton", { name: "Fallback request limit (USD)" }), {
      target: { value: "1000001" },
    });
    expect(screen.getByText(/Set a request limit from 0.000001 to 1,000,000/)).toBeTruthy();
    fireEvent.click(savePanel("model & routing"));
    await screen.findByText("Fallback request limit must be a number between 0 and 1,000,000.");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each(["", "0", "0.0000005"])(
    "an invalid fallback limit %j then disabling preserves the saved cap",
    async (value) => {
      const current = {
        ...privateEndpoint,
        failover: { enabled: true, model: "", maxCostUsd: 0.25 },
      };
      mocks.list.mockResolvedValue({ endpoints: [current] });
      renderConfig(current);
      const limit = screen.getByRole("spinbutton", { name: "Fallback request limit (USD)" });
      fireEvent.input(limit, { target: { value } });
      if (value === "") expect((limit as HTMLInputElement).value).toBe("");
      else expect(Number((limit as HTMLInputElement).value)).toBe(Number(value));
      fireEvent.click(screen.getByRole("switch", { name: "Allow failover" }));
      fireEvent.click(savePanel("model & routing"));
      await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
      expect(mocks.update.mock.calls[0][1]).toEqual({
        failover: { enabled: false, model: "", maxCostUsd: 0.25 },
      });
    },
  );

  it("an options-only save does not replay stale hidden failover authorization", async () => {
    const stale = {
      ...privateEndpoint,
      failover: { enabled: true, model: "", maxCostUsd: 0.25 },
      providerOptions: {
        temperature: 0.2,
        ditto_failover: { enabled: true, model: "", maxCostUsd: 0.25 },
      },
    };
    const fresh = {
      ...stale,
      failover: { ...stale.failover, enabled: false },
      providerOptions: { temperature: 0.2, ditto_failover: { ...stale.failover, enabled: false } },
    };
    mocks.list.mockResolvedValue({ endpoints: [fresh] });
    renderConfig(stale);
    const optionsHeading = screen.getByText("Provider options (JSON)").parentElement!;
    fireEvent.click(within(optionsHeading).getByText("Show"));
    const input = screen.getByRole("textbox", { name: "Provider options (JSON)" });
    expect((input as HTMLTextAreaElement).value).not.toContain("ditto_failover");
    fireEvent.input(input, { target: { value: '{"temperature":0.3}' } });
    fireEvent.click(savePanel("model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1]).toEqual({ providerOptions: { temperature: 0.3 } });
  });

  it("PATCHes only the context compaction level when that is the control the owner changed", async () => {
    renderConfig(privateEndpoint);
    fireEvent.change(await screen.findByRole("combobox", { name: "Context compaction" }), {
      target: { value: "off" },
    });
    fireEvent.click(savePanel("advanced runtime"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update).toHaveBeenCalledWith(
      privateEndpoint.id,
      { contextCompaction: "off" },
      { surface: "console" },
    );
  });

  it("leaves recall, recording, traces and memory depth untouched when another field is saved", async () => {
    renderConfig(privateEndpoint);
    const name = await screen.findByDisplayValue("screener");
    fireEvent.input(name, { target: { value: "screener (SN118)" } });
    fireEvent.click(savePanel("name & organization"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update).toHaveBeenCalledWith(
      privateEndpoint.id,
      { name: "screener (SN118)" },
      { surface: "console" },
    );
    const [, body] = mocks.update.mock.calls[0] as [string, Record<string, unknown>];
    for (const field of [
      "recallEnabled",
      "recordEnabled",
      "recordTrace",
      "recordAttachments",
      "memoryDepth",
    ])
      expect(body).not.toHaveProperty(field);
  });

  /**
   * The structural half of #2629: a panel's patch can only name its own
   * fields, so an edit left behind in one section cannot ride along with a
   * save in another.
   */
  it("does not carry an edit from one panel into another panel's save", async () => {
    renderConfig(privateEndpoint);
    const name = await screen.findByDisplayValue("screener");
    fireEvent.input(name, { target: { value: "edited but not saved" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Context compaction" }), {
      target: { value: "off" },
    });
    fireEvent.click(savePanel("advanced runtime"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    const [, body] = mocks.update.mock.calls[0] as [string, Record<string, unknown>];
    expect(body).toEqual({ contextCompaction: "off" });
    expect(body).not.toHaveProperty("name");
  });

  it("does not write anything when the panel still holds the loaded row", async () => {
    const onSaved = renderConfig(privateEndpoint);
    await screen.findByDisplayValue("screener");
    fireEvent.click(savePanel("name & organization"));
    await waitFor(() => expect(screen.getByText("No changes to save")).toBeTruthy());
    expect(mocks.update).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  /**
   * The switches moved out of the header and into the Settings panels whose
   * numbers they govern, but they still write one field each and still leave
   * their neighbours clickable — a shared busy state swallows the correcting
   * click on a privacy toggle flipped by accident, which is #2629 one
   * interaction later.
   */
  it("PATCHes one field per switch and keeps the other switches usable", async () => {
    renderDetail({ ...privateEndpoint, recordEnabled: true }, true, {
      place: { tab: "access", section: "privacy" },
    });
    fireEvent.click(await screen.findByLabelText("Record sessions"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update).toHaveBeenCalledWith(
      privateEndpoint.id,
      { recordEnabled: false },
      { surface: "console" },
    );
    expect((screen.getByLabelText("Raw traces") as HTMLInputElement).disabled).toBe(false);
    // Recall sits with the memory space it reads from, under Behavior.
    fireEvent.click(screen.getByRole("tab", { name: "Behavior" }));
    fireEvent.click(screen.getByRole("button", { name: "Memory" }));
    fireEvent.click(await screen.findByLabelText("Recall memories"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2));
    expect(mocks.update).toHaveBeenLastCalledWith(
      privateEndpoint.id,
      { recallEnabled: true },
      { surface: "console" },
    );
  });

  /**
   * With the switches behind a tab, the summary has to say whether anything is
   * being stored — this is the one setting where "I thought it was off"
   * matters after the fact.
   */
  it("states the recording posture from whichever tab is open", () => {
    renderDetail({ ...privateEndpoint, recordEnabled: false }, true);
    expect(screen.getByText("not recording")).toBeTruthy();
    cleanup();
    renderDetail({ ...privateEndpoint, recordEnabled: true }, true);
    expect(screen.getByText("recording")).toBeTruthy();
  });
});

describe("EndpointDetail routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.savings.mockResolvedValue(null);
    mocks.health.mockResolvedValue(null);
    mocks.modelsSeen.mockResolvedValue([]);
  });
  afterEach(() => cleanup());

  it.each([false, true])(
    "shows the member-apps navigation only for organization endpoints: %s",
    async (organization) => {
      renderDetail({ ...endpoint, companyId: organization ? "company-1" : "" }, false, {
        place: { tab: "behavior", section: "model" },
      });
      await screen.findByText(/No sub-agent traffic recorded yet/);
      expect(screen.queryByRole("button", { name: /^Apps teammates connect$/ }) !== null).toBe(
        organization,
      );
    },
  );

  /**
   * The workspace flag says whether the viewer runs the workspace they are
   * browsing from; an org endpoint seen from a member's personal workspace is
   * governed by its own access level, and the backend refuses the PATCH.
   */
  it("follows an org endpoint's own access level, not the workspace's", async () => {
    renderDetail(
      {
        ...endpoint,
        companyId: "company-1",
        access: { level: "use", use: true, mint: false, manage: false },
      },
      true,
      { place: { tab: "behavior", section: "model" } },
    );
    await screen.findByText(/No sub-agent traffic recorded yet/);
    expect(screen.queryByTestId("subagent-add")).toBeNull();
    // Background-request and sub-agent routes each say who changes them.
    expect(
      screen.getAllByText(/Owners and admins of this endpoint change its routes/),
    ).toHaveLength(2);
  });

  /**
   * Activity reports on what Behavior and Access & spend control, and links
   * to the control. The link has to land on the section, and tell the route,
   * which is what makes it survive a reload.
   */
  it("links a report to the section that controls it", async () => {
    const onPlaceChange = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <EndpointDetail
          endpoint={endpoint}
          baseUrl="https://api.test/v1"
          companyId=""
          companies={[]}
          canManage
          onDeleted={vi.fn()}
          place={{ tab: "activity", view: "traffic" }}
          onPlaceChange={onPlaceChange}
        />
      </QueryClientProvider>
    ));
    const link = await screen.findByTestId("link-background-routes");
    expect(link.getAttribute("href")).toBe(
      "/endpoints/endpoint-1?tab=behavior&section=model#endpoint-settings-requests",
    );
    // Activity carries no route picker of its own.
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(link);
    expect(onPlaceChange).toHaveBeenLastCalledWith({ tab: "behavior", section: "model" });
    const detail = document.querySelector(".endpoint-detail")!;
    expect(detail.getAttribute("data-active-tab")).toBe("behavior");
    expect(detail.getAttribute("data-active-section")).toBe("model");
    expect(await screen.findByRole("heading", { name: "Background requests" })).toBeTruthy();
  });

  /**
   * A jump keeps its anchor aligned while the cards above it load, and lets
   * go the moment the reader scrolls themselves or the page goes away.
   */
  it("settles a jumped-to anchor until the reader scrolls", async () => {
    const observers: Array<{ callback: () => void; disconnected: boolean }> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        entry: { callback: () => void; disconnected: boolean };
        constructor(callback: () => void) {
          this.entry = { callback, disconnected: false };
          observers.push(this.entry);
        }
        observe() {}
        disconnect() {
          this.entry.disconnected = true;
        }
      },
    );
    const scrolled = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrolled;
    try {
      const view = render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <EndpointDetail
            endpoint={endpoint}
            baseUrl="https://api.test/v1"
            companyId=""
            companies={[]}
            canManage
            onDeleted={vi.fn()}
            place={{ tab: "behavior", section: "model" }}
          />
        </QueryClientProvider>
      ));
      fireEvent.click(await screen.findByRole("button", { name: "Sub-agent routes" }));
      await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
      const live = observers.at(-1)!;
      const target = document.getElementById("endpoint-settings-subagents")!;
      // Content above loads and pushes the anchor down: aligned again.
      vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 300 } as DOMRect);
      live.callback();
      expect(scrolled).toHaveBeenCalledTimes(2);
      // Typing in a field is not scrolling.
      const field = document.createElement("input");
      document.body.append(field);
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      expect(live.disconnected).toBe(false);
      field.remove();
      // The reader scrolls: settling stops and later growth is left alone.
      window.dispatchEvent(new Event("wheel"));
      expect(live.disconnected).toBe(true);
      view.unmount();
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
      vi.unstubAllGlobals();
    }
  });

  /** A dragged scrollbar sends no wheel or key event, only a scroll this code did not make. */
  it("stops settling when the page scrolls by someone else's hand", async () => {
    const observers: Array<{ disconnected: boolean }> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        entry = { disconnected: false };
        constructor() {
          observers.push(this.entry);
        }
        observe() {}
        disconnect() {
          this.entry.disconnected = true;
        }
      },
    );
    try {
      const view = render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <EndpointDetail
            endpoint={endpoint}
            baseUrl="https://api.test/v1"
            companyId=""
            companies={[]}
            canManage
            onDeleted={vi.fn()}
            place={{ tab: "behavior", section: "model" }}
          />
        </QueryClientProvider>
      ));
      fireEvent.click(await screen.findByRole("button", { name: "Background requests" }));
      await waitFor(() => expect(observers.length).toBe(1));
      const target = document.getElementById("endpoint-settings-requests")!;
      const rect = vi.spyOn(target, "getBoundingClientRect");
      // Scroll anchoring: scrollY moves as content above grows, the anchor
      // stays put on screen. Not the reader.
      rect.mockReturnValue({ top: 0 } as DOMRect);
      Object.defineProperty(window, "scrollY", { configurable: true, value: 640 });
      window.dispatchEvent(new Event("scroll"));
      expect(observers[0]!.disconnected).toBe(false);
      // A dragged scrollbar moves the anchor on screen: the reader.
      rect.mockReturnValue({ top: -400 } as DOMRect);
      window.dispatchEvent(new Event("scroll"));
      expect(observers[0]!.disconnected).toBe(true);
      Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
      view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stops settling on unmount and without scrollIntoView", async () => {
    const observers: Array<{ disconnected: boolean; callback: () => void }> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        entry: { disconnected: boolean; callback: () => void };
        constructor(callback: () => void) {
          this.entry = { disconnected: false, callback };
          observers.push(this.entry);
        }
        observe() {}
        disconnect() {
          this.entry.disconnected = true;
        }
      },
    );
    try {
      const view = render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <EndpointDetail
            endpoint={endpoint}
            baseUrl="https://api.test/v1"
            companyId=""
            companies={[]}
            canManage
            onDeleted={vi.fn()}
            place={{ tab: "behavior", section: "model" }}
          />
        </QueryClientProvider>
      ));
      fireEvent.click(await screen.findByRole("button", { name: "Background requests" }));
      await waitFor(() => expect(observers.length).toBe(1));
      // jsdom has no scrollIntoView: aligning a drifted anchor must not throw.
      const target = document.getElementById("endpoint-settings-requests")!;
      vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 300 } as DOMRect);
      expect(() => observers[0]!.callback()).not.toThrow();
      view.unmount();
      expect(observers[0]!.disconnected).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports a change of Activity view as a place", async () => {
    const onPlaceChange = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <EndpointDetail
          endpoint={endpoint}
          baseUrl="https://api.test/v1"
          companyId=""
          companies={[]}
          canManage
          onDeleted={vi.fn()}
          place={{ tab: "activity" }}
          onPlaceChange={onPlaceChange}
        />
      </QueryClientProvider>
    ));
    fireEvent.click(await screen.findByRole("button", { name: "Models seen" }));
    expect(onPlaceChange).toHaveBeenLastCalledWith({ tab: "activity", view: "models" });
  });
});

describe("MoveEndpointLocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.locations.mockResolvedValue([
      { kgID: "user_memories_pat", name: "Main memory", isMain: true, canWrite: true },
      { kgID: "app-work", name: "Work memory", isMain: false, canWrite: true },
    ]);
    mocks.agents.mockResolvedValue([
      { id: "unrelated", connections: [{ kind: "inference_endpoint", refId: "another" }] },
      { id: "agent-1", connections: [{ kind: "inference_endpoint", refId: endpoint.id }] },
    ]);
    mocks.move.mockResolvedValue({});
  });
  afterEach(() => cleanup());

  function renderMove(disabled = false) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const [current, setCurrent] = createSignal(endpoint as InferenceEndpoint);
    const onMoved = vi.fn();
    render(() => (
      <QueryClientProvider client={client}>
        <MoveEndpointLocation endpoint={current()} disabled={disabled} onMoved={onMoved} />
      </QueryClientProvider>
    ));
    return { onMoved, setCurrent };
  }

  async function selectWork() {
    await screen.findByText("Work memory");
    fireEvent.change(screen.getByRole("combobox", { name: "Space" }), {
      target: { value: "app-work" },
    });
  }

  it("moves the connected agent separately from configuration and follows refreshed endpoint location", async () => {
    const { onMoved, setCurrent } = renderMove();
    await selectWork();
    expect(mocks.move).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Move owning agent" }));
    await waitFor(() => expect(onMoved).toHaveBeenCalledOnce());
    expect(mocks.agents).toHaveBeenCalledWith({ kg: "" });
    expect(mocks.move).toHaveBeenCalledWith("agent-1", "", "app-work");
    expect(mocks.update).not.toHaveBeenCalled();
    setCurrent({ ...endpoint, kgId: "app-work" } as InferenceEndpoint);
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Move owning agent" }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
    setCurrent({ ...endpoint, kgId: "" } as InferenceEndpoint);
    await waitFor(() =>
      expect((screen.getByRole("combobox", { name: "Space" }) as HTMLSelectElement).value).toBe(""),
    );
  });

  it("treats the canonical main graph and empty alias as the same destination", async () => {
    const { setCurrent } = renderMove();
    setCurrent({ ...endpoint, kgId: "user_memories_pat" });
    await screen.findByText("Work memory");
    const picker = screen.getByRole("combobox", { name: "Space" }) as HTMLSelectElement;
    expect(picker.value).toBe("");
    expect(screen.queryByText("Current memory bank")).toBeNull();
    await selectWork();
    fireEvent.change(picker, { target: { value: "" } });
    expect(
      (screen.getByRole("button", { name: "Move owning agent" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(mocks.move).not.toHaveBeenCalled();
  });

  it("keeps the destination available for retry after a failed move", async () => {
    mocks.move.mockRejectedValueOnce(new Error("Move denied"));
    const { onMoved } = renderMove();
    await selectWork();
    fireEvent.click(screen.getByRole("button", { name: "Move owning agent" }));
    await waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Move owning agent" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(onMoved).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Move owning agent" }));
    await waitFor(() => expect(onMoved).toHaveBeenCalledOnce());
  });

  it("prevents members without management permission from moving endpoints", async () => {
    renderMove(true);
    await screen.findByText("Work memory");
    expect((screen.getByRole("combobox", { name: "Space" }) as HTMLSelectElement).disabled).toBe(
      true,
    );
    expect(
      (screen.getByRole("button", { name: "Move owning agent" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(mocks.move).not.toHaveBeenCalled();
  });

  it("does not move an unrelated agent when the endpoint connection is missing", async () => {
    mocks.agents.mockResolvedValue([{ id: "other", connections: [] }]);
    const { onMoved } = renderMove();
    await selectWork();
    fireEvent.click(screen.getByRole("button", { name: "Move owning agent" }));
    await waitFor(() => expect(mocks.agents).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Move owning agent" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(mocks.move).not.toHaveBeenCalled();
    expect(onMoved).not.toHaveBeenCalled();
  });
});

describe("archiving and restoring endpoints", () => {
  const archivedEndpoint: InferenceEndpoint = {
    ...endpoint,
    id: "archived-1",
    slug: "old-bot",
    name: "Old bot",
    archivedAt: "2026-10-01T12:00:00Z",
  };
  const page = (endpoints: InferenceEndpoint[]) => ({
    baseUrl: "https://api.test/v1",
    limit: -1,
    used: 1,
    endpoints,
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.locations.mockResolvedValue([]);
    mocks.tools.mockResolvedValue([]);
    mocks.list.mockResolvedValue(page([endpoint]));
    mocks.listArchived.mockResolvedValue(page([archivedEndpoint]));
  });
  afterEach(() => cleanup());

  /** Opens the folded Archived section the way a click on its summary does. */
  async function openArchived() {
    const details = (await screen.findByTestId("archived-endpoints")) as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event("toggle"));
  }

  it("archives from the ⋯ menu, saying what stops, what is kept and how to restore", async () => {
    mocks.remove.mockResolvedValue(undefined);
    const onDeleted = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <ConfirmHost />
        <EndpointDetail
          endpoint={endpoint}
          baseUrl="https://api.test/v1"
          companyId=""
          companies={[]}
          canManage
          onDeleted={onDeleted}
        />
      </QueryClientProvider>
    ));
    fireEvent.click(screen.getByRole("button", { name: "More actions for Klyro" }));
    expect(screen.queryByRole("menuitem", { name: "Delete endpoint…" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive endpoint…" }));
    expect(await screen.findByText("Archive klyro?")).toBeTruthy();
    expect(
      screen.getByText(/Keys stop working while archived and work again if you restore it\./),
    ).toBeTruthy();
    expect(screen.getByText(/Threads, traces, usage and keys are kept\./)).toBeTruthy();
    expect(screen.getByText(/restore it from Archived/)).toBeTruthy();
    const confirmButton = screen.getByRole("button", { name: "Archive endpoint" });
    expect((confirmButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.input(screen.getByLabelText(/Type klyro to continue/), {
      target: { value: "klyro" },
    });
    fireEvent.click(confirmButton);
    // Same wire call as before: DELETE archives on the backend.
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith("endpoint-1"));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  });

  it("lists archived endpoints once Archived is opened, scoped to the organization", async () => {
    renderList("org-1");
    await screen.findByText("Klyro");
    expect(mocks.listArchived).not.toHaveBeenCalled();
    const folded = await screen.findByTestId("archived-endpoints");
    expect(folded.querySelector('[aria-busy="true"], .skeleton, .skel, .spinner')).toBeNull();
    await openArchived();
    const row = await screen.findByTestId("archived-endpoint");
    expect(mocks.listArchived).toHaveBeenCalledWith("org-1");
    expect(within(row).getByText("Old bot")).toBeTruthy();
    expect(within(row).getByText('model = "old-bot"')).toBeTruthy();
    expect(row.textContent).toContain(`archived ${formatDate(archivedEndpoint.archivedAt)}`);
    // An archived endpoint is not something to open; it offers Restore.
    expect(within(row).getByRole("button", { name: "Restore" })).toBeTruthy();
  });

  it("restores an archived endpoint and refreshes both lists", async () => {
    mocks.unarchive.mockImplementation(async () => {
      const restored = { ...archivedEndpoint, archivedAt: undefined };
      mocks.list.mockResolvedValue(page([endpoint, restored]));
      mocks.listArchived.mockResolvedValue(page([]));
      return { ...archivedEndpoint, archivedAt: undefined };
    });
    renderList("org-1");
    await screen.findByText("Klyro");
    await openArchived();
    const row = await screen.findByTestId("archived-endpoint");
    const listCalls = mocks.list.mock.calls.length;
    const archivedCalls = mocks.listArchived.mock.calls.length;
    fireEvent.click(within(row).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(mocks.unarchive).toHaveBeenCalledWith("archived-1"));
    await waitFor(() => expect(mocks.list.mock.calls.length).toBeGreaterThan(listCalls));
    await waitFor(() =>
      expect(mocks.listArchived.mock.calls.length).toBeGreaterThan(archivedCalls),
    );
    await waitFor(() => expect(screen.queryByTestId("archived-endpoint")).toBeNull());
    expect(await screen.findByText("Old bot")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says inline when a live endpoint now uses the slug (409 endpoint_slug_taken)", async () => {
    mocks.unarchive.mockRejectedValue(
      new APIError(
        409,
        "a live endpoint already uses this slug; archive or rename it, then try again",
        "endpoint_slug_taken",
      ),
    );
    renderList("org-1");
    await openArchived();
    const row = await screen.findByTestId("archived-endpoint");
    fireEvent.click(within(row).getByRole("button", { name: "Restore" }));
    const alert = await within(row).findByRole("alert");
    expect(alert.textContent).toContain('A live endpoint now uses the slug "old-bot"');
    // Still archived, still offered.
    expect(within(row).getByRole("button", { name: "Restore" })).toBeTruthy();
  });

  it("says inline when no endpoint slot is free (402)", async () => {
    mocks.unarchive.mockRejectedValue(new APIError(402, "inference endpoint limit reached"));
    renderList();
    await openArchived();
    const row = await screen.findByTestId("archived-endpoint");
    expect(mocks.listArchived).toHaveBeenCalledWith("");
    fireEvent.click(within(row).getByRole("button", { name: "Restore" }));
    const alert = await within(row).findByRole("alert");
    expect(alert.textContent).toContain("No free endpoint slot");
  });
});
