/// <reference lib="dom" />
import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CardChatProvider } from "./cardOutcome"
import { renderGenerativeCard } from "./GenerativeCardRuntime"

// Regression test: render real approval cards through GenerativeCardRuntime
// without mocking ./cardOutcome, proving CardOutcomeProvider wraps adapter
// execution so useCardOutcome() sees its scope and posts /chat-cards/.../outcome.
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  deny: vi.fn(),
  reportChatCardOutcome: vi.fn(),
}))

vi.mock("@/api/composio", () => ({
  getComposioActionProposal: mocks.get,
  approveComposioActionProposal: mocks.approve,
  editComposioActionDraft: vi.fn(),
  denyComposioActionProposal: mocks.deny,
}))
vi.mock("@/api/chatCardOutcome", () => ({
  reportChatCardOutcome: mocks.reportChatCardOutcome,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useDeleteAgentArtifact: () => ({ isPending: false, mutate: () => {} }),
  useAgentArtifactExists: () => ({
    data: undefined,
    isSuccess: false,
  }),
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    status: "success" as const,
    isPlaceholderData: false,
    data: { connected: false, reauthorizationRequired: false },
  }),
  useGitHubOAuth: () => ({
    connect: vi.fn(async () => {}),
    prepareAppInstallation: vi.fn(),
    isConnecting: () => false,
    isInstalling: () => false,
  }),
}))

const gmailSendProposal = {
  kind: "composio_action_proposal",
  proposalId: "proposal-gmail-1",
  status: "awaiting_confirmation",
  message: "Review request created.",
  spec: {
    proposalId: "proposal-gmail-1",
    appName: "Gmail",
    toolkitSlug: "gmail",
    actionName: "Send Email",
    toolSlug: "GMAIL_SEND_EMAIL",
    account: "sender@example.com",
    arguments: {
      recipient_email: "recipient@example.com",
      subject: "Quarterly follow-up",
      body: "Thanks for the update.",
    },
    expiresAt: "2099-01-01T00:00:00Z",
  },
}

const gmailProposalRow = (status: string) => ({
  proposalId: "proposal-gmail-1",
  status,
  toolkitSlug: "gmail",
  appName: "Gmail",
  toolSlug: "GMAIL_SEND_EMAIL",
  actionName: "Send Email",
  account: "sender@example.com",
  arguments: gmailSendProposal.spec.arguments,
  expiresAt: "2099-01-01T00:00:00Z",
  createdAt: "2026-12-02T15:00:00Z",
  presentation: {
    kind: "email_send" as const,
    provider: "gmail" as const,
    sender: "sender@example.com",
    to: ["recipient@example.com"],
    subject: "Quarterly follow-up",
    body: "Thanks for the update.",
    editable: true,
  },
  ...(status === "approved"
    ? { result: { id: "msg-123", threadId: "thr-123" } }
    : {}),
})

const artifactDeleteProposal = {
  kind: "artifact_delete_proposal",
  status: "awaiting_confirmation",
  message: "Confirm deletion.",
  spec: {
    agentId: "main",
    artifactId: "art-1",
    title: "Weekly notes",
    path: "/notes/weekly.md",
  },
}

describe("GenerativeCardRuntime CardOutcomeProvider wiring", () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    mocks.get.mockReset()
    mocks.approve.mockReset()
    mocks.deny.mockReset()
    mocks.reportChatCardOutcome.mockReset()
    mocks.reportChatCardOutcome.mockResolvedValue({
      ok: { status: "accepted" },
    })
  })

  it("reports composio_action_proposal approval outcome through real CardOutcomeProvider", async () => {
    mocks.get.mockResolvedValue({ ok: gmailProposalRow("pending") })
    mocks.approve.mockResolvedValue({ ok: gmailProposalRow("approved") })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => (
      <QueryClientProvider client={client}>
        <CardChatProvider sessionId={() => "thread-42"}>
          {renderGenerativeCard(gmailSendProposal, {
            toolCallId: "code:call_1:1",
            placement: "chat",
          })}
        </CardChatProvider>
      </QueryClientProvider>
    ))

    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1))
    const sendButton = await screen.findByRole("button", { name: /^send$/i })
    await waitFor(() => expect(sendButton).not.toBeDisabled())
    fireEvent.click(sendButton)

    await waitFor(() => {
      flush()
      expect(mocks.reportChatCardOutcome).toHaveBeenCalledWith(
        "user-1",
        "code:call_1:1",
        {
          kind: "composio_action_proposal",
          decision: "approved",
          title: "Send Email",
          sessionId: "thread-42",
        }
      )
    })
    expect(mocks.reportChatCardOutcome).toHaveBeenCalledTimes(1)
  })

  it("reports other registry card outcomes (artifact_delete_proposal) through real CardOutcomeProvider", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => (
      <QueryClientProvider client={client}>
        <CardChatProvider sessionId={() => "thread-99"}>
          {renderGenerativeCard(artifactDeleteProposal, {
            toolCallId: "code:call_2:1",
            placement: "chat",
          })}
        </CardChatProvider>
      </QueryClientProvider>
    ))

    fireEvent.click(await screen.findByRole("button", { name: /keep/i }))

    await waitFor(() => {
      flush()
      expect(mocks.reportChatCardOutcome).toHaveBeenCalledWith(
        "user-1",
        "code:call_2:1",
        {
          kind: "artifact_delete_proposal",
          decision: "dismissed",
          title: "Weekly notes",
          sessionId: "thread-99",
        }
      )
    })
  })

  it("returns null without rendering a wrapper for unauthorized provenance-gated cards", () => {
    const githubPrompt = {
      kind: "github_access_prompt",
      state: "not_installed",
      repositories: [
        {
          repository: "acme/repo",
          state: "not_installed",
          installUrl: "https://github.com/apps/example/installations/new",
        },
      ],
      installUrl: "https://github.com/apps/example/installations/new",
      prompt: "Install GitHub App",
    }
    expect(renderGenerativeCard(githubPrompt)).toBeNull()
    expect(
      renderGenerativeCard(githubPrompt, { originToolName: "run_code" })
    ).toBeNull()

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = render(() => (
      <QueryClientProvider client={client}>
        {renderGenerativeCard(githubPrompt, {
          originToolName: "execute_agent_job",
        })}
      </QueryClientProvider>
    ))
    expect(container.firstElementChild).not.toBeNull()
  })
})
