import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  clearGenUIDeckIndex,
  deckCardIdForUI,
  registerGenUIDeckCard,
  reviveGenUICard,
} from "./genUIDeckIndex"
import { closeCardModal, openCardModalID } from "./cardModal"
import {
  notificationsPopoverOpen,
  resetNotificationsForTest,
} from "../notifications/notificationList"

describe("genUIDeckIndex", () => {
  afterEach(() => {
    clearGenUIDeckIndex()
    closeCardModal()
    resetNotificationsForTest()
  })

  it("maps a uiId to its deck slot", () => {
    registerGenUIDeckCard("ui_1", "msg:tool:gen_ui")
    expect(deckCardIdForUI("ui_1")).toBe("msg:tool:gen_ui")
  })

  it("revive opens the card as a modal over the conversation", () => {
    registerGenUIDeckCard("ui_1", "msg:tool:gen_ui")
    reviveGenUICard("ui_1")
    flush()
    expect(openCardModalID()).toBe("msg:tool:gen_ui")
    expect(notificationsPopoverOpen()).toBe(false)
  })

  it("falls back to the notifications popover for an unknown card", () => {
    reviveGenUICard("ui_unknown")
    flush()
    expect(openCardModalID()).toBe("")
    expect(notificationsPopoverOpen()).toBe(true)
  })
})
