import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GroupChatSummary } from "@/api/groupChats"
import { GROUP_CHATS_QUERY_KEY } from "@/lib/groupChatState"
import { setTestFlags } from "@/test/featureFlags"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-alice", email: "alice@omniaura.ai" }),
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    setActiveThreadId: vi.fn(),
  }),
}))

const mockListAllGroupChats = vi.fn()
vi.mock("@/api/groupChats", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/groupChats")>()
  return {
    ...actual,
    listAllGroupChats: (...args: unknown[]) => mockListAllGroupChats(...args),
  }
})

import GroupChatsSection from "./GroupChatsSection"

const sampleGroupChat: GroupChatSummary = {
  id: "group:gc-1",
  threadUserId: "user-alice",
  title: "Research Crew",
  status: "active",
  kgId: "",
  creatorUid: "user-alice",
  canManageParticipants: true,
  turnPolicy: {
    mode: "addressed_or_lead",
    maxAgentHops: 2,
    maxRepliesPerTurn: 4,
    allowAgentToAgent: true,
  },
  participants: [
    {
      id: "p-1",
      participantType: "agent",
      participantId: "ag-researcher",
      agentUserId: "user-alice",
      agentKgId: "",
      role: "lead",
      name: "Researcher",
      username: "",
      email: "",
      addedByUid: "user-alice",
      createdAt: "2026-11-29T10:00:00Z",
    },
  ],
  createdAt: "2026-11-29T10:00:00Z",
  updatedAt: "2026-11-29T10:05:00Z",
}

describe("GroupChatsSection", () => {
  beforeEach(() => {
    setTestFlags({ agent_group_chats: true })
    mockListAllGroupChats.mockReset()
  })

  afterEach(cleanup)

  it("hides the Group chats section completely when the user has no group chats", async () => {
    mockListAllGroupChats.mockResolvedValue({ items: [], nextCursor: "" })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData([GROUP_CHATS_QUERY_KEY, "user-alice"], {
      items: [],
      nextCursor: "",
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <GroupChatsSection />
      </QueryClientProvider>
    ))

    expect(screen.queryByTestId("group-chats-section")).toBeNull()
    expect(screen.queryByText("Group chats")).toBeNull()
    expect(screen.queryByTestId("new-group-chat-button")).toBeNull()
  })

  it("renders the Group chats section when the user has at least one group chat", () => {
    mockListAllGroupChats.mockResolvedValue({
      items: [sampleGroupChat],
      nextCursor: "",
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData([GROUP_CHATS_QUERY_KEY, "user-alice"], {
      items: [sampleGroupChat],
      nextCursor: "",
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <GroupChatsSection />
      </QueryClientProvider>
    ))

    expect(screen.getByTestId("group-chats-section")).toBeVisible()
    expect(screen.getByText("Group chats")).toBeVisible()
    expect(screen.getByText("Research Crew")).toBeVisible()
    expect(screen.getByTestId("new-group-chat-button")).toBeVisible()
  })

  it("stays hidden when the agent_group_chats feature flag is disabled", () => {
    setTestFlags({ agent_group_chats: false })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData([GROUP_CHATS_QUERY_KEY, "user-alice"], {
      items: [sampleGroupChat],
      nextCursor: "",
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <GroupChatsSection />
      </QueryClientProvider>
    ))

    expect(screen.queryByTestId("group-chats-section")).toBeNull()
  })
})
