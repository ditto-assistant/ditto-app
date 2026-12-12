import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { personalPRThreadSummary } from "@/lib/codeThreads"
import { PersonalPRBar } from "./PersonalPRBar"

const mocks = vi.hoisted(() => ({
  getConversation: vi.fn(),
  requestCode: vi.fn(),
  updateThread: vi.fn(),
  connectGitHub: vi.fn(),
  connected: true,
  reauth: false,
  sessions: () => [
    {
      id: "pr-thread-1",
      status: "active",
      title: "Pull request #42",
      metadata: { personalPR: true },
    },
  ],
}))

vi.mock("@/api/github", () => ({
  GitHubPRConversationDeletedError: class GitHubPRConversationDeletedError extends Error {},
  getPersonalPRConversation: (...args: unknown[]) =>
    mocks.getConversation(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "alice" }),
    accountScopedStateVersion: () => 1,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ status: "main" }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestCode: () => mocks.requestCode(),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => mocks.sessions(),
    updateThread: (...args: unknown[]) => mocks.updateThread(...args),
  }),
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    status: "success",
    fetchStatus: "idle",
    isPlaceholderData: false,
    dataUpdatedAt: 1,
    get data() {
      return {
        connected: mocks.connected,
        reauthorizationRequired: mocks.reauth,
        connection: mocks.connected
          ? {
              id: "conn-1",
              githubUserId: 11,
              githubLogin: "alice",
            }
          : null,
      }
    },
  }),
  useGitHubOAuth: () => ({
    connect: mocks.connectGitHub,
    isConnecting: () => false,
  }),
}))

function renderBar(threadId = "pr-thread-1") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <PersonalPRBar threadId={threadId} />
    </QueryClientProvider>
  ))
}

describe("PersonalPRBar", () => {
  beforeEach(() => {
    mocks.connected = true
    mocks.reauth = false
    mocks.getConversation.mockReset()
    mocks.requestCode.mockReset()
    mocks.updateThread.mockReset().mockResolvedValue(undefined)
    mocks.connectGitHub.mockReset()
  })

  it("renders live PR title, status, branches, diffstat, SHA, and GitHub link", async () => {
    mocks.getConversation.mockResolvedValue({
      threadId: "pr-thread-1",
      actor: { id: 11, login: "alice" },
      pullRequest: {
        repository: "acme/demo",
        number: 42,
        title: "Keep PR review threads in Code mode",
        body: "Details",
        url: "https://github.com/acme/demo/pull/42",
        state: "open",
        draft: false,
        author: { login: "maya" },
        baseRef: "main",
        headRef: "feat/pr-chat",
        headSha: "8c3f9a12b4e7d0c5f6a1234567890abcdef12345",
        additions: 120,
        deletions: 18,
        changedFiles: 5,
      },
    })

    renderBar()

    await screen.findByText("Keep PR review threads in Code mode")
    expect(screen.getByText("Open")).toBeInTheDocument()
    expect(screen.getByText("acme/demo #42")).toBeInTheDocument()
    expect(screen.getByText("@maya")).toBeInTheDocument()
    expect(screen.getByText("feat/pr-chat → main")).toBeInTheDocument()
    expect(screen.getByText("+120")).toBeInTheDocument()
    expect(screen.getByText("-18")).toBeInTheDocument()
    expect(screen.getByText("8c3f9a1")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/acme/demo/pull/42"
    )

    await fireEvent.click(screen.getByRole("button", { name: "Back to Code" }))
    expect(mocks.requestCode).toHaveBeenCalledTimes(1)
    expect(personalPRThreadSummary("alice", "pr-thread-1")).toMatchObject({
      repository: "acme/demo",
      number: 42,
      title: "Keep PR review threads in Code mode",
    })
  })

  it("shows a settled notice when the PR is merged and supports archiving", async () => {
    mocks.getConversation.mockResolvedValue({
      threadId: "pr-thread-1",
      actor: { id: 11, login: "alice" },
      pullRequest: {
        repository: "acme/demo",
        number: 42,
        title: "Shipped PR",
        body: "",
        url: "https://github.com/acme/demo/pull/42",
        state: "closed",
        mergedAt: "2026-12-10T00:00:00Z",
        headSha: "8c3f9a12b4e7d0c5f6a1234567890abcdef12345",
      },
    })

    renderBar()

    await screen.findByText("Merged")
    expect(screen.getByText(/This pull request is merged/)).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Archive conversation" })
    )
    await waitFor(() =>
      expect(mocks.updateThread).toHaveBeenCalledWith("pr-thread-1", {
        status: "archived",
        pinned: false,
      })
    )
  })

  it("does not show a loading indicator when GitHub is disconnected", () => {
    mocks.connected = false
    renderBar("pr-thread-disconnected")
    expect(screen.queryByText("Loading pull request…")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Connect GitHub" })
    ).toBeInTheDocument()
  })

  it("shows a waiting-for-network message when the PR fetch is paused offline", async () => {
    mocks.getConversation.mockResolvedValue({
      threadId: "pr-thread-offline",
      actor: { id: 11, login: "alice" },
      pullRequest: {
        repository: "acme/demo",
        number: 42,
        title: "Offline test",
        body: "",
        url: "https://github.com/acme/demo/pull/42",
        state: "open",
        headSha: "8c3f9a12b4e7d0c5f6a1234567890abcdef12345",
      },
    })
    onlineManager.setOnline(false)
    try {
      renderBar("pr-thread-offline")
      await screen.findByText("Waiting for a network connection…")
      expect(screen.queryByText("Loading pull request…")).toBeNull()
    } finally {
      onlineManager.setOnline(true)
    }
  })
})
