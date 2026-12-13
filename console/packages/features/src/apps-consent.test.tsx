/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppEndpoint, AppResponse, InferenceEndpoint } from "@heyditto/api-client";
import { normalizeEndpoint } from "@heyditto/api-client";
import { Toaster } from "@heyditto/console-ui";
import { AppConsentRationale, AppEndpointsPanel, ConsentPreview } from "./apps/AppConsentPanels";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  endpoints: vi.fn(),
  attach: vi.fn(),
  billing: vi.fn(),
  detach: vi.fn(),
  profile: vi.fn(),
  list: vi.fn(),
}));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    appAPI: {
      ...actual.appAPI,
      update: mocks.update,
      endpoints: mocks.endpoints,
      attachEndpoint: mocks.attach,
      setEndpointBilling: mocks.billing,
      detachEndpoint: mocks.detach,
      consentProfile: mocks.profile,
    },
    inferenceAPI: { ...actual.inferenceAPI, list: mocks.list },
  };
});

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return { ...actual, useAuth: () => ({ user: () => ({ userID: "uid-pat" }) }) };
});

const app: AppResponse = {
  appID: "dittobench",
  name: "DittoBench",
  slug: "dittobench",
  kind: "app",
  parentAppID: "",
  enabled: true,
  archived: false,
  createdAt: "2026-09-01T00:00:00Z",
  metadata: {
    description: "Miner and validator console",
    landingURL: "https://dittobench.ai",
    appURL: "https://dittobench.ai/app",
    xURL: "",
    youtubeURL: "",
    instagramURL: "",
    linkedinURL: "",
  },
  consentRationale: { "credits:spend": "Runs your miner agent." },
};

function endpoint(over: Partial<InferenceEndpoint> = {}): InferenceEndpoint {
  return normalizeEndpoint({
    id: "00000000-0000-4000-8000-000000000001",
    slug: "screener",
    name: "Screener",
    model: "openai/gpt-5.6-luna",
    status: "active",
    access: { level: "manage", use: true, mint: true, manage: true },
    ...over,
  } as Partial<InferenceEndpoint>);
}

function attached(over: Partial<AppEndpoint> = {}): AppEndpoint {
  return { ...endpoint(), appBilling: "user", ...over };
}

function withClient(ui: () => import("solid-js").JSX.Element) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(() => (
    <QueryClientProvider client={client}>
      <Toaster />
      {ui()}
    </QueryClientProvider>
  ));
}

describe("app consent panels", () => {
  beforeEach(() => {
    mocks.update.mockReset().mockResolvedValue(app);
    mocks.endpoints.mockReset().mockResolvedValue({
      endpoints: [attached()],
      baseUrl: "https://api.test/v1",
      onBehalfOfHeader: "X-Ditto-On-Behalf-Of",
    });
    mocks.attach.mockReset().mockResolvedValue(attached({ appBilling: "sponsor" }));
    mocks.billing.mockReset().mockResolvedValue(attached({ appBilling: "sponsor" }));
    mocks.detach.mockReset().mockResolvedValue(undefined);
    mocks.profile.mockReset().mockResolvedValue({
      appID: app.appID,
      name: app.name,
      iconUrl: "",
      description: app.metadata!.description,
      landingURL: "",
      appURL: "",
      ownerName: "Omni Aura",
      enabled: true,
      rationale: app.consentRationale,
      endpoints: [{ slug: "screener", name: "Screener", model: "m", billing: "sponsor" }],
      callbackOrigins: ["https://dittobench.ai"],
    });
    mocks.list.mockReset().mockResolvedValue({
      baseUrl: "https://api.test/v1",
      endpoints: [
        endpoint(),
        endpoint({ id: "00000000-0000-4000-8000-000000000002", slug: "judge", name: "Judge" }),
        endpoint({
          id: "00000000-0000-4000-8000-000000000003",
          slug: "readonly",
          name: "Read only",
          access: { level: "use", use: true, mint: false, manage: false },
        }),
      ],
      limit: 5,
      used: 3,
    });
  });
  afterEach(() => cleanup());

  it("saves the whole rationale map, trimmed, and refuses over-long copy", async () => {
    const onSaved = vi.fn();
    withClient(() => <AppConsentRationale app={app} canManage onSaved={onSaved} />);
    const spend = screen.getByLabelText(/Spend the user's Ditto credits/) as HTMLTextAreaElement;
    expect(spend.value).toBe("Runs your miner agent.");
    const save = screen.getByRole("button", { name: "Save copy" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.input(spend, { target: { value: "x".repeat(281) } });
    expect(save.disabled).toBe(true);
    expect(screen.getByText(/too long/)).toBeTruthy();
    fireEvent.input(spend, { target: { value: "  Runs your miner agent on Ditto Router.  " } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    const [id, updates] = mocks.update.mock.calls[0]!;
    expect(id).toBe("dittobench");
    expect(updates.consentRationale["credits:spend"]).toBe(
      "Runs your miner agent on Ditto Router.",
    );
    expect(updates.consentRationale.email).toBe("");
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("is read-only without manage rights", () => {
    withClient(() => <AppConsentRationale app={app} canManage={false} onSaved={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Save copy" })).toBeNull();
    const spend = screen.getByLabelText(/Spend the user's Ditto credits/) as HTMLTextAreaElement;
    expect(spend.disabled).toBe(true);
  });

  it("lists attached endpoints, offers only unattached manageable ones, and attaches with billing", async () => {
    withClient(() => <AppEndpointsPanel app={app} companyId="omni" canManage />);
    await screen.findByTestId("app-endpoint-screener");
    expect(screen.getAllByText("User pays").length).toBeGreaterThan(0);
    const select = (await screen.findByLabelText("Endpoint")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(2)); // placeholder + judge
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "Choose an endpoint",
      "Judge · openai/gpt-5.6-luna",
    ]);
    fireEvent.change(select, { target: { value: "00000000-0000-4000-8000-000000000002" } });
    const billing = screen.getByLabelText("Billing") as HTMLSelectElement;
    fireEvent.change(billing, { target: { value: "sponsor" } });
    fireEvent.click(screen.getByRole("button", { name: /Attach/ }));
    await waitFor(() => expect(mocks.attach).toHaveBeenCalledTimes(1));
    expect(mocks.attach).toHaveBeenCalledWith(
      "dittobench",
      "00000000-0000-4000-8000-000000000002",
      "sponsor",
    );
    // The server-side example names the header and the slug as the model.
    expect(screen.getByText(/X-Ditto-On-Behalf-Of/)).toBeTruthy();
    expect(screen.getAllByText(/"model":"screener"/).length).toBe(2);
  });

  it("switches billing per endpoint and hides controls without manage rights", async () => {
    withClient(() => <AppEndpointsPanel app={app} companyId="omni" canManage />);
    await screen.findByTestId("app-endpoint-screener");
    fireEvent.click(screen.getByRole("button", { name: "You pay", pressed: false }));
    await waitFor(() => expect(mocks.billing).toHaveBeenCalledTimes(1));
    expect(mocks.billing).toHaveBeenCalledWith(
      "dittobench",
      "00000000-0000-4000-8000-000000000001",
      "sponsor",
    );
    cleanup();
    withClient(() => <AppEndpointsPanel app={app} companyId="omni" canManage={false} />);
    await screen.findByTestId("app-endpoint-screener");
    expect(screen.queryByLabelText("Endpoint")).toBeNull();
    expect(screen.queryByRole("button", { name: /Detach/ })).toBeNull();
    expect(mocks.list).toHaveBeenCalledTimes(1); // not fetched for viewers
  });

  it("previews the consent screen from the public profile", async () => {
    withClient(() => <ConsentPreview appId="dittobench" />);
    const card = await screen.findByTestId("consent-preview");
    expect(card.textContent).toContain("DittoBench");
    expect(card.textContent).toContain("by Omni Aura");
    expect(card.textContent).toContain("Runs your miner agent.");
    expect(card.textContent).toContain("Default wording");
    expect(card.textContent).toContain("Screener · You pay");
    expect(mocks.profile).toHaveBeenCalledWith("dittobench");
  });
});
