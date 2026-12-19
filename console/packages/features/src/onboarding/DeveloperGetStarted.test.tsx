/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  normalizeOnboardingProfile,
  type OnboardingProfile,
  type OnboardingProfilePatch,
} from "@heyditto/api-client";
import { Toaster } from "@heyditto/console-ui";
import { DeveloperGetStartedPage, DeveloperHomePage } from "./DeveloperGetStarted";

const mocks = vi.hoisted(() => ({
  profile: { get: vi.fn(), patch: vi.fn() },
  endpoints: vi.fn(),
  agents: vi.fn(),
  keys: vi.fn(),
  overview: vi.fn(),
  githubStatus: vi.fn(),
  installation: vi.fn(),
  repositories: vi.fn(),
  companyId: (): string => "",
}));
vi.mock("@heyditto/api-client", async (original) => {
  const actual = await original<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    onboardingProfileAPI: mocks.profile,
    inferenceAPI: { ...actual.inferenceAPI, list: mocks.endpoints },
    agentAccountAPI: { ...actual.agentAccountAPI, list: mocks.agents },
    mcpKeyAPI: { ...actual.mcpKeyAPI, list: mocks.keys },
    developerAPI: { overview: mocks.overview },
    reviewAPI: {
      ...actual.reviewAPI,
      githubStatus: mocks.githubStatus,
      installation: mocks.installation,
      repositories: mocks.repositories,
    },
  };
});
vi.mock("@heyditto/console-core", async (original) => {
  const actual = await original<typeof import("@heyditto/console-core")>();
  return {
    ...actual,
    getAPIBase: () => "https://api.heyditto.ai",
    getDittoAppURL: () => "https://app.heyditto.ai",
    useAuth: () => ({ user: () => ({ userID: "user-a" }) }),
    useWorkspace: () => ({
      companyId: mocks.companyId,
      activeCompany: () => null,
      canManage: () => true,
    }),
  };
});
vi.mock("../overview/DeveloperOverview", () => ({
  DeveloperOverviewPage: () => <div data-testid="developer-impact" />,
}));

const offer = {
  signupGrant: 1_000_000_000,
  cap: 5_000_000_000,
  earned: 0,
  eligible: true,
  eligibleUntil: "2026-10-11T00:00:00Z",
  rewards: [],
  catalog: [
    { group: "github", amount: 2_000_000_000 },
    { group: "default", amount: 1_000_000_000 },
  ],
};

let stored: OnboardingProfile;
const endpoint = (id: string, companyId = "") => ({
  id,
  companyId,
  slug: `ep-${id}`,
  name: `Endpoint ${id}`,
});

/** Expands the GitHub step: earlier open steps come first. */
async function openGitHubStep() {
  const head = await waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>('[data-step="github"] > button');
    expect(found).toBeTruthy();
    return found!;
  });
  if (head.getAttribute("aria-expanded") !== "true") fireEvent.click(head);
}

/** A server that applies patches the way the backend does (first touch wins, steps merge). */
function serve(initial: Partial<OnboardingProfile> = {}) {
  stored = { ...normalizeOnboardingProfile({ exists: false }), credits: offer, ...initial };
  mocks.profile.get.mockImplementation(async () => structuredClone(stored));
  mocks.profile.patch.mockImplementation(async (patch: OnboardingProfilePatch) => {
    stored = {
      ...stored,
      exists: true,
      role: patch.role ?? stored.role,
      acquisition:
        patch.acquisition && !Object.keys(stored.acquisition).length
          ? patch.acquisition
          : stored.acquisition,
      steps: { ...stored.steps, ...patch.steps },
      completedAt: patch.completed ? "2026-09-27T12:00:00Z" : stored.completedAt,
      dismissedAt: patch.dismissed ? "2026-09-27T12:00:00Z" : stored.dismissedAt,
    };
    return structuredClone(stored);
  });
}

function mount(ui: () => ReturnType<typeof DeveloperGetStartedPage>) {
  return render(() => (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui()}
      <Toaster />
    </QueryClientProvider>
  ));
}

describe("developer get started", () => {
  beforeEach(() => {
    mocks.companyId = () => "";
    mocks.endpoints.mockResolvedValue({
      baseUrl: "https://api.heyditto.ai/v1",
      endpoints: [],
      limit: 5,
      used: 0,
    });
    mocks.agents.mockResolvedValue([]);
    mocks.keys.mockResolvedValue([]);
    mocks.overview.mockResolvedValue({ requests: 0 });
    mocks.githubStatus.mockResolvedValue({ connected: false });
    mocks.installation.mockResolvedValue({ installed: false });
    mocks.repositories.mockResolvedValue({ repos: [] });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("records the developer first touch once and defaults the role", async () => {
    serve();
    mount(() => (
      <DeveloperGetStartedPage onExit={() => {}} search="?utm_source=hn&scenario=x&email=a@b.c" />
    ));
    await screen.findByTestId("get-started-role");
    await waitFor(() => expect(mocks.profile.patch).toHaveBeenCalledOnce());
    expect(mocks.profile.patch).toHaveBeenCalledWith({
      acquisition: { audience: "developers", utm_source: "hn", referrer: "developer.heyditto.ai" },
      role: "developer",
    });
    expect(await screen.findByText("Developer")).toBeTruthy();
    // The meter and the GitHub reward come from the server's offer, not constants.
    expect(screen.getByText("1B of 5B free tokens")).toBeTruthy();
    expect(screen.getByText("+2B tokens")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.profile.patch).toHaveBeenCalledOnce();
  });

  it("leaves an earlier first touch and role alone", async () => {
    serve({ exists: true, role: "design", acquisition: { template: "google-docs-notion" } });
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    await screen.findByText("Design");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.profile.patch).not.toHaveBeenCalled();
  });

  it("records steps it can see done so the app does not ask again", async () => {
    serve({ exists: true, role: "developer", acquisition: { referrer: "developer.heyditto.ai" } });
    mocks.endpoints.mockResolvedValue({
      baseUrl: "https://api.heyditto.ai/v1",
      endpoints: [endpoint("org", "company-1"), endpoint("mine")],
      limit: 5,
      used: 2,
    });
    mocks.overview.mockResolvedValue({ requests: 3 });
    mocks.agents.mockResolvedValue([{ id: "a1", status: "active" }]);
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    await waitFor(() =>
      expect(stored.steps).toMatchObject({
        router: "completed",
        "first-request": "completed",
        agent: "completed",
      }),
    );
    // The org endpoint is not the personal one the snippets point at.
    expect(mocks.overview).toHaveBeenCalledWith(30, "");
    await waitFor(() =>
      expect(document.querySelector('[data-step="github"]')?.getAttribute("data-state")).toBe(
        "open",
      ),
    );
    // Connecting happens here, not in a detour through the app.
    expect(screen.getByTestId("get-started-github").tagName).toBe("BUTTON");
  });

  it("marks GitHub done from the live installation, with no reward on the profile", async () => {
    // Connected before rewards existed: the profile carries no github reward.
    serve({ exists: true, role: "developer", acquisition: { referrer: "x" } });
    mocks.githubStatus.mockResolvedValue({ connected: true, connection: { githubLogin: "pat" } });
    mocks.installation.mockResolvedValue({
      installed: true,
      installationId: 7,
      accountLogin: "pat",
    });
    mocks.repositories.mockResolvedValue({ repos: [{ fullName: "pat/api" }] });
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    await waitFor(() =>
      expect(document.querySelector('[data-step="github"]')?.getAttribute("data-state")).toBe(
        "done",
      ),
    );
    expect(mocks.githubStatus).toHaveBeenCalledWith("user-a");
    await waitFor(() => expect(stored.steps).toMatchObject({ github: "completed" }));
  });

  it("keeps GitHub open with an install action until Ditto Code is installed", async () => {
    serve({ exists: true, role: "developer", acquisition: { referrer: "x" } });
    mocks.githubStatus.mockResolvedValue({ connected: true, connection: { githubLogin: "pat" } });
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    await openGitHubStep();
    const step = await waitFor(() => {
      const found = document.querySelector('[data-testid="get-started-github-step"]');
      expect(found?.getAttribute("data-access")).toBe("install");
      return found!;
    });
    expect(step.textContent).toContain("connected as @pat");
    expect(screen.getByTestId("get-started-install")).toBeTruthy();
    expect(document.querySelector('[data-step="github"]')?.getAttribute("data-state")).toBe("open");
    // Repositories are not even asked for before an installation exists.
    expect(mocks.repositories).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stored.steps.github).toBeUndefined();
  });

  it("asks for repositories when the installation can read none", async () => {
    serve({ exists: true, role: "developer", acquisition: { referrer: "x" } });
    mocks.githubStatus.mockResolvedValue({ connected: true });
    mocks.installation.mockResolvedValue({
      installed: true,
      installationId: 7,
      accountLogin: "acme",
    });
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    await openGitHubStep();
    await screen.findByTestId("get-started-choose-repos");
    expect(screen.getByTestId("get-started-github-step").textContent).toContain(
      "installed on @acme",
    );
    expect(document.querySelector('[data-step="github"]')?.getAttribute("data-state")).toBe("open");
  });

  it("does not trust a recorded completion while GitHub says installation is missing", async () => {
    serve({
      exists: true,
      role: "developer",
      acquisition: { referrer: "x" },
      steps: { github: "completed" },
    });
    mocks.githubStatus.mockResolvedValue({ connected: true });
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    await waitFor(() =>
      expect(document.querySelector('[data-step="github"]')?.getAttribute("data-state")).toBe(
        "open",
      ),
    );
  });

  it("does not complete GitHub when the installation check fails, even with a reward", async () => {
    serve({
      exists: true,
      role: "developer",
      acquisition: { referrer: "x" },
      credits: { ...offer, rewards: [{ group: "github", amount: 1 }] } as never,
    });
    mocks.githubStatus.mockResolvedValue({ connected: true });
    mocks.installation.mockRejectedValue(Object.assign(new Error("GitHub down"), { status: 503 }));
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    await openGitHubStep();
    await waitFor(
      () =>
        expect(
          document
            .querySelector('[data-testid="get-started-github-step"]')
            ?.getAttribute("data-access"),
        ).toBe("error"),
      { timeout: 5000 },
    );
    expect(document.querySelector('[data-step="github"]')?.getAttribute("data-state")).toBe("open");
    expect(screen.getByTestId("get-started-check-github")).toBeTruthy();
    expect(stored.steps.github).toBeUndefined();
  });

  it("offers reconnecting when GitHub revoked the grant", async () => {
    serve({ exists: true, role: "developer", acquisition: { referrer: "x" } });
    mocks.githubStatus.mockResolvedValue({ connected: false, reauthorizationRequired: true });
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    await openGitHubStep();
    expect((await screen.findByTestId("get-started-github")).textContent).toContain(
      "Reconnect GitHub",
    );
    expect(mocks.installation).not.toHaveBeenCalled();
  });

  it("shows the MCP commands for the current API", async () => {
    serve({ exists: true, role: "developer", acquisition: { referrer: "x" } });
    mocks.endpoints.mockResolvedValue({
      baseUrl: "https://api.heyditto.ai/v1",
      endpoints: [endpoint("mine")],
      limit: 5,
      used: 1,
    });
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    fireEvent.click(await screen.findByTestId("get-started-skip-first-request"));
    expect(
      await screen.findByText("claude mcp add --transport http ditto https://api.heyditto.ai/mcp"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Codex" }));
    expect(screen.getByText("codex mcp add ditto --url https://api.heyditto.ai/mcp")).toBeTruthy();
    await waitFor(() => expect(stored.steps["first-request"]).toBe("skipped"));
  });

  it("changes the role in one tap and records it as answered", async () => {
    serve({ exists: true, role: "developer", acquisition: { referrer: "x" } });
    mount(() => <DeveloperGetStartedPage onExit={() => {}} search="" />);
    fireEvent.click(await screen.findByTestId("get-started-change-role"));
    fireEvent.click(screen.getByRole("radio", { name: "Founder or owner" }));
    await waitFor(() =>
      expect(mocks.profile.patch).toHaveBeenCalledWith({
        role: "founder",
        roleDetail: "",
        steps: { role: "completed" },
      }),
    );
    expect(await screen.findByText("Founder or owner")).toBeTruthy();
  });

  it("finishing completes the shared profile; skipping dismisses it", async () => {
    serve({ exists: true, role: "developer", acquisition: { referrer: "x" } });
    const onExit = vi.fn();
    mount(() => <DeveloperGetStartedPage onExit={onExit} search="" />);
    fireEvent.click(await screen.findByTestId("get-started-finish"));
    await waitFor(() => expect(onExit).toHaveBeenCalledOnce());
    expect(mocks.profile.patch).toHaveBeenCalledWith({
      completed: true,
      steps: { role: "completed" },
    });
    expect(stored.completedAt).toBeTruthy();
    cleanup();

    serve({ exists: true, role: "developer", acquisition: { referrer: "x" } });
    const onSkip = vi.fn();
    mount(() => <DeveloperGetStartedPage onExit={onSkip} search="" />);
    fireEvent.click(await screen.findByTestId("get-started-dismiss"));
    await waitFor(() => expect(onSkip).toHaveBeenCalledOnce());
    expect(mocks.profile.patch).toHaveBeenLastCalledWith({ dismissed: true });
  });

  it("stays on setup and says so when saving fails", async () => {
    serve({ exists: true, role: "developer", acquisition: { referrer: "x" } });
    const onExit = vi.fn();
    mount(() => <DeveloperGetStartedPage onExit={onExit} search="" />);
    mocks.profile.patch.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(await screen.findByTestId("get-started-dismiss"));
    await screen.findByText("offline");
    expect(onExit).not.toHaveBeenCalled();
  });
});

describe("developer home", () => {
  beforeEach(() => {
    mocks.companyId = () => "";
    mocks.agents.mockResolvedValue([]);
    mocks.keys.mockResolvedValue([]);
    mocks.overview.mockResolvedValue({ requests: 0 });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  const noEndpoints = { baseUrl: "", endpoints: [], limit: 5, used: 0 };

  it("opens on setup for a new personal account", async () => {
    serve();
    mocks.endpoints.mockResolvedValue(noEndpoints);
    mount(() => <DeveloperHomePage />);
    expect(await screen.findByTestId("developer-get-started")).toBeTruthy();
  });

  it("goes straight to the overview once setup is finished, or the account has endpoints", async () => {
    serve({ exists: true, dismissedAt: "2026-09-27T00:00:00Z" });
    mocks.endpoints.mockResolvedValue(noEndpoints);
    mount(() => <DeveloperHomePage />);
    expect(await screen.findByTestId("developer-impact")).toBeTruthy();
    cleanup();

    serve();
    mocks.endpoints.mockResolvedValue({ ...noEndpoints, endpoints: [endpoint("mine")] });
    mount(() => <DeveloperHomePage />);
    expect(await screen.findByTestId("developer-impact")).toBeTruthy();
    expect(mocks.profile.patch).not.toHaveBeenCalled();
  });

  it("never blocks the overview on a backend without the profile route", async () => {
    mocks.profile.get.mockRejectedValue(Object.assign(new Error("not found"), { status: 404 }));
    mocks.endpoints.mockResolvedValue(noEndpoints);
    mount(() => <DeveloperHomePage />);
    expect(await screen.findByTestId("developer-impact")).toBeTruthy();
  });

  it("does not ask an organization workspace to onboard", async () => {
    serve();
    mocks.companyId = () => "company-1";
    mocks.endpoints.mockResolvedValue(noEndpoints);
    mount(() => <DeveloperHomePage />);
    expect(await screen.findByTestId("developer-impact")).toBeTruthy();
    expect(mocks.profile.get).not.toHaveBeenCalled();
  });
});
