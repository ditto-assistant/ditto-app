import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import AppsTabContent from "./AppsTabContent"

const mocks = vi.hoisted(() => ({
  updateSettings: {
    mutate: vi.fn(),
    isPending: false,
  },
  updateAccount: {
    mutate: vi.fn(),
    isPending: false,
  },
  disconnectAccount: {
    mutate: vi.fn(),
    isPending: false,
  },
  githubTools: true,
  githubReadOnly: false,
  setGitHubTools: vi.fn(),
  setGitHubReadOnly: vi.fn(),
  codeMode: false,
  setCodeMode: vi.fn(),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: vi.fn(),
  }),
}))

vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: () => ({
    isPending: false,
    data: {
      isConnected: false,
      accounts: [],
      gmailEnabled: false,
      calendarEnabled: false,
      docsEnabled: false,
      sheetsEnabled: false,
    },
  }),
  useUpdateGoogleSettings: () => mocks.updateSettings,
  useUpdateGoogleAccount: () => mocks.updateAccount,
  useDisconnectGoogleAccount: () => mocks.disconnectAccount,
}))

vi.mock("@/hooks/useGoogleOAuth", () => ({
  useGoogleOAuth: () => ({
    connect: vi.fn(),
    isConnecting: () => false,
  }),
}))

vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    isPending: false,
    data: {
      connected: true,
      connection: {
        githubLogin: "octocat",
        githubUserId: 1,
        avatarUrl: "",
        createdAt: "2026-01-01T00:00:00Z",
        installationId: 123,
      },
    },
  }),
  useGitHubRepos: () => ({
    isPending: false,
    data: [],
  }),
  useGitHubOAuth: () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    isConnecting: () => false,
  }),
}))

vi.mock("@/hooks/useGitHubToolPreferences", () => ({
  useGitHubToolPreferences: () => ({
    githubTools: () => mocks.githubTools,
    githubReadOnly: () => mocks.githubReadOnly,
    setGitHubTools: mocks.setGitHubTools,
    setGitHubReadOnly: mocks.setGitHubReadOnly,
    isPending: () => false,
  }),
}))

vi.mock("@/hooks/useCodeModePreference", () => ({
  useCodeModePreference: () => ({
    codeMode: () => mocks.codeMode,
    setCodeMode: mocks.setCodeMode,
    isPending: () => false,
  }),
}))

describe("AppsTabContent", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("keeps Code Mode and GitHub chat tool controls visible", () => {
    render(() => <AppsTabContent />)

    expect(screen.getByText("Use Code Mode for tools")).toBeInTheDocument()
    expect(screen.getByText("GitHub")).toBeInTheDocument()
    expect(screen.getByText("Use GitHub tools in chat")).toBeInTheDocument()
    expect(screen.getByText("Read-only mode")).toBeInTheDocument()
  })
})
