/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { quickSetupCommands, REPO_PLACEHOLDER, shq } from "./endpoints/KeyQuickSetup";
import { OrgAllowancesPanel, OrgCreditsPanel, OrgUsagePanel } from "./orgs/CreditsPanels";
import { OrgProviderKeysPanel, PersonalProviderKeysPanel } from "./orgs/ProviderKeysPanels";

const mocks = vi.hoisted(() => ({
  providerKeys: vi.fn(),
  addProviderKey: vi.fn(),
  patchProviderKey: vi.fn(),
  credits: vi.fn(),
  checkout: vi.fn(),
  usage: vi.fn(),
  members: vi.fn(),
  setAllowance: vi.fn(),
  personalList: vi.fn(),
  personalShares: vi.fn(),
  share: vi.fn(),
  unshare: vi.fn(),
  catalog: vi.fn(),
}));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    companyInferenceAPI: {
      ...actual.companyInferenceAPI,
      providerKeys: mocks.providerKeys,
      addProviderKey: mocks.addProviderKey,
      patchProviderKey: mocks.patchProviderKey,
      credits: mocks.credits,
      checkout: mocks.checkout,
      usageWindow: mocks.usage,
      setAllowance: mocks.setAllowance,
    },
    companyAPI: { ...actual.companyAPI, members: mocks.members },
    personalKeysAPI: {
      ...actual.personalKeysAPI,
      list: mocks.personalList,
      shares: mocks.personalShares,
      share: mocks.share,
      unshare: mocks.unshare,
    },
    providerCatalogAPI: { list: mocks.catalog },
  };
});

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return { ...actual, useAuth: () => ({ user: () => ({ userID: "uid-pat" }) }) };
});

function wrap(ui: () => import("solid-js").JSX.Element) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    ...render(() => <QueryClientProvider client={client}>{ui()}</QueryClientProvider>),
    client,
  };
}

const catalog = [
  {
    slug: "openrouter",
    displayName: "OpenRouter",
    category: "llm",
    kind: "aggregator",
    status: "active",
    keyType: "authorization",
    docsUrl: "https://openrouter.ai/keys",
    keyPrefixHints: ["sk-or-v1-"],
    paramSchema: {},
    registry: true,
  },
  {
    slug: "cloudflare_ai_gateway",
    displayName: "Cloudflare AI Gateway",
    category: "llm",
    kind: "aggregator",
    status: "active",
    keyType: "authorization",
    docsUrl: "",
    keyPrefixHints: [],
    paramSchema: {
      properties: { account_id: { title: "Account id" }, gateway_id: { title: "Gateway id" } },
      required: ["account_id", "gateway_id"],
    },
    registry: true,
  },
];

describe("quickSetupCommands", () => {
  it("puts coding agents first and never inlines the key in the recommended GitHub path", () => {
    const c = quickSetupCommands({
      slug: "klyro",
      secretName: "MY KEY'S",
      repo: "",
      key: "ditto_inf_secret",
      baseUrl: "https://api.test/v1",
    });
    expect(c.claude).toBe("npx @heyditto/cli@latest claude --endpoint klyro");
    expect(c.ghRecommended).toContain("endpoints keys create klyro --gh-secret 'MY KEY'\\''S'");
    expect(c.ghRecommended).toContain(`--repo '${REPO_PLACEHOLDER}'`);
    expect(c.ghRecommended).not.toContain("ditto_inf_secret");
    expect(c.ghManual).toContain("ditto_inf_secret");
    expect(c.ghWorkflow).toContain("ANTHROPIC_BASE_URL: https://api.test");
    expect(c.gcloudCreate).toContain("gcloud secrets create 'MY KEY'\\''S' --data-file=-");
    expect(shq("a'b")).toBe("'a'\\''b'");
  });

  it("uses a placeholder when no key is shown", () => {
    const c = quickSetupCommands({
      slug: "k",
      secretName: "",
      repo: "acme/app",
      key: "",
      baseUrl: "https://api.test/v1",
    });
    expect(c.name).toBe("DITTO_INFERENCE_KEY");
    expect(c.awsCreate).toContain('"$DITTO_INFERENCE_KEY"');
    expect(c.ghRecommended).toContain("--repo 'acme/app'");
  });
});

describe("OrgProviderKeysPanel", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("lists the vault with source chips and lets managers add a key with catalog params", async () => {
    mocks.catalog.mockResolvedValue(catalog);
    mocks.providerKeys.mockResolvedValue({
      canManage: true,
      events: [],
      keys: [
        {
          id: "k1",
          provider: "openrouter",
          catalogSlug: "openrouter",
          keyHint: "7f2a",
          keyType: "authorization",
          baseUrlOverride: "",
          templateParams: {},
          source: "shared",
          sharedFromUid: "uid-pat",
          addedByUid: "uid-pat",
          priority: 10,
          enabled: true,
          createdAt: "",
          updatedAt: "",
          lastUsedAt: null,
        },
      ],
    });
    mocks.addProviderKey.mockResolvedValue({ id: "k2", provider: "cloudflare_ai_gateway" });
    wrap(() => <OrgProviderKeysPanel companyId="org-1" companyName="Omni Aura" />);
    expect(await screen.findByText("OpenRouter")).toBeTruthy();
    expect(screen.getByText("shared from a member")).toBeTruthy();
    fireEvent.click(screen.getByText("Add key"));
    const select = (await screen.findByText("Choose a provider…")).closest(
      "select",
    ) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "cloudflare_ai_gateway" } });
    expect(await screen.findByText("Account id")).toBeTruthy();
    fireEvent.input(screen.getByLabelText("API key", { exact: false }), {
      target: { value: "cf-token" },
    });
    fireEvent.input(screen.getByLabelText("Account id", { exact: false }), {
      target: { value: "acct" },
    });
    fireEvent.input(screen.getByLabelText("Gateway id", { exact: false }), {
      target: { value: "gw" },
    });
    fireEvent.click(screen.getByText("Save key"));
    await waitFor(() =>
      expect(mocks.addProviderKey).toHaveBeenCalledWith(
        "org-1",
        expect.objectContaining({
          provider: "cloudflare_ai_gateway",
          key: "cf-token",
          templateParams: { account_id: "acct", gateway_id: "gw" },
        }),
      ),
    );
  });

  it("clears secret provider-key drafts when the dialog closes", async () => {
    mocks.catalog.mockResolvedValue(catalog);
    mocks.providerKeys.mockResolvedValue({ canManage: true, events: [], keys: [] });
    wrap(() => <OrgProviderKeysPanel companyId="org-1" companyName="Omni Aura" />);
    fireEvent.click(await screen.findByTestId("add-provider-key"));
    const provider = (await screen.findByText("Choose a provider…")).closest(
      "select",
    ) as HTMLSelectElement;
    fireEvent.change(provider, { target: { value: "openrouter" } });
    const secret = screen.getByLabelText("API key", { exact: false }) as HTMLInputElement;
    fireEvent.input(secret, { target: { value: "sk-or-v1-unsaved" } });
    fireEvent.click(screen.getByText("Cancel"));
    fireEvent.click(screen.getByTestId("add-provider-key"));
    expect((await screen.findByText("Choose a provider…")).closest("select")?.value).toBe("");
    expect((screen.getByLabelText("API key", { exact: false }) as HTMLInputElement).value).toBe("");
  });

  it("keeps the vault row mounted through a real query reset", async () => {
    mocks.catalog.mockResolvedValue(catalog);
    const key = {
      id: "k1",
      provider: "openrouter",
      catalogSlug: "openrouter",
      keyHint: "7f2a",
      keyType: "authorization",
      baseUrlOverride: "",
      templateParams: {},
      source: "direct",
      sharedFromUid: "",
      addedByUid: "uid-pat",
      priority: 10,
      enabled: true,
      createdAt: "",
      updatedAt: "",
      lastUsedAt: null,
    };
    let resolveVault!: (value: unknown) => void;
    mocks.providerKeys
      .mockResolvedValueOnce({ canManage: true, events: [], keys: [key] })
      .mockImplementationOnce(() => new Promise((resolve) => (resolveVault = resolve)));
    const { client } = wrap(() => (
      <OrgProviderKeysPanel companyId="org-1" companyName="Omni Aura" />
    ));
    const row = (await screen.findByText("…7f2a")).closest("tr")!;
    const reset = client.resetQueries({ queryKey: ["companies", "org-1", "provider-keys"] });
    await waitFor(() => expect(mocks.providerKeys).toHaveBeenCalledTimes(2));
    expect(screen.getByText("…7f2a").closest("tr")).toBe(row);
    resolveVault({ canManage: true, events: [], keys: [{ ...key, priority: 20 }] });
    await reset;
    expect(screen.getByText("…7f2a").closest("tr")).toBe(row);
  });

  it("shares one of the caller's personal keys into the vault from the org page", async () => {
    mocks.catalog.mockResolvedValue(catalog);
    mocks.providerKeys.mockResolvedValue({ canManage: true, events: [], keys: [] });
    mocks.personalList.mockResolvedValue([
      {
        provider: "openrouter",
        keyHint: "7f2a",
        keyType: "authorization",
        configured: true,
        enabled: true,
        metadata: {},
      },
    ]);
    mocks.personalShares.mockResolvedValue([]);
    mocks.share.mockResolvedValue({ ok: true });
    wrap(() => (
      <OrgProviderKeysPanel companyId="org-1" companyName="Omni Aura" allowPersonalShare />
    ));
    fireEvent.click(await screen.findByTestId("share-personal-key"));
    expect(await screen.findByText("not shared with this organization")).toBeTruthy();
    fireEvent.click(screen.getByText("Share a copy"));
    await waitFor(() => expect(mocks.share).toHaveBeenCalledWith("openrouter", "org-1"));
  });

  it("marks a key the organization already holds and withdraws it", async () => {
    mocks.catalog.mockResolvedValue(catalog);
    mocks.providerKeys.mockResolvedValue({ canManage: true, events: [], keys: [] });
    mocks.personalList.mockResolvedValue([
      {
        provider: "openrouter",
        keyHint: "7f2a",
        keyType: "authorization",
        configured: true,
        enabled: true,
        metadata: {},
      },
    ]);
    mocks.personalShares.mockResolvedValue([
      { companyId: "org-1", companyName: "Omni Aura", companySlug: "omniaura" },
    ]);
    mocks.unshare.mockResolvedValue(undefined);
    wrap(() => (
      <OrgProviderKeysPanel companyId="org-1" companyName="Omni Aura" allowPersonalShare />
    ));
    fireEvent.click(await screen.findByTestId("share-personal-key"));
    expect(await screen.findByText("already shared with Omni Aura")).toBeTruthy();
    expect(screen.queryByText("Share a copy")).toBeNull();
    fireEvent.click(screen.getByText("Withdraw"));
    await waitFor(() => expect(mocks.unshare).toHaveBeenCalledWith("openrouter", "org-1"));
  });

  it("keeps personal-key sharing out of the admin console's view of an org", async () => {
    mocks.catalog.mockResolvedValue(catalog);
    mocks.providerKeys.mockResolvedValue({ canManage: true, events: [], keys: [] });
    wrap(() => <OrgProviderKeysPanel companyId="org-1" companyName="Omni Aura" />);
    expect(await screen.findByText("Add key")).toBeTruthy();
    expect(screen.queryByTestId("share-personal-key")).toBeNull();
    expect(mocks.personalList).not.toHaveBeenCalled();
  });

  it("hides management controls from members", async () => {
    mocks.catalog.mockResolvedValue(catalog);
    mocks.providerKeys.mockResolvedValue({ canManage: false, events: [], keys: [] });
    wrap(() => <OrgProviderKeysPanel companyId="org-1" companyName="Omni Aura" />);
    expect(await screen.findByText("No organization keys yet")).toBeTruthy();
    expect(screen.queryByText("Add key")).toBeNull();
  });

  it("lets the host gate management even when the backend would allow it", async () => {
    mocks.catalog.mockResolvedValue(catalog);
    mocks.providerKeys.mockResolvedValue({ canManage: true, events: [], keys: [] });
    wrap(() => (
      <OrgProviderKeysPanel companyId="org-1" companyName="Omni Aura" canManage={false} />
    ));
    expect(await screen.findByText("No organization keys yet")).toBeTruthy();
    expect(screen.queryByText("Add key")).toBeNull();
  });
});

describe("PersonalProviderKeysPanel", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("shares a personal key with a managed organization", async () => {
    mocks.catalog.mockResolvedValue(catalog);
    mocks.personalList.mockResolvedValue([
      {
        provider: "openrouter",
        keyHint: "7f2a",
        keyType: "authorization",
        configured: true,
        enabled: true,
        metadata: {},
      },
    ]);
    mocks.personalShares.mockResolvedValue([]);
    mocks.share.mockResolvedValue({ ok: true });
    wrap(() => (
      <PersonalProviderKeysPanel
        companies={[
          {
            id: "org-1",
            slug: "omniaura",
            name: "Omni Aura",
            description: "",
            createdAt: "",
            kind: "company",
            mainKgID: "",
            role: "owner",
            toolApprovalExpiryMinutes: 0,
          },
          {
            id: "org-2",
            slug: "other",
            name: "Other",
            description: "",
            createdAt: "",
            kind: "company",
            mainKgID: "",
            role: "member",
            toolApprovalExpiryMinutes: 0,
          },
        ]}
      />
    ));
    fireEvent.click(await screen.findByText("Share with organization"));
    expect(await screen.findByText("Omni Aura")).toBeTruthy();
    expect(screen.queryByText("Other")).toBeNull();
    fireEvent.click(screen.getByText("Share a copy"));
    await waitFor(() => expect(mocks.share).toHaveBeenCalledWith("openrouter", "org-1"));
  });
});

describe("credits panels", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("shows the balance and warns when the organization has no credits", async () => {
    mocks.credits.mockResolvedValue({
      balanceTokens: 0,
      balanceMillicents: 0,
      allowances: [],
      purchases: [],
      canManage: true,
    });
    wrap(() => <OrgCreditsPanel companyId="org-1" companyName="Omni Aura" isOwner />);
    expect(await screen.findByText("The organization has no credits")).toBeTruthy();
    expect(screen.getByText("Transfer from my balance")).toBeTruthy();
  });

  it("shows the owner's wallet and keeps purchase history after consolidation", async () => {
    mocks.credits.mockResolvedValue({
      balanceTokens: 0,
      balanceMillicents: 0,
      allowances: [],
      purchases: [
        {
          id: 1,
          paymentId: "pi_previous_org_purchase",
          source: "purchase",
          createdByUid: "uid-owner",
          cents: 2500,
          tokens: 25_000_000_000,
          createdAt: "2026-11-01T00:00:00Z",
        },
      ],
      canManage: true,
      ownerWalletOnly: true,
    });
    wrap(() => <OrgCreditsPanel companyId="org-1" companyName="Omni Aura" isOwner />);
    expect(await screen.findByText("Owner’s Pro wallet")).toBeTruthy();
    expect(screen.getByText("Purchase history")).toBeTruthy();
    expect(screen.queryByText("The organization has no credits")).toBeNull();
    expect(screen.queryByText("Continue to checkout")).toBeNull();
    expect(screen.queryByText("Transfer from my balance")).toBeNull();
  });

  it("sends Stripe back to the hosting page and respects the host's manage gate", async () => {
    mocks.credits.mockResolvedValue({
      balanceTokens: 5,
      balanceMillicents: 0,
      allowances: [],
      purchases: [],
      canManage: true,
    });
    mocks.checkout.mockResolvedValue({ url: "" });
    wrap(() => (
      <OrgCreditsPanel
        companyId="org-1"
        companyName="Omni Aura"
        isOwner={false}
        returnPath="/orgs/org-1/billing"
      />
    ));
    fireEvent.click(await screen.findByText("Continue to checkout"));
    await waitFor(() =>
      expect(mocks.checkout).toHaveBeenCalledWith("org-1", {
        usd: 25,
        successUrl: `${window.location.origin}/orgs/org-1/billing?purchased=1`,
        cancelUrl: `${window.location.origin}/orgs/org-1/billing`,
      }),
    );
    expect(screen.queryByText("Transfer from my balance")).toBeNull();
    cleanup();

    wrap(() => (
      <OrgCreditsPanel companyId="org-1" companyName="Omni Aura" isOwner canManage={false} />
    ));
    expect(await screen.findByText("Organization balance")).toBeTruthy();
    expect(screen.queryByText("Continue to checkout")).toBeNull();
    expect(screen.queryByText("Transfer from my balance")).toBeNull();
  });

  it("renders allowances read-only when the host says the viewer cannot manage", async () => {
    mocks.credits.mockResolvedValue({
      balanceTokens: 5,
      balanceMillicents: 0,
      allowances: [
        {
          memberUid: "uid-sam",
          period: "monthly",
          limitTokens: 5_000_000_000,
          usedTokens: 412_000_000,
          windowStart: "",
          enabled: true,
          grantedByUid: "uid-pat",
        },
      ],
      purchases: [],
      canManage: true,
    });
    mocks.members.mockResolvedValue([
      {
        id: "m2",
        userUid: "uid-sam",
        email: "sam@x.io",
        name: "Sam",
        handle: "sam",
        role: "member",
        status: "active",
        createdAt: "",
      },
    ]);
    wrap(() => <OrgAllowancesPanel companyId="org-1" canManage={false} />);
    expect(await screen.findByText("Sam")).toBeTruthy();
    expect(screen.queryByLabelText("Allowance for sam@x.io")).toBeNull();
    const limit = screen.getByText("$5.00");
    expect(limit.closest(".credit-amount")?.getAttribute("title")).toBe(
      "5,000,000,000 credits · 1B credits = $1.00",
    );
    expect(screen.getByText("5B credits")).toBeTruthy();
    expect(screen.getByText("412M credits used")).toBeTruthy();
    expect(screen.queryByText("Reset")).toBeNull();
  });

  it("saves a member allowance and marks managers as always allowed", async () => {
    mocks.credits.mockResolvedValue({
      balanceTokens: 5,
      balanceMillicents: 0,
      allowances: [],
      purchases: [],
      canManage: true,
    });
    mocks.members.mockResolvedValue([
      {
        id: "m1",
        userUid: "uid-pat",
        email: "pat@x.io",
        name: "Pat",
        handle: "pat",
        role: "owner",
        status: "active",
        createdAt: "",
      },
      {
        id: "m2",
        userUid: "uid-sam",
        email: "sam@x.io",
        name: "Sam",
        handle: "sam",
        role: "member",
        status: "active",
        createdAt: "",
      },
    ]);
    mocks.setAllowance.mockResolvedValue({});
    wrap(() => <OrgAllowancesPanel companyId="org-1" />);
    expect(await screen.findByText("Sam")).toBeTruthy();
    expect(screen.getByText("always")).toBeTruthy();
    // Typed in USD, sent to the API in credits.
    fireEvent.input(screen.getByLabelText("Allowance for sam@x.io"), { target: { value: "5" } });
    expect(screen.getByText("≈ 5B credits")).toBeTruthy();
    const toggle = screen.getByLabelText("Off", { selector: "input" }) as HTMLInputElement;
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(mocks.setAllowance).toHaveBeenCalledWith("org-1", "uid-sam", {
        period: "monthly",
        limitTokens: 5_000_000_000,
        enabled: true,
      }),
    );
  });

  it("keeps an edited allowance row mounted through a real query reset and fresh rows", async () => {
    const member = {
      id: "m2",
      userUid: "uid-sam",
      email: "sam@x.io",
      name: "Sam",
      handle: "sam",
      role: "member",
      status: "active",
      createdAt: "",
    };
    mocks.credits.mockResolvedValue({
      balanceTokens: 5,
      balanceMillicents: 0,
      allowances: [],
      purchases: [],
      canManage: true,
    });
    let resolveMembers!: (rows: (typeof member)[]) => void;
    mocks.members
      .mockResolvedValueOnce([member])
      .mockImplementationOnce(() => new Promise((resolve) => (resolveMembers = resolve)));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(() => (
      <QueryClientProvider client={client}>
        <OrgAllowancesPanel companyId="org-1" />
      </QueryClientProvider>
    ));
    const input = (await screen.findByLabelText("Allowance for sam@x.io")) as HTMLInputElement;
    fireEvent.input(input, { target: { value: "7" } });
    input.focus();
    const reset = client.resetQueries({ queryKey: ["companies", "org-1", "members"] });
    await waitFor(() => expect(mocks.members).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("Allowance for sam@x.io")).toBe(input);
    expect(input.value).toBe("7");
    expect(document.activeElement).toBe(input);
    resolveMembers([{ ...member, name: "Sam Updated" }]);
    await reset;
    expect(await screen.findByText("Sam Updated")).toBeTruthy();
    expect(screen.getByLabelText("Allowance for sam@x.io")).toBe(input);
    expect(input.value).toBe("7");
  });

  it("labels BYOK usage as not billed by Ditto", async () => {
    const rows = [
      {
        bucket: "ditto",
        calls: 10,
        dittoTokens: 900,
        listPriceTokens: 950,
        byokListPriceTokens: 0,
        promptTokens: 1,
        completionTokens: 1,
      },
      {
        bucket: "byok",
        calls: 4,
        dittoTokens: 0,
        listPriceTokens: 300,
        byokListPriceTokens: 300,
        promptTokens: 1,
        completionTokens: 1,
      },
    ];
    mocks.usage.mockResolvedValue({ rows, from: "", to: "" });
    wrap(() => <OrgUsagePanel companyId="org-1" />);
    fireEvent.click(await screen.findByText("By billing leg"));
    await waitFor(() => expect(mocks.usage).toHaveBeenCalledWith("org-1", "leg"));
    expect((await screen.findAllByText("not billed by Ditto")).length).toBeGreaterThan(0);
  });
});
