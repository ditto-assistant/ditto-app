/// <reference lib="dom" />
import { consumeWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  notificationList,
  notificationsPopoverOpen,
  resetNotificationsForTest,
  toggleNotificationsPopover,
} from "@/components/notifications/notificationList"
import {
  isRedactedPush,
  parseNotification,
  useNotificationTapRouter,
} from "./useNotificationTapRouter"

type GraphsStatus = "pending" | "success" | "error"

const mocks = vi.hoisted(() => ({
  requestThread: vi.fn(),
  markRead: vi.fn(),
  requestSettings: vi.fn(),
  setActiveGraphAlias: vi.fn(),
  toastInfo: vi.fn(),
}))

const knowledgeGraphs = [
  { alias: "main", kgID: "user_memories_qa", isMain: true },
  { alias: "omni-aura", kgID: "app_9_owner", isMain: false },
]
const [graphsStatus, setGraphsStatus] = createSignal<GraphsStatus>("success")
const [uid, setUid] = createSignal<string | undefined>("qa")
const graphsQuery = {
  get isPending() {
    return graphsStatus() === "pending"
  },
  get isSuccess() {
    return graphsStatus() === "success"
  },
  get isError() {
    return graphsStatus() === "error"
  },
  get data() {
    return graphsStatus() === "success" ? { knowledgeGraphs } : undefined
  },
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (uid() ? { uid: uid() } : null) }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => graphsQuery,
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
  requestSettings: mocks.requestSettings,
}))
vi.mock("@/lib/toast", () => ({
  toast: { info: mocks.toastInfo },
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

const reply = (kgId: string, agentId = "agent-7") => ({
  kind: "turn_completed",
  agentId,
  kgId,
})

describe("useNotificationTapRouter turn replies", () => {
  afterEach(() => {
    setGraphsStatus("success")
    setUid("qa")
    flush()
    vi.clearAllMocks()
  })

  it("switches to the reply's space before opening its conversation", () => {
    mountRouter().openNotificationFromData(reply("app_9_owner"))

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
    mountRouter().openNotificationFromData(reply("user_memories_qa", "main"))

    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "main",
    })
  })

  it("opens a reply under Main's scope when the list marks its graph Main", () => {
    knowledgeGraphs.push({
      alias: "main-alt",
      kgID: "main_alt_qa",
      isMain: true,
    })
    try {
      mountRouter().openNotificationFromData(reply("main_alt_qa", "main"))
    } finally {
      knowledgeGraphs.pop()
    }

    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "main",
    })
  })

  it("does not park a reply whose space is not in the graph list", () => {
    mountRouter().openNotificationFromData(reply("app_gone_owner"))

    expect(mocks.setActiveGraphAlias).not.toHaveBeenCalled()
    expect(mocks.requestThread).not.toHaveBeenCalled()
    expect(mocks.toastInfo).toHaveBeenCalledOnce()
  })

  it("waits for the graph list, then switches", () => {
    setGraphsStatus("pending")
    flush()
    const router = mountRouter()
    router.openNotificationFromData(reply("app_9_owner"))
    flush()
    expect(mocks.requestThread).not.toHaveBeenCalled()

    setGraphsStatus("success")
    flush()

    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("omni-aura")
    expect(mocks.requestThread).toHaveBeenCalledOnce()
  })

  it("does not park a waiting reply when the graph list fails to load", () => {
    setGraphsStatus("pending")
    flush()
    const router = mountRouter()
    router.openNotificationFromData(reply("app_9_owner"))
    flush()
    expect(mocks.requestThread).not.toHaveBeenCalled()

    setGraphsStatus("error")
    flush()

    // A request for a space that is not on screen would open later, the next
    // time that space is entered, so nothing is requested and the tap says so.
    expect(mocks.setActiveGraphAlias).not.toHaveBeenCalled()
    expect(mocks.requestThread).not.toHaveBeenCalled()
    expect(mocks.toastInfo).toHaveBeenCalledOnce()
  })

  it("still opens a Main reply when the graph list fails to load", () => {
    setGraphsStatus("error")
    flush()
    mountRouter().openNotificationFromData(reply("user_memories_qa", "main"))

    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "main",
    })
  })

  it("recognises a Main reply tapped before sign-in finishes", () => {
    setUid(undefined)
    flush()
    const router = mountRouter()
    router.openNotificationFromData(reply("user_memories_qa", "main"))
    flush()
    expect(mocks.requestThread).not.toHaveBeenCalled()

    setUid("qa")
    flush()

    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "main",
    })
  })
})

vi.mock("@/api/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/notifications")>()),
  markNotificationRead: mocks.markRead,
}))
it.each(["", "  ", "/chat/main"])(
  "resolves a completion push with missing or stale link %s from its read receipt",
  async (href) => {
    const opened = Promise.withResolvers<void>()
    mocks.requestSettings.mockImplementationOnce(() => opened.resolve())
    mocks.markRead.mockResolvedValue({
      id: "n",
      type: "workflow_run_finished",
      resourceId: "run",
      metadata: { recipeId: "recipe" },
    })
    mountRouter().handleNotificationTap({
      id: "n",
      data: { kind: "workflow_run_finished", href },
    })
    await opened.promise
    expect(mocks.requestSettings).toHaveBeenCalledWith("workflows")
    expect(consumeWorkflowTarget()).toEqual({
      recipeId: "recipe",
      runId: "run",
    })
    expect(mocks.requestThread).not.toHaveBeenCalled()
  }
)

describe("opening a notification by its id", () => {
  afterEach(() => {
    setUid("qa")
    toggleNotificationsPopover(false)
    resetNotificationsForTest()
    flush()
    vi.clearAllMocks()
    mocks.markRead.mockReset()
  })

  it("routes by the inbox row, and only once signed in", async () => {
    mocks.markRead.mockResolvedValue({
      id: "n-1",
      type: "turn_completed",
      title: "Ditto replied",
      agentId: "agent-7",
      kgId: "app_9_owner",
    })
    setUid(undefined)
    flush()
    mountRouter().openNotificationById("n-1")
    flush()
    expect(mocks.markRead).not.toHaveBeenCalled()

    const opened = Promise.withResolvers<unknown>()
    mocks.requestThread.mockImplementationOnce(opened.resolve)
    setUid("qa")
    flush()
    expect(await opened.promise).toEqual({
      graphId: "app_9_owner",
      sessionId: "agent-7",
    })
    expect(mocks.markRead).toHaveBeenCalledExactlyOnceWith("n-1")
    flush()
    expect(notificationsPopoverOpen()).toBe(false)
  })

  it.each([
    ["an unknown id", () => Promise.reject(new Error("404"))],
    ["another row", () => Promise.resolve({ id: "n-2", type: "system" })],
    ["a row without a target", () => Promise.resolve({ id: "n-1", type: "x" })],
  ])("opens the list for %s and adds nothing to it", async (_name, read) => {
    mocks.markRead.mockImplementation(read)
    mountRouter().openNotificationById("n-1")
    flush()
    await vi.waitFor(() => {
      flush()
      expect(notificationsPopoverOpen()).toBe(true)
    })
    expect(notificationList()).toEqual([])
    expect(mocks.requestThread).not.toHaveBeenCalled()
  })
})

// A redacted push shows generic copy and its `data` keeps identifiers only.
describe("parsing a redacted push (#2928)", () => {
  const redactedShare = {
    notificationId: "n-share",
    type: "file_shared",
    actorUid: "ada-uid",
    artifactId: "artifact-1",
    schemaVersion: "2",
  }

  it("does not put the generic copy in the sender or file slots", () => {
    const parsed = parseNotification(
      "fcm-1",
      "A file was shared with you",
      "Open Ditto to see it.",
      redactedShare
    )

    expect(parsed.success).toBe(true)
    expect(parsed.data).toMatchObject({
      notificationId: "n-share",
      type: "file_shared",
      actorName: "",
      title: "",
      body: "",
      artifactId: "artifact-1",
    })
  })

  it("reads nothing from the push of an encrypted Space's notification", () => {
    // What enqueue_user_notification_native_push sends for a sealed row.
    const parsed = parseNotification(
      "fcm-1",
      "A file was shared with you",
      "Open Ditto to see it.",
      {
        ...redactedShare,
        schemaVersion: "1",
        actorName: "Ditto",
        title: "",
        body: "",
        href: "",
      }
    )

    expect(parsed.data).toMatchObject({
      type: "file_shared",
      actorName: "",
      title: "",
      body: "",
      artifactId: "artifact-1",
    })
  })

  it("still falls back to the notification text for a legacy push", () => {
    const { schemaVersion: _version, ...legacy } = redactedShare
    const parsed = parseNotification(
      "fcm-1",
      "Ada shared a file",
      "Project notes",
      legacy
    )

    expect(parsed.data).toMatchObject({
      actorName: "Ada shared a file",
      title: "Project notes",
      body: "Project notes",
    })
  })

  it.each([
    [{ schemaVersion: "2" }, true],
    [{ schema_version: "3" }, true],
    [{ schemaVersion: "1" }, false],
    [{ schemaVersion: "" }, false],
    [{ schemaVersion: "v2" }, false],
    [{ schemaVersion: 2 }, true],
    [{ schemaVersion: "1", actorName: "Ditto", title: "", body: "" }, true],
    [{ schemaVersion: "1", actorName: "Ada", title: "", body: "" }, false],
    [{ schemaVersion: "1", actorName: "Ditto", title: "Done" }, false],
    [{}, false],
    [null, false],
  ])("isRedactedPush(%j) is %s", (data, expected) => {
    expect(isRedactedPush(data)).toBe(expected)
  })
})
