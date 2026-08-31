import { beforeEach, describe, expect, it } from "vitest"
import {
  activityIslandNotifications,
  dismissActivityIslandNotification,
  enqueueActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
  resetActivityIslandNotificationsForTests,
  setLiquidActivityIslandAlertsEnabled,
} from "./activityIslandNotifications"

const notification = (id: string) => ({
  id,
  kind: "file_shared",
  eyebrow: "Files",
  title: "Ada shared a file",
  body: "Project notes",
})

describe("activityIslandNotifications", () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetActivityIslandNotificationsForTests()
  })

  it("queues notifications FIFO and deduplicates delivery channels by id", () => {
    expect(enqueueActivityIslandNotification(notification("one"))).toBe(true)
    expect(enqueueActivityIslandNotification(notification("two"))).toBe(true)
    expect(enqueueActivityIslandNotification(notification("one"))).toBe(false)

    expect(activityIslandNotifications().map((item) => item.id)).toEqual([
      "one",
      "two",
    ])

    dismissActivityIslandNotification("one")
    expect(activityIslandNotifications().map((item) => item.id)).toEqual([
      "two",
    ])
  })

  it("persists the liquid-alert preference and clears visible alerts when disabled", () => {
    enqueueActivityIslandNotification(notification("one"))
    setLiquidActivityIslandAlertsEnabled(false)

    expect(liquidActivityIslandAlertsEnabled()).toBe(false)
    expect(activityIslandNotifications()).toEqual([])
    expect(
      window.localStorage.getItem("ditto.notifications.liquid-island")
    ).toBe("false")
  })
})
