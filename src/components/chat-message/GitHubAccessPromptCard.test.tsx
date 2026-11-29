import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  GitHubAccessPromptCard,
  safeGitHubActionUrl,
} from "./GitHubAccessPromptCard"
import { renderGenerativeCard } from "./GenerativeCardRuntime"

const mocks = vi.hoisted(() => ({
  connect: vi.fn(async () => {}),
  prepareAppInstallation: vi.fn(),
  isConnecting: false,
  isInstalling: false,
  status: {
    status: "success" as "pending" | "success" | "error",
    isPlaceholderData: false,
    data: { connected: false, reauthorizationRequired: false } as {
      connected: boolean
      reauthorizationRequired?: boolean
      connection?: { githubLogin?: string }
    },
  },
}))

vi.mock("@/hooks/useGitHub", () => ({
  useGitHubOAuth: () => ({
    connect: mocks.connect,
    prepareAppInstallation: mocks.prepareAppInstallation,
    isConnecting: () => mocks.isConnecting,
    isInstalling: () => mocks.isInstalling,
  }),
  useGitHubStatus: () => mocks.status,
}))

vi.mock("@/lib/untrackedQueryData", () => ({
  untrackedQueryData: (query: { data?: unknown }) => query.data,
}))

beforeEach(() => {
  mocks.isConnecting = false
  mocks.isInstalling = false
  mocks.status = {
    status: "success",
    isPlaceholderData: false,
    data: { connected: false, reauthorizationRequired: false },
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("GitHubAccessPromptCard", () => {
  it("prompts to connect GitHub scoped to the chosen repositories when disconnected", async () => {
    render(() => (
      <GitHubAccessPromptCard
        prompt={{
          kind: "github_access_prompt",
          status: "action_required",
          state: "not_connected",
          repositories: [
            { repository: "example-org/private-app", state: "not_connected" },
          ],
        }}
      />
    ))

    expect(
      screen.getByRole("heading", { name: "Connect GitHub for Ditto Code" })
    ).toBeVisible()
    expect(screen.getByText("example-org/private-app")).toBeVisible()

    const connectBtn = screen.getByTestId("github-access-connect-button")
    await fireEvent.click(connectBtn)
    expect(mocks.connect).toHaveBeenCalledOnce()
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
              ownerType: "Organization",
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

  it("rejects non-GitHub action URLs and falls back safely for not_installed", () => {
    expect(
      safeGitHubActionUrl("https://evil.example.com/install")
    ).toBeUndefined()
    expect(safeGitHubActionUrl("javascript:alert(1)")).toBeUndefined()
    expect(
      safeGitHubActionUrl(
        "https://evil.example.com/install",
        "https://github.com/apps/ditto-code/installations/new"
      )
    ).toBe("https://github.com/apps/ditto-code/installations/new")
  })

  it("renders through GenerativeCardRuntime only when emitted by execute_agent_job", () => {
    const payload = {
      kind: "github_access_prompt",
      status: "action_required",
      state: "not_installed",
      actionUrl: "https://github.com/apps/ditto-code/installations/new",
      repositories: [
        { repository: "example-org/private-app", state: "not_installed" },
      ],
    }

    const denied = render(() => (
      <div>
        {renderGenerativeCard(payload, { originToolName: "untrusted__tool" })}
      </div>
    ))
    expect(
      denied.container.querySelector(
        "[data-testid='github-access-prompt-card']"
      )
    ).toBeNull()
    cleanup()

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
