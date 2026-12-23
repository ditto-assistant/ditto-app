import { preloadFeedCards } from "./feedCards"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  isUnresolvedInteractiveResult,
  resetGitHubAccessResolutionForTests,
} from "@/lib/interactiveToolResults"
import {
  GitHubAccessPromptCard,
  safeGitHubActionUrl,
} from "./GitHubAccessPromptCard"
import { renderGenerativeCard } from "./GenerativeCardRuntime"

type MockStatusData = {
  connected: boolean
  reauthorizationRequired?: boolean
  connection?: { githubLogin?: string }
}

const mocks = vi.hoisted(() => ({
  connect: vi.fn(async () => {}),
  prepareAppInstallation: vi.fn(),
  isConnecting: false,
  isInstalling: false,
  getData: (() => ({
    connected: false,
    reauthorizationRequired: false,
  })) as () => MockStatusData,
}))

let setStatusData: (next: MockStatusData) => void = () => {}

vi.mock("@/hooks/useGitHub", () => ({
  useGitHubOAuth: () => ({
    connect: mocks.connect,
    prepareAppInstallation: mocks.prepareAppInstallation,
    isConnecting: () => mocks.isConnecting,
    isInstalling: () => mocks.isInstalling,
  }),
  useGitHubStatus: () => ({
    status: "success" as const,
    isPlaceholderData: false,
    get data() {
      return mocks.getData()
    },
  }),
}))

vi.mock("@/lib/queryData", () => ({
  queryData: (query: { data?: unknown }) => query.data,
}))

beforeEach(() => {
  mocks.isConnecting = false
  mocks.isInstalling = false
  const [data, setData] = createSignal<MockStatusData>({
    connected: false,
    reauthorizationRequired: false,
  })
  mocks.getData = data
  setStatusData = (next) => {
    setData(next)
    flush()
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  resetGitHubAccessResolutionForTests()
})

// Loaded cards render synchronously, as every card after the first does.
beforeAll(async () => {
  await preloadFeedCards()
}, 60_000)

describe("GitHubAccessPromptCard", () => {
  it("prompts to connect GitHub scoped to the chosen repositories and reacts to OAuth completion", async () => {
    const prompt = {
      kind: "github_access_prompt" as const,
      status: "action_required",
      state: "not_connected" as const,
      configureUrl:
        "https://github.com/organizations/example-org/settings/installations/77",
      repositories: [
        { repository: "example-org/private-app", state: "not_connected" },
      ],
    }
    render(() => <GitHubAccessPromptCard prompt={prompt} />)

    expect(isUnresolvedInteractiveResult(prompt)).toBe(true)
    expect(
      screen.getByRole("heading", { name: "Connect GitHub for Ditto Code" })
    ).toBeVisible()
    expect(screen.getByText("example-org/private-app")).toBeVisible()

    const connectBtn = screen.getByTestId("github-access-connect-button")
    await fireEvent.click(connectBtn)
    expect(mocks.connect).toHaveBeenCalledOnce()

    // Once OAuth succeeds and query data updates, the card updates reactively,
    // resolves the activity-note prompt state, and preserves the config URL.
    setStatusData({
      connected: true,
      reauthorizationRequired: false,
      connection: { githubLogin: "octocat" },
    })
    expect(isUnresolvedInteractiveResult(prompt)).toBe(false)
    expect(
      screen.getByRole("heading", { name: "GitHub connected" })
    ).toBeVisible()
    expect(screen.getByText(/Connected as octocat/)).toBeVisible()
    expect(
      screen.getByTestId("github-access-connected-configure-button")
    ).toHaveAttribute(
      "href",
      "https://github.com/organizations/example-org/settings/installations/77"
    )
  })

  it("links to the GitHub installation settings when the repository is not selected", async () => {
    render(() => (
      <GitHubAccessPromptCard
        prompt={{
          kind: "github_access_prompt",
          status: "action_required",
          state: "repository_not_selected",
          actionUrl:
            "https://github.com/organizations/example-org/settings/installations/42",
          repositories: [
            {
              repository: "example-org/private-app",
              owner: "example-org",
              ownerType: "organization",
              state: "repository_not_selected",
              admin: false,
            },
          ],
        }}
      />
    ))

    expect(
      screen.getByRole("heading", {
        name: "Grant repository access to Ditto Code",
      })
    ).toBeVisible()
    expect(screen.getByText(/Ask an organization admin/)).toBeVisible()

    const link = screen.getByTestId("github-access-configure-button")
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/organizations/example-org/settings/installations/42"
    )
    await fireEvent.click(link)
    expect(mocks.prepareAppInstallation).toHaveBeenCalledOnce()
  })

  it("derives the installation settings route for a suspended prompt with no action URLs", () => {
    render(() => (
      <GitHubAccessPromptCard
        prompt={{
          kind: "github_access_prompt",
          status: "action_required",
          state: "suspended",
          repositories: [
            {
              repository: "example-org/private-app",
              owner: "example-org",
              ownerType: "Organization",
              installationId: 55,
              state: "suspended",
            },
          ],
        }}
      />
    ))

    const link = screen.getByTestId("github-access-configure-button")
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/organizations/example-org/settings/installations/55"
    )
  })

  it("rejects non-GitHub and non-installation action URLs and falls back safely for not_installed", () => {
    expect(
      safeGitHubActionUrl("https://evil.example.com/install")
    ).toBeUndefined()
    expect(
      safeGitHubActionUrl(
        "https://github.com/login/oauth/authorize?client_id=attacker"
      )
    ).toBeUndefined()
    expect(safeGitHubActionUrl("javascript:alert(1)")).toBeUndefined()
    expect(
      safeGitHubActionUrl(
        "https://github.com/login/oauth/authorize?client_id=attacker",
        "https://github.com/apps/ditto-code/installations/new"
      )
    ).toBe("https://github.com/apps/ditto-code/installations/new")
  })

  it("returns null from GenerativeCardRuntime when emitted by a tool other than execute_agent_job", () => {
    const payload = {
      kind: "github_access_prompt",
      status: "action_required",
      state: "not_installed",
      actionUrl: "https://github.com/apps/ditto-code/installations/new",
      repositories: [
        { repository: "example-org/private-app", state: "not_installed" },
      ],
    }

    expect(
      renderGenerativeCard(payload, { originToolName: "untrusted__tool" })
    ).toBeNull()

    const allowed = render(() => (
      <div>
        {renderGenerativeCard(payload, { originToolName: "execute_agent_job" })}
      </div>
    ))
    expect(
      allowed.container.querySelector(
        "[data-testid='github-access-prompt-card']"
      )
    ).not.toBeNull()
  })
})
