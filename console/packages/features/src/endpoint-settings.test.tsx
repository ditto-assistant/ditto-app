/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Suspense } from "solid-js";
import type { InferenceEndpoint } from "@heyditto/api-client";
import { Toaster, toast } from "@heyditto/console-ui";
import {
  createEndpointSettingsDraft,
  EndpointSettings,
} from "./endpoints/settings/EndpointSettings";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  keys: vi.fn().mockResolvedValue([]),
  update: vi.fn(),
  locations: vi.fn(),
  serviceAccounts: vi.fn(),
  catalog: vi.fn(),
  models: vi.fn(),
  personalKeys: vi.fn().mockResolvedValue([]),
  companyProviderKeys: vi.fn().mockResolvedValue({ keys: [], events: [], canManage: true }),
}));

// The budget panel scopes the viewer's own keys by account.
vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return { ...actual, useAuth: () => ({ user: () => ({ userID: "user-1" }) }) };
});

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    providerCatalogAPI: { ...actual.providerCatalogAPI, list: mocks.catalog },
    graphAPI: { ...actual.graphAPI, writableLocations: mocks.locations },
    inferenceAPI: {
      ...actual.inferenceAPI,
      list: mocks.list,
      update: mocks.update,
      keys: mocks.keys,
    },
    serviceAccountAPI: { ...actual.serviceAccountAPI, list: mocks.serviceAccounts },
    modelCatalogAPI: { list: mocks.models },
    // Budget & billing lists the owner's keys; these tests don't look at them.
    personalKeysAPI: { ...actual.personalKeysAPI, list: mocks.personalKeys },
    companyInferenceAPI: { ...actual.companyInferenceAPI, providerKeys: mocks.companyProviderKeys },
  };
});

const endpoint = {
  id: "endpoint-1",
  slug: "klyro",
  name: "Klyro",
  companyId: "",
  model: "openai/gpt-5.6-luna",
  kgId: "",
  systemPrompt: "",
  serviceAccountId: "",
  serviceAccountName: "",
  memoryDepth: 3,
  maxToolRounds: 10,
  contextCompaction: "light",
  speculativeCompaction: "off",
  spendLimitTokens: null,
  spendPeriod: "never",
  spentTokens: 0,
  streamGranularity: "full",
  modelMode: "default",
  billingMode: "ditto",
  routingMode: "balanced",
  tools: [],
  autoApproveTools: [],
  toolApprovalMode: "off",
  aliases: {},
  modelRoutes: {},
  recallEnabled: true,
  recordEnabled: true,
  recordTrace: true,
  recordAttachments: true,
  codeMode: false,
  createdAt: "2026-09-01T00:00:00Z",
  createdByUid: "",
  status: "live",
  providerOptions: { temperature: 0.2, claude_system_prompt: "OLD PROMPT" },
} as unknown as InferenceEndpoint;

/** EndpointSettings takes its draft from the detail shell; tests stand one up. */
function SettingsHarness(props: { endpoint: InferenceEndpoint }) {
  const draft = createEndpointSettingsDraft(() => props.endpoint);
  return (
    <EndpointSettings
      endpoint={props.endpoint}
      companies={[]}
      canManage
      onSaved={vi.fn()}
      draft={draft}
    />
  );
}

function renderSettings(current: InferenceEndpoint = endpoint) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<span>Settings suspended</span>}>
        <SettingsHarness endpoint={current} />
      </Suspense>
      <Toaster />
    </QueryClientProvider>
  ));
  return client;
}

const showAdvanced = () => fireEvent.click(screen.getByText("Show"));

/**
 * Behavior › Prompt stores each harness's prompt policy inside
 * providerOptions, and a PATCH replaces that bag wholesale. The raw editor
 * therefore has to leave those keys alone in both directions, or it reverts a
 * prompt nobody was editing — and displays it as a multi-thousand-character
 * JSON string on the way.
 */
describe("EndpointSettings provider options", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.personalKeys.mockResolvedValue([]);
    mocks.companyProviderKeys.mockResolvedValue({ keys: [], events: [], canManage: true });
    mocks.catalog.mockResolvedValue([
      { slug: "gm", displayName: "Good Morning", category: "llm", registry: true },
      { slug: "openrouter", displayName: "OpenRouter", category: "llm", registry: true },
    ]);
    mocks.models.mockResolvedValue([]);
    mocks.locations.mockResolvedValue([]);
    mocks.serviceAccounts.mockResolvedValue([]);
    mocks.update.mockResolvedValue(endpoint);
    mocks.list.mockResolvedValue({
      baseUrl: "https://api.test/v1",
      limit: -1,
      used: 1,
      // The row as the server now has it: the prompt tab saved since this
      // editor was seeded.
      endpoints: [
        {
          ...endpoint,
          providerOptions: { temperature: 0.2, claude_system_prompt: "NEW PROMPT" },
        },
      ],
    });
  });
  afterEach(() => cleanup());

  it("excludes a provider while preserving unrelated options and the current prompt", async () => {
    renderSettings();
    const select = screen.getByLabelText("Exclude a provider");
    await waitFor(() => expect((select as HTMLSelectElement).disabled).toBe(false));
    fireEvent.change(select, { target: { value: "gm" } });
    expect(screen.getByText("Good Morning")).toBeTruthy();
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1].providerOptions).toEqual({
      temperature: 0.2,
      claude_system_prompt: "NEW PROMPT",
      ditto_excluded_providers: ["gm"],
    });
  });

  it("retains an unsaved exclusion and focus while its catalog resets", async () => {
    const client = renderSettings();
    const select = screen.getByLabelText("Exclude a provider") as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    fireEvent.change(select, { target: { value: "gm" } });
    showAdvanced();
    const input = screen.getByLabelText("Provider options (JSON)") as HTMLTextAreaElement;
    input.focus();
    const draft = input.value;
    let resolve!: (value: unknown[]) => void;
    mocks.catalog.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const activeReset = client.resetQueries();
    await waitFor(() => expect(mocks.catalog).toHaveBeenCalledTimes(2));
    expect(input.isConnected).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe(draft);
    expect(screen.queryByText("Settings suspended")).toBeNull();
    resolve([{ slug: "gm", displayName: "Good Morning", category: "llm", registry: true }]);
    await activeReset;
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe(draft);
  });

  it("allows a previously excluded provider again", async () => {
    renderSettings({
      ...endpoint,
      providerOptions: {
        ...endpoint.providerOptions,
        ditto_excluded_providers: ["gm"],
      },
    });
    const button = await screen.findByLabelText("Allow Good Morning again");
    fireEvent.click(button);
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1].providerOptions.ditto_excluded_providers).toEqual([]);
  });

  it("does not overwrite invalid JSON through the provider selector", async () => {
    renderSettings();
    showAdvanced();
    fireEvent.input(screen.getByLabelText("Provider options (JSON)"), {
      target: { value: '{"temperature":' },
    });
    expect((screen.getByLabelText("Exclude a provider") as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText("Provider options (JSON)") as HTMLTextAreaElement).value).toBe(
      '{"temperature":',
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("hides the prompt editors' keys from the raw editor", () => {
    renderSettings();
    showAdvanced();
    const box = screen.getByLabelText("Provider options (JSON)") as HTMLTextAreaElement;
    expect(JSON.parse(box.value)).toEqual({ temperature: 0.2 });
    expect(box.value).not.toContain("claude_system_prompt");
    expect(screen.getByText(/1 key set by Behavior › Prompt/)).toBeTruthy();
  });

  it("preserves a harness prompt saved after this editor was seeded", async () => {
    renderSettings();
    showAdvanced();
    fireEvent.input(screen.getByLabelText("Provider options (JSON)"), {
      target: { value: '{"temperature": 0.7}' },
    });
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    const [, body] = mocks.update.mock.calls[0] as [string, Record<string, unknown>];
    expect(body.providerOptions).toEqual({
      temperature: 0.7,
      // From the re-read, not from the row this editor was seeded with.
      claude_system_prompt: "NEW PROMPT",
    });
  });

  it("refuses to save provider options that are not a JSON object", async () => {
    renderSettings();
    showAdvanced();
    fireEvent.input(screen.getByLabelText("Provider options (JSON)"), {
      target: { value: "[1, 2]" },
    });
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() =>
      expect(screen.getByText("Provider options must be a JSON object.")).toBeTruthy(),
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("saves a reasoning ceiling as its own field and keeps it out of the raw JSON", async () => {
    mocks.list.mockResolvedValue({
      endpoints: [
        {
          ...endpoint,
          reasoningCeiling: "xhigh",
          providerOptions: { temperature: 0.2, ditto_reasoning_ceiling: "xhigh" },
        },
      ],
    });
    renderSettings({
      ...endpoint,
      reasoningCeiling: "xhigh",
      providerOptions: { temperature: 0.2, ditto_reasoning_ceiling: "xhigh" },
    });
    const select = screen.getByTestId("endpoint-reasoning-ceiling") as HTMLSelectElement;
    expect(select.value).toBe("xhigh");
    showAdvanced();
    const input = screen.getByLabelText("Provider options (JSON)") as HTMLTextAreaElement;
    // The raw editor never carries the policy: saving the bag must not be a
    // way to restate (or, with a stale copy, revert) the ceiling.
    expect(input.value).not.toContain("ditto_reasoning_ceiling");
    fireEvent.change(select, { target: { value: "high" } });
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    const patch = mocks.update.mock.calls[0][1];
    expect(patch.reasoningCeiling).toBe("high");
    expect(patch).not.toHaveProperty("providerOptions");
  });

  it("drops a reasoning ceiling pasted into the raw JSON", async () => {
    mocks.list.mockResolvedValue({
      endpoints: [{ ...endpoint, providerOptions: { temperature: 0.2 } }],
    });
    renderSettings({ ...endpoint, providerOptions: { temperature: 0.2 } });
    showAdvanced();
    fireEvent.input(screen.getByLabelText("Provider options (JSON)"), {
      target: { value: JSON.stringify({ temperature: 0.8, ditto_reasoning_ceiling: "low" }) },
    });
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    const patch = mocks.update.mock.calls[0][1];
    expect(patch.providerOptions).toEqual({ temperature: 0.8 });
    expect(patch).not.toHaveProperty("reasoningCeiling");
  });

  it("removes a reasoning ceiling with the no-ceiling choice", async () => {
    mocks.list.mockResolvedValue({ endpoints: [{ ...endpoint, reasoningCeiling: "medium" }] });
    renderSettings({ ...endpoint, reasoningCeiling: "medium" });
    const select = screen.getByTestId("endpoint-reasoning-ceiling") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "" } });
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1].reasoningCeiling).toBe("");
  });

  it("keeps private controls hidden when the backend does not grant access", () => {
    renderSettings();
    expect(screen.queryByTestId("private-upstream-routing")).toBeNull();
  });

  it("omits private policy from raw JSON saves so the server preserves its current value", async () => {
    const oldPolicy = { enabled: false, routes: [] };
    const latestPolicy = { enabled: true, routes: [{ sourceId: "impala-review", weight: 1 }] };
    mocks.list.mockResolvedValue({
      endpoints: [
        {
          ...endpoint,
          failover: { enabled: false, model: "", maxCostUsd: 0.25 },
          providerOptions: {
            temperature: 0.2,
            private_upstream_routing: latestPolicy,
            ditto_failover: { enabled: false, model: "", maxCostUsd: 0.25 },
          },
        },
      ],
    });
    renderSettings({
      ...endpoint,
      failover: { enabled: true, model: "", maxCostUsd: 0.25 },
      providerOptions: {
        temperature: 0.2,
        private_upstream_routing: oldPolicy,
        ditto_failover: { enabled: true, model: "", maxCostUsd: 0.25 },
      },
    });
    showAdvanced();
    const input = screen.getByLabelText("Provider options (JSON)") as HTMLTextAreaElement;
    expect(input.value).not.toContain("private_upstream_routing");
    expect(input.value).not.toContain("ditto_failover");
    fireEvent.input(input, {
      target: { value: JSON.stringify({ temperature: 0.8, private_upstream_routing: oldPolicy }) },
    });
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1].providerOptions).toEqual({
      temperature: 0.8,
    });
    expect(mocks.update.mock.calls[0][1]).not.toHaveProperty("failover");
  });

  it("sends only an atomic private policy update and leaves BYOK untouched", async () => {
    const current = {
      ...endpoint,
      billingMode: "byok",
      privateUpstreamRoutingAllowed: true,
      privateImpalaReviewAllowed: true,
    } as InferenceEndpoint;
    mocks.list.mockResolvedValue({
      endpoints: [
        { ...current, providerOptions: { temperature: 0.9, claude_system_prompt: "new prompt" } },
      ],
    });
    renderSettings(current);
    await waitFor(() =>
      expect((screen.getByLabelText("Add a private upstream") as HTMLSelectElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.change(screen.getByLabelText("Add a private upstream"), {
      target: { value: "source:impala-review" },
    });
    fireEvent.click(screen.getByLabelText("Use weighted upstreams"));
    fireEvent.click(screen.getByTestId("save-private-upstream-routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1]).toEqual({
      privateUpstreamRouting: {
        enabled: true,
        routes: [{ sourceId: "impala-review", weight: 1 }],
      },
    });
  });

  it("can disable an enabled private pool after billing leaves BYOK", async () => {
    const current = {
      ...endpoint,
      billingMode: "both",
      privateUpstreamRoutingAllowed: true,
      privateImpalaReviewAllowed: true,
      providerOptions: {
        private_upstream_routing: {
          enabled: true,
          routes: [{ sourceId: "impala-review", weight: 1 }],
        },
      },
    } as InferenceEndpoint;
    mocks.list.mockResolvedValue({ endpoints: [current] });
    renderSettings(current);
    const toggle = screen.getByLabelText("Use weighted upstreams") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(toggle.disabled).toBe(false);
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(true);
    await waitFor(() =>
      expect(
        (screen.getByTestId("save-private-upstream-routing") as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByTestId("save-private-upstream-routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1]).toEqual({
      privateUpstreamRouting: {
        enabled: false,
        routes: [{ sourceId: "impala-review", weight: 1 }],
      },
    });
  });

  it("hides the probe when effective endpoint management access is denied", () => {
    renderSettings({
      ...endpoint,
      privateUpstreamRoutingAllowed: true,
      access: { manage: false },
    } as InferenceEndpoint);
    expect(screen.queryByTestId("private-routing-probe")).toBeNull();
    expect(mocks.keys).not.toHaveBeenCalled();
  });

  it("keeps a cleared weight blank and refuses saving until a valid replacement", async () => {
    const current = {
      ...endpoint,
      billingMode: "byok",
      privateUpstreamRoutingAllowed: true,
      privateImpalaReviewAllowed: true,
      providerOptions: {
        private_upstream_routing: {
          enabled: true,
          routes: [{ sourceId: "impala-review", weight: 1 }],
        },
      },
    } as InferenceEndpoint;
    mocks.list.mockResolvedValue({ endpoints: [current] });
    renderSettings(current);
    const input = screen.getByLabelText("Weight for source:impala-review") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(
      (screen.getByTestId("save-private-upstream-routing") as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.input(input, { target: { value: "5" } });
    expect(input.value).toBe("5");
    await waitFor(() =>
      expect(
        (screen.getByTestId("save-private-upstream-routing") as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByTestId("save-private-upstream-routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1]).toEqual({
      privateUpstreamRouting: { enabled: true, routes: [{ sourceId: "impala-review", weight: 5 }] },
    });
  });

  it.each(["key-selection", "private-source"] as const)(
    "refuses stale upstream eligibility after a fresh %s read",
    async (scenario) => {
      const keyId = "11111111-1111-4111-8111-111111111111";
      mocks.personalKeys.mockResolvedValue([
        {
          id: keyId,
          provider: "openrouter",
          configured: true,
          enabled: true,
          label: "",
          keyHint: "test",
        },
      ]);
      const current = {
        ...endpoint,
        billingMode: "byok",
        providerKeyIds: [],
        privateUpstreamRoutingAllowed: true,
        privateImpalaReviewAllowed: true,
      } as InferenceEndpoint;
      const fresh = {
        ...current,
        ...(scenario === "key-selection"
          ? { providerKeyIds: ["22222222-2222-4222-8222-222222222222"] }
          : { privateImpalaReviewAllowed: false }),
      };
      mocks.list.mockResolvedValue({ endpoints: [fresh] });
      renderSettings(current);
      await waitFor(() =>
        expect(
          (screen.getByLabelText("Add a private upstream") as HTMLSelectElement).disabled,
        ).toBe(false),
      );
      fireEvent.change(screen.getByLabelText("Add a private upstream"), {
        target: { value: scenario === "key-selection" ? `key:${keyId}` : "source:impala-review" },
      });
      fireEvent.click(screen.getByLabelText("Use weighted upstreams"));
      fireEvent.click(screen.getByTestId("save-private-upstream-routing"));
      await screen.findByText(
        "An upstream is no longer available. Remove it or restore its key selection first.",
      );
      expect(mocks.update).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["personal", "disabled"],
    ["personal", "removed"],
    ["personal", "unconfigured"],
    ["company", "disabled"],
    ["company", "removed"],
  ] as const)(
    "blocks a %s key that became %s after the initial vault read",
    async (scope, change) => {
      const errorToast = vi.spyOn(toast, "error");
      const id = "11111111-1111-4111-8111-111111111111";
      const companyId = scope === "company" ? "22222222-2222-4222-8222-222222222222" : "";
      const key = {
        id,
        provider: "openrouter",
        configured: true,
        enabled: true,
        label: "",
        keyHint: "test",
        priority: 1,
        source: "direct",
      };
      mocks.personalKeys.mockResolvedValue([key]);
      mocks.companyProviderKeys.mockResolvedValue({ keys: [key], events: [], canManage: true });
      const current = {
        ...endpoint,
        companyId,
        billingMode: "byok",
        providerKeyIds: [],
        privateUpstreamRoutingAllowed: true,
      } as InferenceEndpoint;
      mocks.list.mockResolvedValue({ endpoints: [current] });
      renderSettings(current);
      await waitFor(() =>
        expect(
          (screen.getByLabelText("Add a private upstream") as HTMLSelectElement).disabled,
        ).toBe(false),
      );
      fireEvent.change(screen.getByLabelText("Add a private upstream"), {
        target: { value: `key:${id}` },
      });
      fireEvent.click(screen.getByLabelText("Use weighted upstreams"));
      const fresh =
        change === "removed"
          ? []
          : [{ ...key, ...(change === "disabled" ? { enabled: false } : { configured: false }) }];
      if (scope === "company")
        mocks.companyProviderKeys.mockResolvedValue({ keys: fresh, events: [], canManage: true });
      else mocks.personalKeys.mockResolvedValue(fresh);
      fireEvent.click(screen.getByTestId("save-private-upstream-routing"));
      await waitFor(() =>
        expect(errorToast).toHaveBeenCalledWith(
          "An upstream is no longer available. Remove it or restore its key selection first.",
        ),
      );
      expect(mocks.update).not.toHaveBeenCalled();
      if (scope === "company") {
        expect(mocks.companyProviderKeys).toHaveBeenCalledTimes(2);
        expect(mocks.companyProviderKeys).toHaveBeenLastCalledWith(companyId);
        expect(mocks.personalKeys).not.toHaveBeenCalled();
      } else {
        expect(mocks.personalKeys).toHaveBeenCalledTimes(2);
        expect(mocks.companyProviderKeys).not.toHaveBeenCalled();
      }
    },
  );

  it("chooses the vault from the freshly read endpoint after a move", async () => {
    const errorToast = vi.spyOn(toast, "error");
    const id = "11111111-1111-4111-8111-111111111111";
    mocks.personalKeys.mockResolvedValue([
      { id, provider: "openrouter", configured: true, enabled: true, label: "", keyHint: "test" },
    ]);
    const current = {
      ...endpoint,
      billingMode: "byok",
      providerKeyIds: [],
      privateUpstreamRoutingAllowed: true,
    } as InferenceEndpoint;
    const destination = "22222222-2222-4222-8222-222222222222";
    mocks.list.mockResolvedValue({ endpoints: [{ ...current, companyId: destination }] });
    renderSettings(current);
    await waitFor(() =>
      expect((screen.getByLabelText("Add a private upstream") as HTMLSelectElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.change(screen.getByLabelText("Add a private upstream"), {
      target: { value: `key:${id}` },
    });
    fireEvent.click(screen.getByLabelText("Use weighted upstreams"));
    fireEvent.click(screen.getByTestId("save-private-upstream-routing"));
    await waitFor(() =>
      expect(errorToast).toHaveBeenCalledWith(
        "An upstream is no longer available. Remove it or restore its key selection first.",
      ),
    );
    expect(mocks.companyProviderKeys).toHaveBeenCalledWith(destination);
    expect(mocks.personalKeys).toHaveBeenCalledOnce();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("can disable a pool while its vault is unavailable without fetching keys again", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    mocks.personalKeys.mockImplementationOnce(() => new Promise(() => {}));
    const current = {
      ...endpoint,
      billingMode: "byok",
      privateUpstreamRoutingAllowed: true,
      providerOptions: {
        private_upstream_routing: { enabled: true, routes: [{ keyId: id, weight: 1 }] },
      },
    } as InferenceEndpoint;
    mocks.list.mockResolvedValue({ endpoints: [current] });
    renderSettings(current);
    fireEvent.click(screen.getByLabelText("Use weighted upstreams"));
    const save = screen.getByTestId("save-private-upstream-routing") as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1]).toEqual({
      privateUpstreamRouting: { enabled: false, routes: [{ keyId: id, weight: 1 }] },
    });
    expect(mocks.personalKeys).toHaveBeenCalledOnce();
  });

  // A non-positive limit is "unlimited" on the server: saving -5 would remove the cap.
  it("refuses to save a negative spend limit", async () => {
    renderSettings();
    fireEvent.input(screen.getByLabelText("Endpoint spend limit in USD"), {
      target: { value: "-5" },
    });
    fireEvent.click(screen.getByText("Save budget & billing"));
    expect(screen.getByTestId("limit-negative")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  /**
   * An endpoint that has vanished from its own scope is a reason to stop, not
   * to fall back to the cached row — that would write a bag read minutes ago,
   * which is the lost update the re-read exists to prevent.
   */
  it("stops rather than guessing when the row can no longer be read", async () => {
    mocks.list.mockResolvedValue({ baseUrl: "", limit: -1, used: 0, endpoints: [] });
    renderSettings();
    showAdvanced();
    fireEvent.input(screen.getByLabelText("Provider options (JSON)"), {
      target: { value: '{"temperature": 0.7}' },
    });
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(screen.getByText(/no longer visible/)).toBeTruthy());
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

/**
 * Every model field on the endpoint is a picker over the gateway catalog, and
 * what it writes is the catalog id the gateway accepts.
 */
describe("EndpointSettings model pickers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.catalog.mockResolvedValue([]);
    mocks.locations.mockResolvedValue([]);
    mocks.serviceAccounts.mockResolvedValue([]);
    mocks.update.mockResolvedValue(endpoint);
    mocks.list.mockResolvedValue({ baseUrl: "", limit: -1, used: 1, endpoints: [endpoint] });
    mocks.models.mockResolvedValue([
      {
        id: "anthropic/claude-sonnet-5",
        name: "Claude Sonnet 5",
        maker: "anthropic",
        created: 2,
        contextLength: 1_000_000,
        inputPerMillion: 3,
        outputPerMillion: 15,
        free: false,
        recommended: false,
        reasoning: true,
        zeroDataRetention: false,
      },
      {
        id: "openai/gpt-5.6-luna",
        name: "GPT-5.6 Luna",
        maker: "openai",
        created: 1,
        contextLength: 1_000_000,
        inputPerMillion: 0.1,
        outputPerMillion: 0.5,
        free: false,
        recommended: false,
        reasoning: false,
        zeroDataRetention: false,
      },
    ]);
  });
  afterEach(() => cleanup());

  const pick = async (name: string, query: string) => {
    fireEvent.click(screen.getByRole("combobox", { name }));
    const search = await screen.findByRole("combobox", { name: `Search models for ${name}` });
    fireEvent.input(search, { target: { value: query } });
    fireEvent.keyDown(search, { key: "Enter" });
  };

  it("saves the default model chosen from the catalog", async () => {
    renderSettings();
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Default model" }).textContent).toContain(
        "GPT-5.6 Luna",
      ),
    );
    await pick("Default model", "sonnet 5");
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1].model).toBe("anthropic/claude-sonnet-5");
  });

  it("picks alias targets from the catalog", async () => {
    renderSettings();
    await waitFor(() => expect(mocks.models).toHaveBeenCalled());
    fireEvent.click(screen.getByText("+ Add alias"));
    fireEvent.input(screen.getByLabelText("Aliases name"), { target: { value: "smart" } });
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Aliases target" }).getAttribute("aria-busy"),
      ).toBe("false"),
    );
    await pick("Aliases target", "claude");
    fireEvent.click(screen.getByText("Save model & routing"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1].aliases).toEqual({ smart: "anthropic/claude-sonnet-5" });
  });
});
