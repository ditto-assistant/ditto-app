import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ChatSocketEventSchema } from "@/api/chatSocket"
import { eventGraphID } from "./chatSocketBridge"
import {
  activeBackgroundTask,
  parseBackgroundTaskStatus,
  recordBackgroundTaskStatus,
  resetBackgroundTaskStatus,
  STALE_BACKGROUND_TASK_MS,
} from "./backgroundTaskStatus"

describe("backgroundTaskStatus", () => {
  afterEach(() => {
    resetBackgroundTaskStatus()
    flush()
    vi.useRealTimers()
  })

  it("parses valid active and idle payloads and rejects malformed frames", () => {
    expect(
      parseBackgroundTaskStatus({ activeCount: 2, label: "Checking deploy" })
    ).toEqual({ activeCount: 2, label: "Checking deploy" })

    expect(
      parseBackgroundTaskStatus({ activeCount: 0, label: "ignored" })
    ).toEqual({ activeCount: 0, label: "" })

    expect(parseBackgroundTaskStatus(null)).toBeNull()
    expect(parseBackgroundTaskStatus({ activeCount: -1 })).toBeNull()
    expect(parseBackgroundTaskStatus({ activeCount: "1" })).toBeNull()
  })

  it("clamps overly long labels and collapses whitespace", () => {
    const long = `  ${"a".repeat(120)}\n\tmore  `
    const parsed = parseBackgroundTaskStatus({ activeCount: 1, label: long })
    expect(parsed?.label.length).toBeLessThanOrEqual(80)
  })

  it("tracks status per (graphId, sessionId) and clears when activeCount reaches 0", () => {
    recordBackgroundTaskStatus("thread-1", "kg-a", {
      activeCount: 1,
      label: "Researching options",
    })
    recordBackgroundTaskStatus("thread-1", "kg-b", {
      activeCount: 1,
      label: "Watching build",
    })
    flush()

    expect(activeBackgroundTask("thread-1", "kg-a")).toMatchObject({
      activeCount: 1,
      label: "Researching options",
    })
    expect(activeBackgroundTask("thread-1", "kg-b")).toMatchObject({
      activeCount: 1,
      label: "Watching build",
    })
    expect(activeBackgroundTask("thread-2", "kg-a")).toBeNull()

    recordBackgroundTaskStatus("thread-1", "kg-a", { activeCount: 0 })
    flush()
    expect(activeBackgroundTask("thread-1", "kg-a")).toBeNull()
    expect(activeBackgroundTask("thread-1", "kg-b")).toMatchObject({
      activeCount: 1,
      label: "Watching build",
    })
  })

  it("expires a stale active entry if its terminal zero-count frame is lost", () => {
    vi.useFakeTimers()
    recordBackgroundTaskStatus("thread-1", "kg-a", {
      activeCount: 1,
      label: "Checking deploy",
    })
    flush()
    expect(activeBackgroundTask("thread-1", "kg-a")).toMatchObject({
      activeCount: 1,
      label: "Checking deploy",
    })

    // Refreshing with the same count and label extends the deadline.
    vi.advanceTimersByTime(STALE_BACKGROUND_TASK_MS / 2)
    recordBackgroundTaskStatus("thread-1", "kg-a", {
      activeCount: 1,
      label: "Checking deploy",
    })
    flush()

    vi.advanceTimersByTime(STALE_BACKGROUND_TASK_MS / 2 + 1)
    flush()
    expect(activeBackgroundTask("thread-1", "kg-a")).not.toBeNull()

    // Once a full stale window elapses with no further update, it clears reactively.
    vi.advanceTimersByTime(STALE_BACKGROUND_TASK_MS / 2)
    flush()
    expect(activeBackgroundTask("thread-1", "kg-a")).toBeNull()
  })

  it("ignores an expired entry on read even if browser timer throttling delayed the callback", () => {
    const start = 1_700_000_000_000
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start)
    try {
      recordBackgroundTaskStatus("thread-1", "kg-a", {
        activeCount: 1,
        label: "Checking deploy",
      })
      flush()
      expect(activeBackgroundTask("thread-1", "kg-a")).not.toBeNull()

      nowSpy.mockReturnValue(start + STALE_BACKGROUND_TASK_MS)
      expect(activeBackgroundTask("thread-1", "kg-a")).toBeNull()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it("resolves graph scope from payload or metadata when top-level graphID is omitted", () => {
    const fromData = ChatSocketEventSchema.parse({
      type: "background.task.status",
      threadID: "thread-9",
      data: { activeCount: 1, label: "Checking logs", graphID: "kg-from-data" },
    })
    recordBackgroundTaskStatus(
      "thread-9",
      eventGraphID(fromData),
      fromData.data
    )
    const fromMetadata = ChatSocketEventSchema.parse({
      type: "background.task.status",
      threadID: "thread-9",
      metadata: { graphID: "kg-from-meta" },
      data: { activeCount: 1, label: "Checking metrics" },
    })
    recordBackgroundTaskStatus(
      "thread-9",
      eventGraphID(fromMetadata),
      fromMetadata.data
    )
    flush()

    expect(activeBackgroundTask("thread-9", "kg-from-data")).toMatchObject({
      activeCount: 1,
      label: "Checking logs",
    })
    expect(activeBackgroundTask("thread-9", "kg-from-meta")).toMatchObject({
      activeCount: 1,
      label: "Checking metrics",
    })
    expect(activeBackgroundTask("thread-9", "")).toBeNull()
  })

  it("clears all entries on account reset", () => {
    recordBackgroundTaskStatus("main", "", {
      activeCount: 1,
      label: "Working in the background",
    })
    flush()
    expect(activeBackgroundTask("main", "")).not.toBeNull()
    resetBackgroundTaskStatus()
    flush()
    expect(activeBackgroundTask("main", "")).toBeNull()
  })
})
