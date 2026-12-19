/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@heyditto/console-ui";
import { OnboardingTemplatesPage } from "./OnboardingTemplatesPage";

const mocks = vi.hoisted(() => ({
  templates: vi.fn(),
  journeys: vi.fn(),
  create: vi.fn(),
  user: () => ({ userID: "user-a" }),
}));
vi.mock("@heyditto/api-client", async (original) => {
  const actual = await original<typeof import("@heyditto/api-client")>();
  return { ...actual, onboardingAPI: mocks };
});
vi.mock("@heyditto/console-core", async (original) => {
  const actual = await original<typeof import("@heyditto/console-core")>();
  return {
    ...actual,
    getDittoAppURL: () => "https://pr-99-app.heyditto.ai",
    useAuth: () => ({ user: mocks.user }),
  };
});

const template = {
  id: "google-docs-notion" as const,
  version: 1,
  name: "Google Docs to Notion",
  agentName: "Docs to Notion assistant",
  description: "Manual transfer when asked.",
  instructions: "Use selected sources.",
  firstPrompt: "Choose sources.",
  requirements: [
    {
      id: "google-docs" as const,
      label: "Connect Google Docs",
      kind: "app_connection" as const,
      provider: "composio" as const,
      toolkitSlug: "googledocs" as const,
      required: true,
    },
    {
      id: "notion" as const,
      label: "Connect Notion",
      kind: "app_connection" as const,
      provider: "composio" as const,
      toolkitSlug: "notion" as const,
      required: true,
    },
  ],
};

function mount() {
  const [identity, setIdentity] = createSignal("user-a");
  mocks.user = () => ({ userID: identity() });
  return {
    setIdentity,
    ...render(() => (
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <OnboardingTemplatesPage />
        <Toaster />
      </QueryClientProvider>
    )),
  };
}
describe("personal onboarding templates", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  it("creates one resumable personal journey and sends connector work to the matching app preview", async () => {
    mocks.templates.mockResolvedValue([template]);
    const createdJourney = {
      id: "journey-1",
      templateId: template.id,
      requirements: template.requirements.map((item) => ({
        ...item,
        status: "unresolved",
        accounts: [],
      })),
    };
    let created = false;
    mocks.journeys.mockImplementation(() => Promise.resolve(created ? [createdJourney] : []));
    mocks.create.mockImplementation(async () => {
      created = true;
      return createdJourney;
    });
    mount();
    await screen.findByText("Google Docs to Notion");
    expect(screen.getByText(/personal context only/i)).toBeTruthy();
    expect(screen.getByText(/does not create continuous/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    const link = await screen.findByRole("link", { name: /continue setup in ditto/i });
    expect(link.getAttribute("href")).toBe(
      "https://pr-99-app.heyditto.ai/onboarding?journey=journey-1",
    );
    expect(screen.getByText(/0 of 2 required apps connected/i)).toBeTruthy();
  });
  it("reuses one valid idempotency key after an uncertain create response", async () => {
    mocks.templates.mockResolvedValue([template]);
    mocks.journeys.mockResolvedValue([]);
    mocks.create.mockRejectedValueOnce(new Error("request interrupted")).mockResolvedValueOnce({
      id: "journey-1",
      templateId: template.id,
      requirements: template.requirements.map((item) => ({
        ...item,
        status: "unresolved",
        accounts: [],
      })),
    });
    mount();
    await screen.findByText("Google Docs to Notion");
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    const keys = mocks.create.mock.calls.map((call) => call[1]);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });
  it("keeps a dismissed journey discoverable as a resume, not a second install", async () => {
    mocks.templates.mockResolvedValue([template]);
    mocks.journeys.mockResolvedValue([
      {
        id: "paused",
        templateId: template.id,
        dismissed: true,
        stage: "setting_up",
        requirements: template.requirements.map((item) => ({
          ...item,
          status: "unresolved",
          accounts: [],
        })),
      },
    ]);
    mount();
    await screen.findByText("Google Docs to Notion");
    expect(screen.queryByRole("button", { name: "Create agent" })).toBeNull();
    expect(screen.getByRole("link", { name: /resume setup in ditto/i }).getAttribute("href")).toBe(
      "https://pr-99-app.heyditto.ai/onboarding?journey=paused",
    );
    expect(screen.getByText(/setup is paused/i)).toBeTruthy();
  });
  it("does not call a completed journey a draft", async () => {
    mocks.templates.mockResolvedValue([template]);
    mocks.journeys.mockResolvedValue([
      {
        id: "complete",
        templateId: template.id,
        dismissed: false,
        stage: "completed",
        requirements: template.requirements.map((item) => ({
          ...item,
          status: "connected",
          accounts: [],
        })),
      },
    ]);
    mount();
    await screen.findByText(/first requested result was recorded/i);
    expect(screen.queryByText(/draft agent needs setup/i)).toBeNull();
  });
  it("masks the prior account journey until the new account response arrives", async () => {
    mocks.templates.mockResolvedValue([template]);
    mocks.journeys.mockImplementation(() =>
      Promise.resolve(
        mocks.user().userID === "user-b"
          ? [
              {
                id: "b",
                templateId: template.id,
                dismissed: false,
                stage: "ready",
                requirements: template.requirements.map((item) => ({
                  ...item,
                  status: "connected",
                  accounts: [],
                })),
              },
            ]
          : [
              {
                id: "a",
                templateId: template.id,
                dismissed: false,
                stage: "setting_up",
                requirements: template.requirements.map((item) => ({
                  ...item,
                  status: "unresolved",
                  accounts: [],
                })),
              },
            ],
      ),
    );
    const view = mount();
    await screen.findByText(/0 of 2 required apps connected/i);
    view.setIdentity("user-b");
    await screen.findByText(/2 of 2 required apps validated/i);
    expect(screen.queryByText(/0 of 2 required apps connected/i)).toBeNull();
  });
  it("does not put a user A create response into user B after an account switch", async () => {
    mocks.templates.mockResolvedValue([template]);
    mocks.journeys.mockResolvedValue([]);
    let resolveCreate: (journey: object) => void = () => undefined;
    mocks.create.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );
    const view = mount();
    await screen.findByText("Google Docs to Notion");
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    view.setIdentity("user-b");
    await screen.findByRole("button", { name: "Create agent" });
    resolveCreate({
      id: "journey-from-a",
      templateId: template.id,
      requirements: template.requirements.map((item) => ({
        ...item,
        status: "connected",
        accounts: [],
      })),
    });
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Preview in Ditto" })).toBeTruthy(),
    );
    expect(screen.queryByRole("link", { name: /continue setup in ditto/i })).toBeNull();
    expect(screen.queryByText(/2 of 2 required apps/i)).toBeNull();
  });
});
