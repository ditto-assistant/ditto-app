import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { PersonalPREmptyState } from "./PersonalPREmptyState"

const mocks = vi.hoisted(() => ({
  getConversation: vi.fn(),
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
}))

vi.mock("@/api/github", () => ({
  GitHubPRConversationDeletedError: class GitHubPRConversationDeletedError extends Error {},
  getPersonalPRConversation: (...args: unknown[]) =>
    mocks.getConversation(...args),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    setMessage: mocks.setMessage,
    focusMainInput: mocks.focusMainInput,
  }),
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
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    status: "success",
    fetchStatus: "idle",
    isPlaceholderData: false,
    dataUpdatedAt: 1,
    data: {
      connected: true,
      reauthorizationRequired: false,
      connection: {
        id: "conn-1",
        githubUserId: 11,
        githubLogin: "alice",
      },
    },
  }),
}))

function renderEmpty(threadId = "pr-thread-2") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <PersonalPREmptyState threadId={threadId} />
    </QueryClientProvider>
  ))
}

describe("PersonalPREmptyState", () => {
  beforeEach(() => {
    mocks.getConversation.mockReset()
    mocks.setMessage.mockReset()
    mocks.focusMainInput.mockReset()
  })

  it("shows PR details and prefills the composer when a review starter is clicked", async () => {
    mocks.getConversation.mockResolvedValue({
      threadId: "pr-thread-2",
      actor: { id: 11, login: "alice" },
      pullRequest: {
        repository: "acme/demo",
        number: 77,
        title: "Harden webhook signature verification",
        body: "Verifies HMAC-SHA256 in constant time before routing webhook payloads.",
        url: "https://github.com/acme/demo/pull/77",
        state: "open",
        draft: false,
        author: { login: "bob" },
        baseRef: "main",
        headRef: "fix/webhook-hmac",
        headSha: "1122334455667788990011223344556677889900",
        additions: 45,
        deletions: 7,
        changedFiles: 2,
      },
    })

    renderEmpty()

    await screen.findByText(/Verifies HMAC-SHA256/)
    expect(
      screen.queryByText("Harden webhook signature verification")
    ).toBeNull()
    expect(
      screen.getByText(/Verifies HMAC-SHA256 in constant time/)
    ).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Find bugs & security risks" })
    )
    expect(mocks.setMessage).toHaveBeenCalledWith(
      expect.stringContaining("bugs, edge cases, race conditions")
    )
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(1)
  })

  it("adapts starter prompts when reviewing the user's own PR", async () => {
    mocks.getConversation.mockResolvedValue({
      threadId: "pr-thread-3",
      actor: { id: 11, login: "alice" },
      pullRequest: {
        repository: "acme/demo",
        number: 88,
        title: "My own refactor",
        body: "",
        url: "https://github.com/acme/demo/pull/88",
        state: "open",
        author: { login: "alice" },
        headSha: "1122334455667788990011223344556677889900",
      },
    })

    renderEmpty("pr-thread-3")

    await screen.findByRole("button", { name: "Spot issues before review" })
    expect(
      screen.getByRole("button", { name: "Check CI and review feedback" })
    ).toBeInTheDocument()
  })

  it("exposes aria-expanded on the description toggle button", async () => {
    mocks.getConversation.mockResolvedValue({
      threadId: "pr-thread-long-body",
      actor: { id: 11, login: "alice" },
      pullRequest: {
        repository: "acme/demo",
        number: 91,
        title: "Long description PR",
        body: "A".repeat(300),
        url: "https://github.com/acme/demo/pull/91",
        state: "open",
        author: { login: "bob" },
        headSha: "1122334455667788990011223344556677889900",
      },
    })

    renderEmpty("pr-thread-long-body")

    const toggle = await screen.findByRole("button", {
      name: "Show full description",
    })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    await fireEvent.click(toggle)
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true"
    )
  })
})
