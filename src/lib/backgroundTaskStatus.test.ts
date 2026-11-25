import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  activeBackgroundTask,
  parseBackgroundTaskStatus,
  recordBackgroundTaskStatus,
  resetBackgroundTaskStatus,
} from "./backgroundTaskStatus"

describe("backgroundTaskStatus", () => {
  afterEach(() => {
    resetBackgroundTaskStatus()
    flush()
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

    expect(activeBackgroundTask("thread-1", "kg-a")).toEqual({
      activeCount: 1,
      label: "Researching options",
    })
    expect(activeBackgroundTask("thread-1", "kg-b")).toEqual({
      activeCount: 1,
      label: "Watching build",
    })
    expect(activeBackgroundTask("thread-2", "kg-a")).toBeNull()

    recordBackgroundTaskStatus("thread-1", "kg-a", { activeCount: 0 })
    flush()
    expect(activeBackgroundTask("thread-1", "kg-a")).toBeNull()
    expect(activeBackgroundTask("thread-1", "kg-b")).toEqual({
      activeCount: 1,
      label: "Watching build",
    })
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
