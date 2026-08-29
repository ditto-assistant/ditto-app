import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// vi.mock is hoisted above every top-level binding, so the spies have to be
// created INSIDE the factory and read back through the mocked module.
vi.mock("sonner-solid", () => {
  const fn = vi.fn()
  return {
    toast: Object.assign(fn, { error: vi.fn(), warning: vi.fn() }),
  }
})

import { toast } from "sonner-solid"
import { notify } from "./notify"
import {
  resetV2NotificationsForTest,
  setV2NotificationScope,
  v2Notifications,
} from "@/components/v2/v2Notifications"

beforeEach(() => {
  setV2NotificationScope("user-1")
})

afterEach(() => {
  resetV2NotificationsForTest()
  vi.clearAllMocks()
  try {
    localStorage.clear()
  } catch {
    /* jsdom without storage */
  }
})

describe("notify", () => {
  it("defaults to a toast and records nothing", () => {
    notify({ title: "Copied" })
    expect(toast as unknown as ReturnType<typeof vi.fn>).toHaveBeenCalledTimes(
      1
    )
    expect(v2Notifications()).toHaveLength(0)
  })

  it("notification-only records without interrupting", () => {
    notify({ surface: "notification", title: "Report ready", body: "Open it." })
    expect(toast as unknown as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
    expect(v2Notifications()).toHaveLength(1)
    expect(v2Notifications()[0].title).toBe("Report ready")
  })

  it("both interrupts now and keeps it for later", () => {
    notify({ surface: "both", title: "Task finished" })
    expect(toast as unknown as ReturnType<typeof vi.fn>).toHaveBeenCalledTimes(
      1
    )
    expect(v2Notifications()).toHaveLength(1)
  })

  it("routes severity to the matching toast variant", () => {
    notify({ surface: "toast", severity: "critical", title: "Failed" })
    expect(toast.error).toHaveBeenCalledTimes(1)
    notify({ surface: "toast", severity: "warning", title: "Slow" })
    expect(toast.warning).toHaveBeenCalledTimes(1)
  })

  it("a stable id updates in place instead of stacking", () => {
    notify({ id: "job-7", surface: "notification", title: "Running" })
    notify({
      id: "job-7",
      surface: "notification",
      title: "Running",
      body: "Done",
    })
    expect(v2Notifications()).toHaveLength(1)
    expect(v2Notifications()[0].body).toBe("Done")
  })

  it("local entries are prefixed so a server refresh cannot collide with them", () => {
    notify({ id: "job-7", surface: "notification", title: "Running" })
    // `local:` vs the `srv:` prefix durable rows use — replaceV2ServerNotifications
    // wipes every srv: entry, and must never take a local one with it.
    expect(v2Notifications()[0].id).toBe("local:job-7")
  })

  it("without an id, repeated calls stack as separate entries", () => {
    notify({ surface: "notification", title: "One" })
    notify({ surface: "notification", title: "Two" })
    expect(v2Notifications()).toHaveLength(2)
  })
})
