import { afterEach, describe, expect, it, vi } from "vitest"
import {
  errorDetailFromMetadata,
  fileSuggestionTargetFromNotification,
  ingestV2SocketNotification,
  markAllV2NotificationsSeen,
  markV2NotificationSeen,
  removeV2Notification,
  replaceV2ServerNotifications,
  resetV2NotificationsForTest,
  setV2NotificationReadSync,
  setV2NotificationScope,
  setV2VisibleThread,
  upsertV2Notification,
  v2KindFromServerKind,
  v2NotificationPeek,
  v2NotificationPeekQueue,
  v2Notifications,
  v2UnreadNotificationCount,
} from "./v2Notifications"

afterEach(() => {
  resetV2NotificationsForTest()
  try {
    localStorage.clear()
  } catch {
    /* jsdom without storage */
  }
})

describe("v2Notifications", () => {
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
      setV2NotificationScope("reader")
      expect(
        v2Notifications()
          .map((entry) => entry.id)
          .sort()
      ).toEqual(["app-updated:2.1.3", "unrelated"])
      expect(v2NotificationPeekQueue()).toEqual([])
    }
  )

  it("keeps a live update actionable in history but never persists it across loads", () => {
    setV2NotificationScope("reader")
    upsertV2Notification({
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
    expect(v2Notifications()).toHaveLength(1)
    expect(v2Notifications()[0].action).toBe("apply_update")
    expect(v2NotificationPeek()?.id).toBe("app-update:pending")
    expect(
      JSON.parse(localStorage.getItem("ditto:v2-notifications-history:reader")!)
    ).toEqual([])
    setV2NotificationScope("other")
    setV2NotificationScope("reader")
    expect(v2Notifications()).toEqual([])
  })

  it("keeps MCP cleanup distinct from general memory suggestions", () => {
    expect(v2KindFromServerKind("mcp_cleanup_suggested")).toBe("mcp")
    expect(v2KindFromServerKind("memory_merge_pending")).toBe("memory")
    expect(v2KindFromServerKind("folder_merge_suggested")).toBe("memory")
  })

  it("prioritizes required durable updates while no-close transient receipts remain FIFO", () => {
    setV2NotificationScope("priority-test")
    upsertV2Notification({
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
    upsertV2Notification({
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
    expect(v2NotificationPeek()?.id).toBe("earlier")
    expect(v2NotificationPeekQueue()).toEqual(["earlier", "receipt"])

    upsertV2Notification({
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
    expect(v2NotificationPeek()?.id).toBe("required-update")
    expect(v2NotificationPeekQueue()).toEqual([
      "required-update",
      "earlier",
      "receipt",
    ])
    expect(v2Notifications().map((entry) => entry.id)).toEqual([
      "required-update",
    ])
  })

  it("counts unread and clears on mark-all-seen", () => {
    setV2NotificationScope("user-1")
    upsertV2Notification({
      id: "a",
      kind: "system",
      title: "One",
      body: "",
      timestamp: 1,
    })
    upsertV2Notification({
      id: "b",
      kind: "system",
      title: "Two",
      body: "",
      timestamp: 2,
    })
    expect(v2UnreadNotificationCount()).toBe(2)
    markAllV2NotificationsSeen()
    expect(v2UnreadNotificationCount()).toBe(0)
    // Newest first.
    expect(v2Notifications().map((entry) => entry.id)).toEqual(
      ["a", "b"].reverse()
    )
  })

  it("a meaningful update makes a seen entry unread again", () => {
    setV2NotificationScope("user-1")
    upsertV2Notification({
      id: "job",
      kind: "agent_job",
      title: "Digest",
      body: "Task running",
      timestamp: 1,
    })
    markAllV2NotificationsSeen()
    expect(v2UnreadNotificationCount()).toBe(0)
    upsertV2Notification({
      id: "job",
      kind: "agent_job",
      title: "Digest",
      body: "Task completed",
      timestamp: 2,
    })
    expect(v2UnreadNotificationCount()).toBe(1)
  })

  it("seen state survives a scope round-trip and never crosses users", () => {
    setV2NotificationScope("user-1")
    upsertV2Notification({
      id: "x",
      kind: "system",
      title: "X",
      body: "",
      timestamp: 1,
    })
    markAllV2NotificationsSeen()

    setV2NotificationScope("user-2")
    upsertV2Notification({
      id: "x",
      kind: "system",
      title: "X",
      body: "",
      timestamp: 1,
    })
    expect(v2UnreadNotificationCount()).toBe(1)

    setV2NotificationScope("user-1")
    upsertV2Notification({
      id: "x",
      kind: "system",
      title: "X",
      body: "",
      timestamp: 1,
    })
    expect(v2UnreadNotificationCount()).toBe(0)
  })

  it("maps socket notification and agent.job events into the feed", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification({
      type: "notification",
      eventID: "7",
      data: {
        kind: "friend",
        title: "New friend request",
        body: "Peyton wants to connect",
      },
    })
    ingestV2SocketNotification(
      {
        type: "agent.job",
        id: "job-9",
        data: { title: "Repo triage", status: "completed" },
      },
      { userId: "user-1" }
    )
    // Untitled envelopes and unrelated event types are ignored.
    ingestV2SocketNotification({ type: "notification", data: {} })
    ingestV2SocketNotification({ type: "message", id: "m1" })

    const titles = v2Notifications().map((entry) => entry.title)
    expect(titles).toContain("New friend request")
    expect(titles).toContain("Repo triage")
    expect(v2Notifications()).toHaveLength(2)
    expect(
      v2Notifications().find((entry) => entry.id === "job:job-9")
    ).toMatchObject({
      href: "/agents",
      taskTarget: undefined,
    })
  })

  it("routes completed conversation summaries into the bell once", () => {
    setV2NotificationScope("user-1")
    const compactedState = {
      currentObjective: "Ship the notification change",
      knowledgeDiff: "The sticky pill is being retired",
      activeConstraints: "Keep the timeline marker",
      summary: "Compaction remains available from conversation history.",
    }
    const completed = {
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
        compactedState,
      },
    }

    ingestV2SocketNotification({
      ...completed,
      status: "running",
      data: { ...completed.data, status: "running" },
    })
    expect(v2Notifications()).toHaveLength(0)

    ingestV2SocketNotification(completed)
    ingestV2SocketNotification(completed)

    expect(v2Notifications()).toEqual([
      expect.objectContaining({
        id: "compaction:app_graph_owner:thread-7:17",
        kind: "memory",
        serverKind: "thread_compacted",
        title: "Conversation summarized",
        body: "Ditto folded 12 earlier turns into a working summary.",
        threadKey: "app_graph_owner:thread-7",
        thread: { graphId: "app_graph_owner", sessionId: "thread-7" },
        timestamp: Date.parse("2026-09-11T14:59:00Z"),
      }),
    ])
    expect(v2UnreadNotificationCount()).toBe(1)
  })

  it("only scopes live task navigation with an authoritative graph id", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification(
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

    expect(v2Notifications()[0]).toMatchObject({
      href: "/agents",
      taskTarget: {
        jobId: "job-10",
        userId: "user-1",
        kgID: "graph-b",
      },
    })
  })

  it("removes an entry when its card resolves", () => {
    setV2NotificationScope("user-1")
    upsertV2Notification({
      id: "genui:1",
      kind: "gen_ui",
      title: "Card",
      body: "Needs you",
      timestamp: 1,
      cardUI: "ui-1",
    })
    removeV2Notification("genui:1")
    expect(v2Notifications()).toHaveLength(0)
  })
})

describe("durable server notifications", () => {
  const serverEntry = (
    overrides: Partial<Parameters<typeof upsertV2Notification>[0]> = {}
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

  it("pushes a durable read to the server when marking all seen", () => {
    setV2NotificationScope("user-1")
    const synced: string[][] = []
    setV2NotificationReadSync((ids) => synced.push(ids))

    upsertV2Notification(serverEntry())
    // A local (Gen UI) entry has no serverId and must NOT be sent — there is
    // no row for it and the POST would 404.
    upsertV2Notification({
      id: "local:card",
      kind: "gen_ui",
      title: "Card",
      body: "",
      timestamp: 11,
    })

    markAllV2NotificationsSeen()
    expect(synced).toEqual([["n1"]])
    expect(v2UnreadNotificationCount()).toBe(0)
  })

  it("marks a single entry seen and syncs only that one", () => {
    setV2NotificationScope("user-1")
    const synced: string[][] = []
    setV2NotificationReadSync((ids) => synced.push(ids))

    upsertV2Notification(serverEntry())
    upsertV2Notification(serverEntry({ id: "srv:n2", serverId: "n2" }))
    expect(v2UnreadNotificationCount()).toBe(2)

    markV2NotificationSeen("srv:n1")
    expect(synced).toEqual([["n1"]])
    expect(v2UnreadNotificationCount()).toBe(1)
  })

  it("replaces server entries wholesale but leaves local ones alone", () => {
    setV2NotificationScope("user-1")
    upsertV2Notification({
      id: "local:card",
      kind: "gen_ui",
      title: "Card",
      body: "",
      timestamp: 1,
    })
    upsertV2Notification(serverEntry())

    // A refetch after the row was dismissed on another device: it must
    // disappear here too rather than linger as a ghost.
    replaceV2ServerNotifications([
      { ...serverEntry({ id: "srv:n2", serverId: "n2", title: "Newer" }) },
    ])

    expect(
      v2Notifications()
        .map((entry) => entry.id)
        .sort()
    ).toEqual(["local:card", "srv:n2"])
  })

  it("a row the server already marked read does not light the badge", () => {
    setV2NotificationScope("user-1")
    replaceV2ServerNotifications([
      serverEntry({ done: true }),
      serverEntry({ id: "srv:n2", serverId: "n2", title: "Unread" }),
    ])
    // Only the genuinely unread one counts — otherwise reading on your laptop
    // would leave the badge lit on your phone.
    expect(v2UnreadNotificationCount()).toBe(1)
  })

  it("maps server kinds onto the panel's icon families", () => {
    expect(v2KindFromServerKind("agent_job_failed")).toBe("agent_job")
    expect(v2KindFromServerKind("turn_completed")).toBe("agent_job")
    expect(v2KindFromServerKind("friend_request")).toBe("friend")
    expect(v2KindFromServerKind("file_shared")).toBe("share")
    expect(v2KindFromServerKind("folder_merge_suggested")).toBe("memory")
    // An unknown kind degrades rather than disappearing.
    expect(v2KindFromServerKind("something_new_from_the_server")).toBe("system")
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
    setV2NotificationScope("user-1")
    const synced: string[][] = []
    setV2NotificationReadSync((ids) => synced.push(ids))
    setV2VisibleThread("graph-a", "thread-1")

    upsertV2Notification(reply("graph-a:thread-1"))

    // Still in the history — but never as an unread badge.
    expect(v2Notifications()).toHaveLength(1)
    expect(v2UnreadNotificationCount()).toBe(0)
    // And the read is pushed, so the badge stays clear on other devices too.
    expect(synced).toEqual([["turn-graph-a:thread-1"]])
  })

  it("a reply on a DIFFERENT thread is unread", () => {
    setV2NotificationScope("user-1")
    setV2VisibleThread("graph-a", "thread-1")
    upsertV2Notification(reply("graph-a:thread-2"))
    expect(v2UnreadNotificationCount()).toBe(1)
  })

  it("a reply on a hidden browser tab stays unread", () => {
    setV2VisibleThread("graph-a", "thread-1")
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    try {
      upsertV2Notification(reply("graph-a:thread-1"))
      expect(v2UnreadNotificationCount()).toBe(1)
    } finally {
      visibility.mockRestore()
    }
  })

  it("a reply that lands while you are off a conversation is unread", () => {
    setV2NotificationScope("user-1")
    // Files, Settings, Memories — anywhere that is not a chat.
    setV2VisibleThread("", "")
    upsertV2Notification(reply("graph-a:thread-1"))
    expect(v2UnreadNotificationCount()).toBe(1)
  })

  it("only turn_completed is suppressed — a friend request still counts", () => {
    setV2NotificationScope("user-1")
    setV2VisibleThread("graph-a", "thread-1")
    upsertV2Notification({
      id: "srv:friend",
      serverId: "friend",
      serverKind: "friend_request",
      kind: "friend",
      title: "alex sent you a friend request",
      body: "",
      threadKey: "graph-a:thread-1",
      timestamp: 21,
    })
    expect(v2UnreadNotificationCount()).toBe(1)
  })
})

describe("socket notification identity", () => {
  it("keys a server alert by refId, not by its title", () => {
    setV2NotificationScope("user-1")
    // Two alerts with the SAME title and different refs must stay two rows.
    // The client originally read `refID` while the server sends `refId`, so
    // both fell through to the title and collapsed into one.
    ingestV2SocketNotification({
      type: "notification",
      data: { title: "Workflow needs you", body: "Run A", refId: "run-a" },
    })
    ingestV2SocketNotification({
      type: "notification",
      data: { title: "Workflow needs you", body: "Run B", refId: "run-b" },
    })
    expect(v2Notifications()).toHaveLength(2)
  })

  it("still accepts the legacy refID spelling", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification({
      type: "notification",
      data: { title: "Legacy", refID: "legacy-1" },
    })
    expect(v2Notifications()[0].id).toBe("srv:legacy-1")
  })

  it("notificationId wins over any ref", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification({
      type: "notification",
      data: { title: "Durable", notificationId: "row-1", refId: "ignored" },
    })
    expect(v2Notifications()[0].id).toBe("srv:row-1")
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
    setV2NotificationScope("user-1")
    // What ChatFeed now passes: activeAgentID() normalizes null -> "main".
    setV2VisibleThread("", "main")
    upsertV2Notification(mainReply)
    expect(v2Notifications()).toHaveLength(1)
    expect(v2UnreadNotificationCount()).toBe(0)
  })

  it("does NOT suppress it when the visible key omits the main session id", () => {
    setV2NotificationScope("user-1")
    // The pre-fix behaviour: activeThreadId() ?? "" gave ":" for main.
    setV2VisibleThread("", "")
    upsertV2Notification(mainReply)
    expect(v2UnreadNotificationCount()).toBe(1)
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
    setV2VisibleThread("", "main")
    ingestV2SocketNotification({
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
    expect(v2Notifications()[0].thread).toEqual({
      graphId: row.expected,
      sessionId: "main",
    })
    expect(v2UnreadNotificationCount()).toBe(row.unread)
  })

  it("a turn_completed frame records the conversation to open", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification({
      type: "notification",
      data: {
        notificationId: "n1",
        kind: "turn_completed",
        title: "Ditto replied",
        agentId: "thread-7",
        kgId: "graph-a",
      },
    })
    expect(v2Notifications()[0].thread).toEqual({
      graphId: "graph-a",
      sessionId: "thread-7",
    })
  })

  it("the main conversation is carried as the server names it", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification({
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
    expect(v2Notifications()[0].thread).toEqual({
      graphId: "",
      sessionId: "main",
    })
  })

  // A file share also carries an agentId, but it is the SHARER's session —
  // navigating the recipient there would open nothing.
  it("a file share does not become a thread target", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification({
      type: "notification",
      data: {
        notificationId: "n3",
        kind: "file_shared",
        title: "notes.md",
        agentId: "sharers-session",
        kgId: "graph-a",
      },
    })
    expect(v2Notifications()[0].thread).toBeUndefined()
  })
})

describe("file-organization notifications carry their graph target", () => {
  it("maps a live socket notification before inbox reconciliation", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification({
      type: "notification",
      data: {
        notificationId: "folder-1",
        kind: "folder_merge_suggested",
        title: "File organization suggestions ready",
        kgId: "graph-a",
      },
    })

    expect(v2Notifications()[0].fileSuggestionTarget).toEqual({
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

describe("v2Notifications — parked workflow runs", () => {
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
    setV2NotificationScope("user-1")
    ingestV2SocketNotification(parked())
    const [n] = v2Notifications()
    expect(n.kind).toBe("workflow")
  })

  // A notification you cannot act on is worth about as much as no notification:
  // the whole point is reaching the run that is blocked on you.
  it("carries the deep link to the parked run", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification(parked())
    expect(v2Notifications()[0].href).toBe(
      "/settings/recipes?r=rec-1&run=run-1"
    )
  })

  // The server sends refId; the ingest previously read only refID, so every
  // server notification fell through to keying on its TITLE.
  it("keys on the server refId so repeated alerts about one run replace each other", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification(parked())
    ingestV2SocketNotification(
      parked({ body: "paused at step 2 and needs execute_agent_job" })
    )
    expect(v2Notifications()).toHaveLength(1)
    expect(v2Notifications()[0].body).toContain("step 2")
  })

  it("keeps two different runs as separate rows", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification(parked())
    ingestV2SocketNotification(
      parked({ refId: "recipe-run:run-2", title: "Another workflow" })
    )
    expect(v2Notifications()).toHaveLength(2)
  })

  // Two alerts with the same title used to collapse into one row.
  it("does not collapse same-titled alerts from different runs", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification(parked({ refId: "recipe-run:a" }))
    ingestV2SocketNotification(parked({ refId: "recipe-run:b" }))
    expect(v2Notifications()).toHaveLength(2)
  })

  it("still ingests an older payload that sends no refId", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification({
      type: "notification",
      eventID: "evt-9",
      data: { kind: "workflow", title: "Legacy alert", body: "" },
    })
    expect(v2Notifications()).toHaveLength(1)
    expect(v2Notifications()[0].kind).toBe("workflow")
  })
})

describe("error entries", () => {
  it("maps the server's error kind to the error bucket", () => {
    expect(v2KindFromServerKind("error")).toBe("error")
  })

  it("carries an error frame's facts so it opens the same detail on every device", () => {
    setV2NotificationScope("user-1")
    ingestV2SocketNotification({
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
    const [entry] = v2Notifications()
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
