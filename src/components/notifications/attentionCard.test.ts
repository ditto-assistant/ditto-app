import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  notificationList as notificationListSignal,
  notificationPeekQueue as notificationPeekQueueSignal,
  removeChatCards,
  resetNotificationsForTest,
  setNotificationScope,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { genUICardNotification } from "./attentionCard"

const notificationList = () => (flush(), notificationListSignal())
const notificationPeekQueue = () => (flush(), notificationPeekQueueSignal())

const card = (
  overrides: Partial<Parameters<typeof genUICardNotification>[0]>
) =>
  genUICardNotification({
    id: "genui:ui-1",
    title: "Tell us what you enjoy",
    status: "Needs you",
    uiId: "ui-1",
    fresh: false,
    now: 10_000,
    ...overrides,
  })

afterEach(() => {
  resetNotificationsForTest()
  flush()
})

describe("genUICardNotification", () => {
  it("keeps the card's arrival time instead of the load time", () => {
    expect(card({ arrivedAt: 4_000 }).timestamp).toBe(4_000)
    expect(card({ arrivedAt: Number.NaN }).timestamp).toBe(10_000)
    expect(card({ arrivedAt: undefined }).timestamp).toBe(10_000)
    // A clock-skewed future stamp would read as "in 5s"; clamp it.
    expect(card({ arrivedAt: 15_000 }).timestamp).toBe(10_000)
  })

  it("does not pop a toast for a card rehydrated on load", () => {
    setNotificationScope("user-1")
    upsertNotification(card({ arrivedAt: 4_000, fresh: false }))

    expect(notificationList()).toHaveLength(1)
    expect(notificationList()[0]).toMatchObject({
      kind: "gen_ui",
      body: "Needs you",
      timestamp: 4_000,
    })
    expect(notificationPeekQueue()).toEqual([])
  })

  it("still pops a toast for a card that arrives while the feed is open", () => {
    setNotificationScope("user-1")
    upsertNotification(card({ arrivedAt: 9_000, fresh: true }))

    expect(notificationPeekQueue()).toEqual(["genui:ui-1"])
  })

  it("leaves the list with the chat it was asked in", () => {
    setNotificationScope("user-1")
    const chat = { graphId: "", sessionId: "gone", pairId: "pair" }
    upsertNotification(card({ chat }))
    upsertNotification(
      card({
        id: "genui:ui-2",
        uiId: "ui-2",
        chat: { ...chat, sessionId: "kept" },
      })
    )
    removeChatCards("space", "gone")
    expect(notificationList()).toHaveLength(2)
    removeChatCards("", "gone")
    expect(notificationList().map(({ id }) => id)).toEqual(["genui:ui-2"])
  })
})
