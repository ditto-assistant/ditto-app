import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { forgetAccountStorage } from "@/lib/accountStorage"
import {
  canDismissNotification,
  errorDetailFromMetadata,
  fileSuggestionTargetFromNotification,
  ingestSocketNotification,
  kindFromServerKind,
  markAllNotificationsSeen,
  markNotificationSeen,
  needsYouList,
  notificationList as notificationListSignal,
  notificationMembers,
  notificationPeekQueue as notificationPeekQueueSignal,
  notificationPeek as notificationPeekSignal,
  notificationPreviewText,
  removeNotification,
  replaceNotificationIdentity,
  replaceServerNotifications,
  resetNotificationsForTest,
  setNotificationReadSync,
  setNotificationScope,
  setVisibleThread,
  unreadNotificationCount as unreadNotificationCountSignal,
  upsertNotification,
} from "./notificationList"

// The store commits on Solid's schedule (it cannot flush from inside a
// mutation's action), so synchronous assertions flush first.
const notificationList = () => (flush(), notificationListSignal())
const notificationPeek = () => (flush(), notificationPeekSignal())
const notificationPeekQueue = () => (flush(), notificationPeekQueueSignal())
const unreadNotificationCount = () => (flush(), unreadNotificationCountSignal())

afterEach(() => {
  resetNotificationsForTest()
  try {
    localStorage.clear()
  } catch {
    /* jsdom without storage */
  }
})

describe("notificationList", () => {
  it.each(["info", "warning", "loading", "error"] as const)(
    "does not restore a legacy %s update action as notification history",
    (status) => {
      const row = {
        id: "app-update:pending",
        kind: "system" as const,
        title: "Updating Ditto",
        body: "Drafts are kept.",
        timestamp: 1,
        action: "apply_update" as const,
        feedback: {
          status,
          retention: "history" as const,
          dismissible: false,
          duration: Infinity,
        },
      }
      localStorage.setItem(
        "ditto:v2-notifications-history:reader",
        JSON.stringify([
          row,
          { ...row, id: "unrelated", action: undefined, title: "Upload" },
          {
            ...row,
            id: "app-updated:2.1.3",
            action: undefined,
            title: "Ditto updated",
            feedback: { ...row.feedback, status: "success" },
          },
        ])
      )
      setNotificationScope("reader")
      expect(
        notificationList()
          .map((entry) => entry.id)
          .sort()
      ).toEqual(["app-updated:2.1.3", "unrelated"])
      expect(notificationPeekQueue()).toEqual([])
    }
  )

  it("never stores a forgotten account's history again", () => {
    const note = (id: string) =>
      upsertNotification({
        id,
        kind: "system",
        title: "Saved",
        body: id,
        timestamp: 1,
        feedback: {
          status: "info",
          retention: "history",
          dismissible: true,
          duration: 6000,
        },
      })
    const stored = (uid: string) =>
      localStorage.getItem(`ditto:v2-notifications-history:${uid}`)
    setNotificationScope("reader")
    note("private")
    expect(stored("reader")).toContain("private")

    forgetAccountStorage("reader", "forget")
    note("late")
    markAllNotificationsSeen()
    flush()
    expect(stored("reader")).toBeNull()

    // The same account signs in again: an empty list, stored as usual.
    setNotificationScope("reader")
    expect(notificationList()).toEqual([])
    note("new")
    expect(stored("reader")).toContain("new")
  })

  it("keeps a live update actionable in history but never persists it across loads", () => {
    setNotificationScope("reader")
    upsertNotification({
      id: "app-update:pending",
      kind: "system",
      title: "Update available",
      body: "Drafts are kept.",
      timestamp: 1,
      action: "apply_update",
      feedback: {
        status: "info",
        retention: "history",
        dismissible: true,
        duration: 6000,
      },
    })
    expect(notificationList()).toHaveLength(1)
    expect(notificationList()[0].action).toBe("apply_update")
    expect(notificationPeek()?.id).toBe("app-update:pending")
    expect(
      JSON.parse(localStorage.getItem("ditto:v2-notifications-history:reader")!)
    ).toEqual([])
    setNotificationScope("other")
    setNotificationScope("reader")
    expect(notificationList()).toEqual([])
  })

  it("keeps MCP cleanup distinct from general memory suggestions", () => {
    expect(kindFromServerKind("mcp_cleanup_suggested")).toBe("mcp")
    expect(kindFromServerKind("memory_merge_pending")).toBe("memory")
    expect(kindFromServerKind("folder_merge_suggested")).toBe("memory")
  })

  it("files feedback status updates under feedback, not system noise", () => {
    expect(kindFromServerKind("feedback_status_changed")).toBe("feedback")
  })

  it("prioritizes required durable updates while no-close transient receipts remain FIFO", () => {
    setNotificationScope("priority-test")
    upsertNotification({
      id: "earlier",
      kind: "system",
      title: "Earlier result",
      body: "",
      timestamp: 1,
      feedback: {
        status: "info",
        retention: "transient",
        dismissible: true,
        duration: Infinity,
      },
    })
    upsertNotification({
      id: "receipt",
      kind: "system",
      title: "Saved",
      body: "",
      timestamp: 2,
      feedback: {
        status: "success",
        retention: "transient",
        dismissible: false,
        duration: 3000,
      },
    })
    expect(notificationPeek()?.id).toBe("earlier")
    expect(notificationPeekQueue()).toEqual(["earlier", "receipt"])

    upsertNotification({
      id: "required-update",
      kind: "system",
      action: "apply_update",
      severity: "critical",
      title: "Update required",
      body: "Update Ditto to continue.",
      timestamp: 3,
      feedback: {
        status: "warning",
        retention: "history",
        dismissible: false,
        duration: Infinity,
      },
    })
    expect(notificationPeek()?.id).toBe("required-update")
    expect(notificationPeekQueue()).toEqual([
      "required-update",
      "earlier",
      "receipt",
    ])
    expect(notificationList().map((entry) => entry.id)).toEqual([
      "required-update",
    ])
  })

  it("counts unread and clears on mark-all-seen", () => {
    setNotificationScope("user-1")
    upsertNotification({
      id: "a",
      kind: "system",
      title: "One",
      body: "",
      timestamp: 1,
    })
    upsertNotification({
      id: "b",
      kind: "system",
      title: "Two",
      body: "",
      timestamp: 2,
    })
    expect(unreadNotificationCount()).toBe(2)
    markAllNotificationsSeen()
    expect(unreadNotificationCount()).toBe(0)
    // Newest first.
    expect(notificationList().map((entry) => entry.id)).toEqual(
      ["a", "b"].reverse()
    )
  })

  it("a meaningful update makes a seen entry unread again", () => {
    setNotificationScope("user-1")
    upsertNotification({
      id: "job",
      kind: "agent_job",
      title: "Digest",
      body: "Task running",
      timestamp: 1,
    })
    markAllNotificationsSeen()
    expect(unreadNotificationCount()).toBe(0)
    upsertNotification({
      id: "job",
      kind: "agent_job",
      title: "Digest",
      body: "Task completed",
      timestamp: 2,
    })
    expect(unreadNotificationCount()).toBe(1)
  })

  it("seen state survives a scope round-trip and never crosses users", () => {
    setNotificationScope("user-1")
    upsertNotification({
      id: "x",
      kind: "system",
      title: "X",
      body: "",
      timestamp: 1,
    })
    markAllNotificationsSeen()

    setNotificationScope("user-2")
    upsertNotification({
      id: "x",
      kind: "system",
      title: "X",
      body: "",
      timestamp: 1,
    })
    expect(unreadNotificationCount()).toBe(1)

    setNotificationScope("user-1")
    upsertNotification({
      id: "x",
      kind: "system",
      title: "X",
      body: "",
      timestamp: 1,
    })
    expect(unreadNotificationCount()).toBe(0)
  })

  it("maps socket notification and agent.job events into the feed", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "notification",
      eventID: "7",
      data: {
        kind: "friend",
        title: "New friend request",
        body: "Peyton wants to connect",
      },
    })
    ingestSocketNotification(
      {
        type: "agent.job",
        id: "job-9",
        data: { title: "Repo triage", status: "completed" },
      },
      { userId: "user-1" }
    )
    // Untitled envelopes and unrelated event types are ignored.
    ingestSocketNotification({ type: "notification", data: {} })
    ingestSocketNotification({ type: "message", id: "m1" })

    const titles = notificationList().map((entry) => entry.title)
    expect(titles).toContain("New friend request")
    expect(titles).toContain("Repo triage")
    expect(notificationList()).toHaveLength(2)
    expect(
      notificationList().find((entry) => entry.id === "job:job-9")
    ).toMatchObject({
      href: "/agents",
      taskTarget: undefined,
    })
  })

  // DITTO-5199: a Parallel step starts a job per item, and the workflow sends
  // the one notice for the run.
  it("leaves a workflow's own items out of the feed", () => {
    setNotificationScope("user-1")
    const workflowSource = { recipeId: "r1", runId: "run-1" }
    const finished = (id: string, data: object) =>
      ingestSocketNotification(
        { type: "agent.job", id, data: { status: "completed", ...data } },
        { userId: "user-1" }
      )
    finished("item", { title: "item-pear", workflowId: "w1", workflowSource })
    expect(notificationList()).toEqual([])

    // A task with several agents, and a task that a workflow step started.
    finished("several", { title: "Several", workflowId: "w1" })
    finished("step", { title: "Step", workflowId: null, workflowSource })
    expect(
      notificationList()
        .map((entry) => entry.title)
        .sort()
    ).toEqual(["Several", "Step"])
  })

  it("ignores compaction.status socket events", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "compaction.status",
      eventID: "event-17",
      graphID: "app_graph_owner",
      agentID: "thread-7",
      status: "completed",
      createdAt: "2026-09-11T15:00:00Z",
      data: {
        sessionID: "thread-7",
        status: "completed",
        compactionID: 17,
        foldedPairs: 12,
        lastCompactedAt: "2026-09-11T14:59:00Z",
        compactedState: {
          currentObjective: "Keep compaction quiet",
          summary: "Internal compaction state.",
        },
      },
    })

    expect(notificationList()).toHaveLength(0)
    expect(unreadNotificationCount()).toBe(0)
  })

  it("only scopes live task navigation with an authoritative graph id", () => {
    setNotificationScope("user-1")
    ingestSocketNotification(
      {
        type: "agent.job",
        id: "job-10",
        data: {
          title: "Scoped task",
          status: "completed",
          kgId: "graph-b",
        },
      },
      { userId: "user-1" }
    )

    expect(notificationList()[0]).toMatchObject({
      href: "/agents",
      taskTarget: {
        jobId: "job-10",
        userId: "user-1",
        kgID: "graph-b",
      },
    })
  })

  it("removes an entry when its card resolves", () => {
    setNotificationScope("user-1")
    upsertNotification({
      id: "genui:1",
      kind: "gen_ui",
      title: "Card",
      body: "Needs you",
      timestamp: 1,
      cardUI: "ui-1",
    })
    removeNotification("genui:1")
    expect(notificationList()).toHaveLength(0)
  })
})

describe("durable server notifications", () => {
  const serverEntry = (
    overrides: Partial<Parameters<typeof upsertNotification>[0]> = {}
  ) => ({
    id: "srv:n1",
    serverId: "n1",
    serverKind: "agent_job_completed",
    kind: "agent_job" as const,
    title: "Task finished",
    body: "Refactor the parser",
    timestamp: 10,
    ...overrides,
  })

  it("silences only the visible Space and keeps its question actionable", () => {
    setNotificationScope("user-1")
    setVisibleThread("space", "agent")
    const read = vi.fn()
    setNotificationReadSync(read)
    const entry = serverEntry({
      serverKind: "workflow_needs_you",
      kind: "workflow",
      threadKey: "space:agent",
      actionable: true,
    })
    upsertNotification(entry)
    expect(notificationPeek()).toBeUndefined()
    expect(unreadNotificationCount()).toBe(0)
    expect(needsYouList()).toHaveLength(1)
    expect(read).toHaveBeenCalledWith(["n1"])
    upsertNotification({
      ...entry,
      id: "srv:n2",
      serverId: "n2",
      threadKey: "other:agent",
    })
    expect(unreadNotificationCount()).toBe(1)
    expect(notificationPeek()?.id).toBe("srv:n2")
    markAllNotificationsSeen()
    expect(unreadNotificationCount()).toBe(0)
    expect(needsYouList()).toHaveLength(2)
    replaceServerNotifications([
      entry,
      { ...entry, id: "srv:n2", serverId: "n2", actionable: false },
    ])
    expect(notificationPeek()).toBeUndefined()
    expect(needsYouList()).toHaveLength(1)
  })

  it("never sends a read for a decision without a durable alert", () => {
    setNotificationScope("user-1")
    const read = vi.fn()
    setNotificationReadSync(read)
    upsertNotification(
      serverEntry({
        serverId: "pending:run:step",
        id: "srv:pending:run:step",
        actionable: true,
        read: true,
      })
    )
    markNotificationSeen("srv:pending:run:step")
    markAllNotificationsSeen()
    expect(read).not.toHaveBeenCalled()
  })

  it("pushes a durable read to the server when marking all seen", () => {
    setNotificationScope("user-1")
    const synced: string[][] = []
    setNotificationReadSync((ids) => synced.push(ids))

    upsertNotification(serverEntry())
    // A local (Gen UI) entry has no serverId and must NOT be sent — there is
    // no row for it and the POST would 404.
    upsertNotification({
      id: "local:card",
      kind: "gen_ui",
      title: "Card",
      body: "",
      timestamp: 11,
    })

    markAllNotificationsSeen()
    expect(synced).toEqual([["n1"]])
    expect(unreadNotificationCount()).toBe(0)
  })

  it("marks a single entry seen and syncs only that one", () => {
    setNotificationScope("user-1")
    const synced: string[][] = []
    setNotificationReadSync((ids) => synced.push(ids))

    upsertNotification(serverEntry())
    upsertNotification(serverEntry({ id: "srv:n2", serverId: "n2" }))
    expect(unreadNotificationCount()).toBe(2)

    markNotificationSeen("srv:n1")
    expect(synced).toEqual([["n1"]])
    expect(unreadNotificationCount()).toBe(1)
  })

  it("replaces server entries wholesale but leaves local ones alone", () => {
    setNotificationScope("user-1")
    upsertNotification({
      id: "local:card",
      kind: "gen_ui",
      title: "Card",
      body: "",
      timestamp: 1,
    })
    upsertNotification(serverEntry())

    // A refetch after the row was dismissed on another device: it must
    // disappear here too rather than linger as a ghost.
    replaceServerNotifications([
      { ...serverEntry({ id: "srv:n2", serverId: "n2", title: "Newer" }) },
    ])

    expect(
      notificationList()
        .map((entry) => entry.id)
        .sort()
    ).toEqual(["local:card", "srv:n2"])
  })

  it("keeps the older unread count cleared when a list asked for before Mark all read lands", () => {
    vi.useFakeTimers({ now: 1_000 })
    try {
      replaceServerNotifications([], { requestedAt: 900, olderUnread: 7 })
      expect(unreadNotificationCount()).toBe(7)

      markAllNotificationsSeen()
      expect(unreadNotificationCount()).toBe(0)

      replaceServerNotifications([], { requestedAt: 990, olderUnread: 7 })
      expect(unreadNotificationCount()).toBe(0)

      // A later list is the server's own answer.
      replaceServerNotifications([], { requestedAt: 1_100, olderUnread: 2 })
      expect(unreadNotificationCount()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps a just-filed row and its toast when an older list lacks it", () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    setNotificationScope("user-1")
    // The inbox fetch leaves before the error is filed...
    const requestedBeforeFiling = Date.now()
    vi.setSystemTime(2_000)
    upsertNotification({
      id: "err:local",
      kind: "error",
      serverKind: "error",
      title: "Couldn't open that chat",
      body: "It may have been moved or deleted.",
      timestamp: 1,
      feedback: {
        status: "error",
        retention: "history",
        duration: 8000,
        dismissible: true,
      },
    })
    expect(notificationPeek()?.id).toBe("err:local")
    replaceNotificationIdentity(
      "err:local",
      serverEntry({
        id: "srv:e1",
        serverId: "e1",
        serverKind: "error",
        title: "Couldn't open that chat",
      })
    )
    // ...and lands afterwards, however late (DITTO-3823). The toast stays.
    vi.setSystemTime(60_000)
    replaceServerNotifications([serverEntry()], {
      requestedAt: requestedBeforeFiling,
    })
    expect(notificationPeek()?.id).toBe("srv:e1")
    expect(notificationList().map((entry) => entry.id)).toContain("srv:e1")

    // A list requested after filing is authoritative: one that omits the row
    // (dismissed elsewhere) removes it.
    replaceServerNotifications([serverEntry()], { requestedAt: Date.now() })
    expect(notificationList().map((entry) => entry.id)).not.toContain("srv:e1")
    vi.useRealTimers()
  })

  it("keeps a witnessed turn row and a same-millisecond arrival", () => {
    vi.useFakeTimers()
    vi.setSystemTime(5_000)
    setNotificationScope("user-1")
    setVisibleThread("g1", "agent-1")
    const requestedAt = Date.now()
    // Same millisecond as the request: it may not be in that list.
    upsertNotification(serverEntry({ id: "srv:n5", serverId: "n5" }))
    // A finished turn for the thread on screen takes the witnessed path.
    upsertNotification(
      serverEntry({
        id: "srv:t1",
        serverId: "t1",
        serverKind: "turn_completed",
        threadKey: "g1:agent-1",
      })
    )
    replaceServerNotifications([serverEntry()], { requestedAt })
    const ids = notificationList().map((entry) => entry.id)
    expect(ids).toContain("srv:n5")
    expect(ids).toContain("srv:t1")
    vi.useRealTimers()
  })

  it("keeps a socket row that arrived after an in-flight list left", () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    setNotificationScope("user-1")
    const requestedAt = Date.now()
    vi.setSystemTime(2_000)
    upsertNotification(serverEntry({ id: "srv:n9", serverId: "n9" }))
    replaceServerNotifications([serverEntry()], { requestedAt })
    expect(notificationList().map((entry) => entry.id)).toContain("srv:n9")

    // Once a later list includes it, it converges like any other row.
    replaceServerNotifications(
      [serverEntry(), serverEntry({ id: "srv:n9", serverId: "n9" })],
      { requestedAt: Date.now() }
    )
    replaceServerNotifications([serverEntry()], { requestedAt: Date.now() })
    expect(notificationList().map((entry) => entry.id)).not.toContain("srv:n9")
    vi.useRealTimers()
  })

  it("a row the server already marked read does not light the badge", () => {
    setNotificationScope("user-1")
    replaceServerNotifications([
      serverEntry({ done: true }),
      serverEntry({ id: "srv:n2", serverId: "n2", title: "Unread" }),
    ])
    // Only the genuinely unread one counts — otherwise reading on your laptop
    // would leave the badge lit on your phone.
    expect(unreadNotificationCount()).toBe(1)
  })

  it("maps server kinds onto the panel's icon families", () => {
    expect(kindFromServerKind("agent_job_failed")).toBe("agent_job")
    expect(kindFromServerKind("turn_completed")).toBe("agent_job")
    expect(kindFromServerKind("friend_request")).toBe("friend")
    expect(kindFromServerKind("file_shared")).toBe("share")
    expect(kindFromServerKind("folder_merge_suggested")).toBe("memory")
    // An unknown kind degrades rather than disappearing.
    expect(kindFromServerKind("something_new_from_the_server")).toBe("system")
  })
})

describe("turn_completed presence suppression", () => {
  const reply = (threadKey: string) => ({
    id: `srv:turn-${threadKey}`,
    serverId: `turn-${threadKey}`,
    serverKind: "turn_completed",
    kind: "agent_job" as const,
    title: "Ditto replied",
    body: "what's the weather",
    threadKey,
    timestamp: 20,
  })

  it("a reply on the thread you are reading arrives already read", () => {
    setNotificationScope("user-1")
    const synced: string[][] = []
    setNotificationReadSync((ids) => synced.push(ids))
    setVisibleThread("graph-a", "thread-1")

    upsertNotification(reply("graph-a:thread-1"))

    // Still in the history — but never as an unread badge.
    expect(notificationList()).toHaveLength(1)
    expect(unreadNotificationCount()).toBe(0)
    // And the read is pushed, so the badge stays clear on other devices too.
    expect(synced).toEqual([["turn-graph-a:thread-1"]])
  })

  it("a reply on a DIFFERENT thread is unread", () => {
    setNotificationScope("user-1")
    setVisibleThread("graph-a", "thread-1")
    upsertNotification(reply("graph-a:thread-2"))
    expect(unreadNotificationCount()).toBe(1)
  })

  it("a reply on a hidden browser tab stays unread", () => {
    setVisibleThread("graph-a", "thread-1")
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    try {
      upsertNotification(reply("graph-a:thread-1"))
      expect(unreadNotificationCount()).toBe(1)
    } finally {
      visibility.mockRestore()
    }
  })

  it("a reply that lands while you are off a conversation is unread", () => {
    setNotificationScope("user-1")
    // Files, Settings, Memories — anywhere that is not a chat.
    setVisibleThread("", "")
    upsertNotification(reply("graph-a:thread-1"))
    expect(unreadNotificationCount()).toBe(1)
  })

  it("only turn_completed is suppressed — a friend request still counts", () => {
    setNotificationScope("user-1")
    setVisibleThread("graph-a", "thread-1")
    upsertNotification({
      id: "srv:friend",
      serverId: "friend",
      serverKind: "friend_request",
      kind: "friend",
      title: "alex sent you a friend request",
      body: "",
      threadKey: "graph-a:thread-1",
      timestamp: 21,
    })
    expect(unreadNotificationCount()).toBe(1)
  })
})

describe("socket notification identity", () => {
  it("keys a server alert by refId, not by its title", () => {
    setNotificationScope("user-1")
    // Two alerts with the SAME title and different refs must stay two rows.
    // The client originally read `refID` while the server sends `refId`, so
    // both fell through to the title and collapsed into one.
    ingestSocketNotification({
      type: "notification",
      data: { title: "Workflow needs you", body: "Run A", refId: "run-a" },
    })
    ingestSocketNotification({
      type: "notification",
      data: { title: "Workflow needs you", body: "Run B", refId: "run-b" },
    })
    expect(notificationList()).toHaveLength(2)
  })

  it("still accepts the legacy refID spelling", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "notification",
      data: { title: "Legacy", refID: "legacy-1" },
    })
    expect(notificationList()[0].id).toBe("srv:legacy-1")
  })

  it("notificationId wins over any ref", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "notification",
      data: { title: "Durable", notificationId: "row-1", refId: "ignored" },
    })
    expect(notificationList()[0].id).toBe("srv:row-1")
  })
})

// The main conversation has a null threadId client-side but the server stamps
// its turns with session id "main". Keying the visible thread off the raw
// accessor produced ":" against a notification keyed ":main", so suppression
// failed on the DEFAULT conversation — the most common case there is.
// (Caught in review on #2335.)
describe("main-conversation thread key", () => {
  const mainReply = {
    id: "srv:turn-main",
    serverId: "turn-main",
    serverKind: "turn_completed",
    kind: "agent_job" as const,
    title: "Ditto replied",
    body: "hello",
    // kgId is empty for main memory; the server sends agentId "main".
    threadKey: ":main",
    timestamp: 30,
  }

  it("suppresses a main-conversation reply when main is on screen", () => {
    setNotificationScope("user-1")
    // What ChatFeed now passes: activeAgentID() normalizes null -> "main".
    setVisibleThread("", "main")
    upsertNotification(mainReply)
    expect(notificationList()).toHaveLength(1)
    expect(unreadNotificationCount()).toBe(0)
  })

  it("does NOT suppress it when the visible key omits the main session id", () => {
    setNotificationScope("user-1")
    // The pre-fix behaviour: activeThreadId() ?? "" gave ":" for main.
    setVisibleThread("", "")
    upsertNotification(mainReply)
    expect(unreadNotificationCount()).toBe(1)
  })
})

// Since the private-account encryption rollout the backend stamps a Personal
// Main turn with the owner's canonical graph id, `user_memories_<uid>`, while
// ChatFeed names Personal Main "". Compared raw, the reply you were watching
// lit the bell and its row could not open Main (DITTO-2156, seen on a Pixel).
describe("Personal Main under the server's canonical graph id", () => {
  const frame = (notificationId: string, kgId: string) => ({
    type: "notification",
    data: {
      notificationId,
      kind: "turn_completed",
      title: "Ditto replied",
      body: "hello",
      agentId: "main",
      kgId,
    },
  })

  it("a reply on the Main conversation you are reading arrives read", () => {
    setNotificationScope("user-1")
    const synced: string[][] = []
    setNotificationReadSync((ids) => synced.push(ids))
    // What ChatFeed publishes for Personal Main: graph "" plus the account.
    setVisibleThread("", "main", "user-1")

    ingestSocketNotification(frame("main-reply", "user_memories_user-1"), {
      userId: "user-1",
    })

    expect(notificationList()).toHaveLength(1)
    expect(unreadNotificationCount()).toBe(0)
    expect(notificationPeekQueue()).toEqual([])
    expect(synced).toEqual([["main-reply"]])
    // And the row opens Main, which the client scopes as "".
    expect(notificationList()[0].thread).toEqual({
      graphId: "",
      sessionId: "main",
    })
  })

  it("another account's main graph is a shared graph, not your Main", () => {
    setNotificationScope("user-1")
    setVisibleThread("", "main", "user-1")
    ingestSocketNotification(frame("shared-reply", "user_memories_user-2"), {
      userId: "user-1",
    })
    expect(unreadNotificationCount()).toBe(1)
    expect(notificationList()[0].thread).toEqual({
      graphId: "user_memories_user-2",
      sessionId: "main",
    })
  })

  it("the inbox refresh re-keys a frame that arrived before the uid", () => {
    setNotificationScope("user-1")
    // No uid yet: the canonical id cannot be attributed to anyone.
    ingestSocketNotification(frame("early", "user_memories_user-1"), {
      userId: "",
    })
    expect(notificationList()[0].thread?.graphId).toBe("user_memories_user-1")
    // Every socket frame is followed by an inbox refresh, which runs only with
    // a uid and replaces the server row with the normalized one.
    replaceServerNotifications([
      {
        id: "srv:early",
        serverId: "early",
        serverKind: "turn_completed",
        kind: "agent_job",
        title: "Ditto replied",
        body: "hello",
        threadKey: ":main",
        thread: { graphId: "", sessionId: "main" },
        timestamp: Date.now(),
      },
    ])
    expect(notificationList()).toHaveLength(1)
    expect(notificationList()[0].thread).toEqual({
      graphId: "",
      sessionId: "main",
    })
  })

  it("a Main reply is still news while another chat is on screen", () => {
    setNotificationScope("user-1")
    setVisibleThread("", "thread-2", "user-1")
    ingestSocketNotification(frame("other-thread", "user_memories_user-1"), {
      userId: "user-1",
    })
    expect(unreadNotificationCount()).toBe(1)
  })
})

// A turn notification is ABOUT a conversation, so tapping it must be able to
// open that conversation. The first version shipped without this: the backend
// set no href and v2 selects threads by state, not URL, so the row closed the
// popover and did nothing (reported from testing).
describe("turn notifications carry a thread target", () => {
  it.each([
    { envelope: "company", payload: undefined, expected: "company", unread: 1 },
    { envelope: "company", payload: "", expected: "", unread: 0 },
    { envelope: undefined, payload: undefined, expected: "", unread: 0 },
  ])("resolves graph scope without losing legacy Personal Main: %j", (row) => {
    setVisibleThread("", "main")
    ingestSocketNotification({
      type: "notification",
      graphID: row.envelope,
      data: {
        notificationId: "graph-scope",
        kind: "turn_completed",
        title: "Ditto replied",
        agentId: "main",
        kgId: row.payload,
      },
    })
    expect(notificationList()[0].thread).toEqual({
      graphId: row.expected,
      sessionId: "main",
    })
    expect(unreadNotificationCount()).toBe(row.unread)
  })

  it("a turn_completed frame records the conversation to open", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "notification",
      data: {
        notificationId: "n1",
        kind: "turn_completed",
        title: "Ditto replied",
        agentId: "thread-7",
        kgId: "graph-a",
      },
    })
    expect(notificationList()[0].thread).toEqual({
      graphId: "graph-a",
      sessionId: "thread-7",
    })
  })

  it("the main conversation is carried as the server names it", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "notification",
      data: {
        notificationId: "n2",
        kind: "turn_completed",
        title: "Ditto replied",
        agentId: "main",
        kgId: "",
      },
    })
    // "main" is translated to a null threadId at the ChatFeed boundary; the
    // store keeps what the server sent.
    expect(notificationList()[0].thread).toEqual({
      graphId: "",
      sessionId: "main",
    })
  })

  // A file share also carries an agentId, but it is the SHARER's session —
  // navigating the recipient there would open nothing.
  it("a file share does not become a thread target", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "notification",
      data: {
        notificationId: "n3",
        kind: "file_shared",
        title: "notes.md",
        agentId: "sharers-session",
        kgId: "graph-a",
      },
    })
    expect(notificationList()[0].thread).toBeUndefined()
  })
})

describe("file-organization notifications carry their graph target", () => {
  it("maps a live socket notification before inbox reconciliation", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "notification",
      data: {
        notificationId: "folder-1",
        kind: "folder_merge_suggested",
        title: "File organization suggestions ready",
        kgId: "graph-a",
      },
    })

    expect(notificationList()[0].fileSuggestionTarget).toEqual({
      kgID: "graph-a",
    })
  })

  it("keeps an empty kg id for main memory native payloads", () => {
    expect(
      fileSuggestionTargetFromNotification({
        type: "folder_merge_suggested",
      })
    ).toEqual({ kgID: "" })
  })
})

describe("notificationList — parked workflow runs", () => {
  const parked = (over: Record<string, unknown> = {}) => ({
    type: "notification",
    eventID: "evt-1",
    createdAt: "2026-08-28T05:24:27Z",
    data: {
      kind: "workflow",
      title: "Workflow needs your approval",
      body: '"Hourly AI/ML Paper Digest" paused at step 1 and needs read_links',
      href: "/settings/recipes?r=rec-1&run=run-1",
      refId: "recipe-run:run-1",
      ...over,
    },
  })

  it("routes a parked run to its own kind, not generic system noise", () => {
    setNotificationScope("user-1")
    ingestSocketNotification(parked())
    const [n] = notificationList()
    expect(n.kind).toBe("workflow")
  })

  // A notification you cannot act on is worth about as much as no notification:
  // the whole point is reaching the run that is blocked on you.
  it("carries the deep link to the parked run", () => {
    setNotificationScope("user-1")
    ingestSocketNotification(parked())
    expect(notificationList()[0].href).toBe(
      "/settings/recipes?r=rec-1&run=run-1"
    )
  })

  it.each([
    "javascript:void(0)",
    "data:text/html,x",
    "https://example.com/",
    "//example.com/",
  ])("keeps the alert but not its link to %s", (href) => {
    setNotificationScope("user-1")
    ingestSocketNotification(parked({ href }))
    expect(notificationList()).toHaveLength(1)
    expect(notificationList()[0].href).toBeUndefined()
  })

  // The server sends refId; the ingest previously read only refID, so every
  // server notification fell through to keying on its TITLE.
  it("keys on the server refId so repeated alerts about one run replace each other", () => {
    setNotificationScope("user-1")
    ingestSocketNotification(parked())
    ingestSocketNotification(
      parked({ body: "paused at step 2 and needs execute_agent_job" })
    )
    expect(notificationList()).toHaveLength(1)
    expect(notificationList()[0].body).toContain("step 2")
  })

  it("keeps two different runs as separate rows", () => {
    setNotificationScope("user-1")
    ingestSocketNotification(parked())
    ingestSocketNotification(
      parked({ refId: "recipe-run:run-2", title: "Another workflow" })
    )
    expect(notificationList()).toHaveLength(2)
  })

  // Two alerts with the same title used to collapse into one row.
  it("does not collapse same-titled alerts from different runs", () => {
    setNotificationScope("user-1")
    ingestSocketNotification(parked({ refId: "recipe-run:a" }))
    ingestSocketNotification(parked({ refId: "recipe-run:b" }))
    expect(notificationList()).toHaveLength(2)
  })

  it("still ingests an older payload that sends no refId", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "notification",
      eventID: "evt-9",
      data: { kind: "workflow", title: "Legacy alert", body: "" },
    })
    expect(notificationList()).toHaveLength(1)
    expect(notificationList()[0].kind).toBe("workflow")
  })
})

describe("error entries", () => {
  it("maps the server's error kind to the error bucket", () => {
    expect(kindFromServerKind("error")).toBe("error")
  })

  it("carries an error frame's facts so it opens the same detail on every device", () => {
    setNotificationScope("user-1")
    ingestSocketNotification({
      type: "notification",
      data: {
        notificationId: "row-9",
        type: "error",
        kind: "error",
        title: "Couldn't approve the action",
        body: "It's been logged.",
        severity: "critical",
        resourceType: "error_ref",
        resourceId: "d3k1q8a0p8m2",
        metadata: {
          ref: "d3k1q8a0p8m2",
          code: "approval_failed",
          action: "retry",
          where: "Workflows › approvals",
          status: "500",
          reportable: "true",
          retryable: "true",
          source: "server",
        },
      },
    })
    const [entry] = notificationList()
    expect(entry).toMatchObject({
      id: "srv:row-9",
      serverId: "row-9",
      kind: "error",
      severity: "critical",
      error: {
        ref: "d3k1q8a0p8m2",
        code: "approval_failed",
        action: "retry",
        where: "Workflows › approvals",
        status: 500,
        reportable: true,
        retryable: true,
      },
    })
  })

  it("falls back to the row's resource id for the reference", () => {
    expect(errorDetailFromMetadata({}, "ref-from-resource")).toEqual({
      ref: "ref-from-resource",
      code: undefined,
      action: undefined,
      where: undefined,
      status: undefined,
      reportable: false,
      retryable: false,
    })
  })
})

describe("notificationPreviewText (DITTO-1792)", () => {
  it("reads a server reply preview's math as text", () => {
    expect(
      notificationPreviewText({
        serverKind: "turn_completed",
        body: "Render this: $$\\frac{1}{3}$$ and \\(e^{i\\pi}+1=0\\)",
      })
    ).toBe("Render this: 1/3 and e^(iπ)+1=0")
  })

  it("never shows a code-only server body as its raw fence", () => {
    expect(
      notificationPreviewText({
        serverKind: "turn_completed",
        body: "```js\nconst a = 1\n```",
      })
    ).toBe("")
  })

  it("leaves local toast copy exactly as written", () => {
    const body = "Line one\nLine **two** with $$x$$"
    expect(notificationPreviewText({ body })).toBe(body)
  })

  it("shows a workflow's runs as one row and never hides a question", () => {
    const runFrame = (id: string, minute: number, extra = {}) =>
      ingestSocketNotification({
        type: "notification",
        createdAt: `2026-12-25T10:0${minute}:00Z`,
        data: {
          notificationId: id,
          kind: "workflow_run_finished",
          title: "PR digest",
          body: `Run ${id}`,
          groupKey: "workflow:r1",
          ...extra,
        },
      })
    runFrame("a", 1)
    expect(notificationPeek()?.id).toBe("srv:a")
    // Quiet, while the last one is unread: that one stays the row.
    runFrame("b", 2, { quiet: true })
    expect(notificationList().map((row) => row.id)).toEqual(["srv:a"])
    expect(
      notificationMembers(notificationList()[0]).map((run) => run.id)
    ).toEqual(["srv:b", "srv:a"])
    expect(notificationPeek()?.id).toBe("srv:a")
    expect(unreadNotificationCount()).toBe(1)
    // Once it is read, a quiet run is the row, unread, without popping up.
    markNotificationSeen("srv:a")
    runFrame("c", 3, { quiet: true })
    expect(notificationList().map((row) => row.id)).toEqual(["srv:c"])
    expect(unreadNotificationCount()).toBe(1)
    expect(notificationPeekQueue()).not.toContain("srv:c")

    replaceServerNotifications([
      {
        id: "srv:q",
        serverId: "q",
        kind: "workflow",
        serverKind: "workflow_needs_you",
        title: "PR digest",
        body: "Waiting for your answer",
        timestamp: 1,
        actionable: true,
        groupKey: "workflow:r1",
      },
      {
        id: "srv:c",
        serverId: "c",
        kind: "agent_job",
        title: "PR digest",
        body: "Run c",
        timestamp: 2,
        groupKey: "workflow:r1",
      },
    ])
    expect(notificationList().map((row) => row.id)).toEqual(["srv:c", "srv:q"])
  })

  it("reads a workflow failure as news, not as a closed question", () => {
    ingestSocketNotification({
      type: "notification",
      data: {
        notificationId: "f",
        kind: "workflow_needs_you",
        title: "PR digest has failed 3 times in a row",
        body: "Gmail needs reconnecting",
        groupKey: "workflow:r1",
        metadata: { status: "failed" },
      },
    })
    const row = notificationList()[0]
    expect(row).toMatchObject({ workflowFailed: true, actionable: false })
    expect(canDismissNotification(row)).toBe(true)
  })
})
