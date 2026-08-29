import { afterEach, describe, expect, it } from "vitest"
import {
  ingestV2SocketNotification,
  markAllV2NotificationsSeen,
  removeV2Notification,
  resetV2NotificationsForTest,
  setV2NotificationScope,
  upsertV2Notification,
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
    ingestV2SocketNotification({
      type: "agent.job",
      id: "job-9",
      data: { title: "Repo triage", status: "completed" },
    })
    // Untitled envelopes and unrelated event types are ignored.
    ingestV2SocketNotification({ type: "notification", data: {} })
    ingestV2SocketNotification({ type: "message", id: "m1" })

    const titles = v2Notifications().map((entry) => entry.title)
    expect(titles).toContain("New friend request")
    expect(titles).toContain("Repo triage")
    expect(v2Notifications()).toHaveLength(2)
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
