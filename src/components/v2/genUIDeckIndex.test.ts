import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  clearGenUIDeckIndex,
  deckCardIdForUI,
  registerGenUIDeckCard,
  reviveV2GenUICard,
} from "./genUIDeckIndex"
import { closeV2CardModal, v2OpenCardModalID } from "./v2CardModal"
import {
  resetV2NotificationsForTest,
  v2NotificationsPopoverOpen,
} from "./v2Notifications"

describe("genUIDeckIndex", () => {
  afterEach(() => {
    clearGenUIDeckIndex()
    closeV2CardModal()
    resetV2NotificationsForTest()
  })

  it("maps a uiId to its deck slot", () => {
    registerGenUIDeckCard("ui_1", "msg:tool:gen_ui")
    expect(deckCardIdForUI("ui_1")).toBe("msg:tool:gen_ui")
  })

  it("revive opens the card as a modal over the conversation", () => {
    registerGenUIDeckCard("ui_1", "msg:tool:gen_ui")
    reviveV2GenUICard("ui_1")
    flush()
    expect(v2OpenCardModalID()).toBe("msg:tool:gen_ui")
    expect(v2NotificationsPopoverOpen()).toBe(false)
  })

  it("falls back to the notifications popover for an unknown card", () => {
    reviveV2GenUICard("ui_unknown")
    flush()
    expect(v2OpenCardModalID()).toBe("")
    expect(v2NotificationsPopoverOpen()).toBe(true)
  })
})
