import { afterEach, describe, expect, it } from "vitest"
import {
  clearGenUIDeckIndex,
  deckCardIdForUI,
  registerGenUIDeckCard,
  reviveV2GenUICard,
} from "./genUIDeckIndex"
import {
  clearV2CardSelection,
  showV2Chat,
  v2CardSurfaceView,
  v2SelectedCardID,
} from "./v2CardSurfaceState"

describe("genUIDeckIndex", () => {
  afterEach(() => {
    clearGenUIDeckIndex()
    clearV2CardSelection()
    showV2Chat()
  })

  it("maps a uiId to its deck slot", () => {
    registerGenUIDeckCard("ui_1", "msg:tool:gen_ui")
    expect(deckCardIdForUI("ui_1")).toBe("msg:tool:gen_ui")
  })

  it("revive selects the card and opens the drawer", () => {
    registerGenUIDeckCard("ui_1", "msg:tool:gen_ui")
    reviveV2GenUICard("ui_1")
    expect(v2SelectedCardID()).toBe("msg:tool:gen_ui")
    expect(v2CardSurfaceView()).toBe("cards")
  })

  it("still opens the drawer for an unknown card", () => {
    reviveV2GenUICard("ui_unknown")
    expect(v2SelectedCardID()).toBe("")
    expect(v2CardSurfaceView()).toBe("cards")
  })
})
