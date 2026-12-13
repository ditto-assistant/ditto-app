/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InferenceEndpoint } from "@heyditto/api-client";
import {
  createEndpointSettingsDraft,
  EndpointSettings,
} from "./endpoints/settings/EndpointSettings";

const K1 = "00000000-0000-4000-8000-0000000000a1";
const K2 = "00000000-0000-4000-8000-0000000000a2";
const K3 = "00000000-0000-4000-8000-0000000000a3";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  update: vi.fn(),
  personalKeys: vi.fn(),
  vault: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return { ...actual, useAuth: () => ({ user: () => ({ userID: "user-1" }) }) };
});

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    providerCatalogAPI: {
      ...actual.providerCatalogAPI,
      list: () =>
        Promise.resolve([
          {
            slug: "openrouter",
            displayName: "OpenRouter",
            category: "llm",
            kind: "aggregator",
            keyType: "",
            keyPrefixHints: [],
          },
        ]),
    },
    graphAPI: { ...actual.graphAPI, writableLocations: () => Promise.resolve([]) },
    inferenceAPI: { ...actual.inferenceAPI, list: mocks.list, update: mocks.update },
    serviceAccountAPI: { ...actual.serviceAccountAPI, list: () => Promise.resolve([]) },
    modelCatalogAPI: { list: () => Promise.resolve([]) },
    personalKeysAPI: {
      ...actual.personalKeysAPI,
      list: mocks.personalKeys,
      upsert: mocks.upsert,
    },
    companyInferenceAPI: { ...actual.companyInferenceAPI, providerKeys: mocks.vault },
  };
});

const base = {
  id: "endpoint-1",
  slug: "klyro",
  name: "Klyro",
  companyId: "",
  model: "openai/gpt-5.6-luna",
  billingMode: "ditto",
  providerKeyIds: [],
  spendLimitTokens: null,
  spendPeriod: "never",
  aliases: {},
  modelRoutes: {},
  providerOptions: {},
  tools: [],
} as unknown as InferenceEndpoint;

const personal = [
  { id: K1, provider: "openrouter", label: "", keyHint: "7f2a", configured: true, enabled: true },
  { id: K2, provider: "anthropic", label: "", keyHint: "c91e", configured: true, enabled: true },
  { id: K3, provider: "openai", label: "", keyHint: "0b0b", configured: true, enabled: false },
];

function renderBudget(endpoint: InferenceEndpoint) {
  mocks.list.mockResolvedValue({ endpoints: [endpoint], baseUrl: "", canCreate: true });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function Harness() {
    const draft = createEndpointSettingsDraft(() => endpoint);
    return (
      <EndpointSettings
        endpoint={endpoint}
        companies={[{ id: "omni", name: "Omni Aura" } as never]}
        canManage
        onSaved={vi.fn()}
        draft={draft}
      />
    );
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ));
}

const box = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const save = () => fireEvent.click(screen.getByText("Save budget & billing"));
const summary = () => screen.getByTestId("billing-summary").textContent ?? "";

describe("Budget & billing key selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.personalKeys.mockResolvedValue(personal);
    mocks.update.mockImplementation((_id: string, patch: object) =>
      Promise.resolve({ ...base, ...patch }),
    );
  });
  afterEach(cleanup);

  it("bills only the Ditto balance until a key is chosen", async () => {
    renderBudget(base);
    await screen.findByLabelText("OpenRouter");
    expect(box("Ditto balance").checked).toBe(true);
    // Nothing else can pay, so the balance cannot be switched off yet.
    expect(box("Ditto balance").disabled).toBe(true);
    expect(box("OpenRouter").checked).toBe(false);
    expect(box("OpenAI").disabled).toBe(true); // turned off in Provider keys
    expect(summary()).toMatch(/Every request is paid from your Ditto balance/);
  });

  it("picking one key means keys first, balance for the rest", async () => {
    renderBudget(base);
    fireEvent.click(await screen.findByLabelText("OpenRouter"));
    expect(summary()).toMatch(/selected key first/);
    save();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toEqual({ billingMode: "both", providerKeyIds: [K1] });
  });

  it("turning the balance off is full BYOK, and the last key cannot be dropped", async () => {
    renderBudget(base);
    fireEvent.click(await screen.findByLabelText("Anthropic"));
    fireEvent.click(box("Ditto balance"));
    expect(summary()).toMatch(/^Full BYOK/);
    expect(box("Anthropic").disabled).toBe(true);
    save();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toEqual({ billingMode: "byok", providerKeyIds: [K2] });
  });

  it("select all stores every key, including ones added later", async () => {
    renderBudget({ ...base, billingMode: "both", providerKeyIds: [K1] } as InferenceEndpoint);
    await screen.findByLabelText("OpenRouter");
    expect(box("Select all").checked).toBe(false);
    fireEvent.click(box("Select all"));
    expect(box("Anthropic").checked).toBe(true);
    save();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toEqual({ providerKeyIds: [] });
  });

  it("ticking every box names those keys; only Select all means keys added later too", async () => {
    renderBudget(base);
    fireEvent.click(await screen.findByLabelText("OpenRouter"));
    fireEvent.click(box("Anthropic"));
    expect(box("Select all").checked).toBe(false);
    expect(summary()).toMatch(/the 2 selected keys/);
    save();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toEqual({
      billingMode: "both",
      providerKeyIds: [K1, K2],
    });
  });

  it("clearing every key returns the endpoint to the Ditto balance", async () => {
    renderBudget({ ...base, billingMode: "both", providerKeyIds: [] } as InferenceEndpoint);
    await screen.findByLabelText("OpenRouter");
    expect(box("Select all").checked).toBe(true);
    fireEvent.click(box("Select all"));
    save();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toEqual({ billingMode: "ditto" });
  });

  it("names a keys-only endpoint whose keys are gone, and repairs it from the balance", async () => {
    const gone = "00000000-0000-4000-8000-0000000000ff";
    renderBudget({ ...base, billingMode: "byok", providerKeyIds: [gone] } as InferenceEndpoint);
    await screen.findByLabelText("OpenRouter");
    expect(summary()).toMatch(/Nothing can pay/);
    expect(box("Ditto balance").disabled).toBe(false);
    fireEvent.click(box("Ditto balance"));
    expect(summary()).toMatch(/Every request is paid/);
  });

  it("keeps a selected key that is turned off when the others change", async () => {
    renderBudget({
      ...base,
      billingMode: "both",
      providerKeyIds: [K1, K2, K3],
    } as InferenceEndpoint);
    // K3 (OpenAI) is turned off, so it has no checkbox to keep it selected.
    fireEvent.click(await screen.findByLabelText("Anthropic"));
    save();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toEqual({ providerKeyIds: [K1, K3] });
  });

  it("a turned-off key stored on a balance-only endpoint survives picking keys again", async () => {
    renderBudget({ ...base, billingMode: "ditto", providerKeyIds: [K1, K3] } as InferenceEndpoint);
    fireEvent.click(await screen.findByLabelText("OpenRouter"));
    save();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toEqual({ billingMode: "both" });
  });

  it("cannot switch the balance before the keys load", async () => {
    mocks.personalKeys.mockReturnValue(new Promise(() => {}));
    renderBudget({ ...base, billingMode: "byok", providerKeyIds: [K1] } as InferenceEndpoint);
    await screen.findByLabelText("Ditto balance");
    expect(box("Ditto balance").disabled).toBe(true);
  });

  it("a pasted key joins a partial selection without widening it to every key", async () => {
    const added = "00000000-0000-4000-8000-0000000000b4";
    mocks.upsert.mockResolvedValue({
      keys: [
        ...personal,
        { id: added, provider: "openrouter", label: "Klyro", keyHint: "beef", configured: true },
      ],
    });
    // Anthropic is turned off, so OpenRouter is the only usable key: the new
    // key plus OpenRouter is every loaded key, which must still not become "all".
    mocks.personalKeys.mockResolvedValue([personal[0], { ...personal[1], enabled: false }]);
    renderBudget({ ...base, billingMode: "both", providerKeyIds: [K1] } as InferenceEndpoint);
    await screen.findByLabelText("OpenRouter");
    fireEvent.click(screen.getByTestId("paste-key-to-endpoint"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(dialog.querySelector("select")!, { target: { value: "openrouter" } });
    fireEvent.input(dialog.querySelector('input[type="password"]')!, {
      target: { value: "sk-or-v1-beefbeef" },
    });
    fireEvent.click(screen.getByText("Save key"));
    await waitFor(() => expect(mocks.upsert).toHaveBeenCalledTimes(1));
    // OpenRouter already has an unlabelled key, so the new one is named for the
    // endpoint rather than replacing it; an empty key type is left to the server.
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({
      provider: "openrouter",
      label: "Klyro",
      keyType: undefined,
    });
    save();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toEqual({ providerKeyIds: [K1, added] });
  });

  it("an organization endpoint lists the vault, not the caller's keys", async () => {
    mocks.vault.mockResolvedValue({
      keys: [
        {
          id: K1,
          provider: "openrouter",
          catalogSlug: "openrouter",
          keyHint: "9d4c",
          source: "shared",
          priority: 0,
          enabled: true,
        },
      ],
      events: [],
      canManage: false,
    });
    renderBudget({ ...base, companyId: "omni" } as InferenceEndpoint);
    expect(await screen.findByText(/shared from a member/)).toBeTruthy();
    expect(screen.queryByLabelText("Anthropic")).toBeNull();
    expect(mocks.personalKeys).not.toHaveBeenCalled();
    // Only a vault manager may add keys to it.
    expect(screen.queryByTestId("paste-key-to-endpoint")).toBeNull();
    expect(screen.queryByTestId("share-key-to-endpoint")).toBeNull();
  });
});
