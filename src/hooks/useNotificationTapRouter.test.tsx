/// <reference lib="dom" />
import { render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useNotificationTapRouter } from "./useNotificationTapRouter"

const mocks = vi.hoisted(() => ({
  requestThread: vi.fn(),
  setActiveGraphAlias: vi.fn(),
  graphs: {
    isPending: false,
    isSuccess: true,
    data: {
      knowledgeGraphs: [
        { alias: "main", kgID: "user_memories_qa", isMain: true },
        { alias: "omni-aura", kgID: "app_9_owner", isMain: false },
      ],
    },
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "qa" }) }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => mocks.graphs,
}))
vi.mock("@/lib/queryData", () => ({
  queryData: (query: { data?: unknown }) => query.data,
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  setActiveGraphAlias: mocks.setActiveGraphAlias,
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestFileSuggestionReview: vi.fn(),
  requestFriends: vi.fn(),
  requestThread: mocks.requestThread,
}))
vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: vi.fn(),
}))
vi.mock("@/hooks/useNotificationInbox", () => ({
  refreshNotificationInbox: vi.fn(),
}))
vi.mock("@/hooks/useNotifications", () => ({
  openFileNotification: vi.fn(),
}))

function mountRouter() {
  let router!: ReturnType<typeof useNotificationTapRouter>
  render(() => {
    router = useNotificationTapRouter()
    return null
  })
  return router
}

describe("useNotificationTapRouter turn replies", () => {
  afterEach(() => vi.clearAllMocks())

  it("switches to the reply's space before opening its conversation", () => {
    const router = mountRouter()

    router.openNotificationFromData({
      kind: "turn_completed",
      agentId: "agent-7",
      kgId: "app_9_owner",
    })

    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("omni-aura")
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "app_9_owner",
      sessionId: "agent-7",
    })
    expect(mocks.setActiveGraphAlias.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.requestThread.mock.invocationCallOrder[0]
    )
  })

  it("maps the owner's canonical main graph id to Personal Space", () => {
    const router = mountRouter()

    router.openNotificationFromData({
      kind: "turn_completed",
      agentId: "main",
      kgId: "user_memories_qa",
    })

    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "main",
    })
  })
})
