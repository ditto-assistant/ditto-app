import { afterEach, describe, expect, it } from "vitest"
import {
  clearMobileNavHistoryEntry,
  isMobileHomeHistoryState,
  isMobileStageHistoryState,
  markMobileHomeHistoryEntry,
  MOBILE_NAV_STATE_KEY,
  planMobileAwareHistoryStep,
  pushMobileStageHistoryEntry,
} from "./mobileHomeHistory"

describe("mobileHomeHistory", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/")
  })

  it("leaves desktop history steps untouched when no mobile nav state is present", () => {
    expect(
      planMobileAwareHistoryStep({
        current: "/chat/agent-a",
        desired: "/chat/agent-b",
        normalize: false,
        entryState: { _depth: 1 },
      })
    ).toEqual({ kind: "navigate", replace: false })
  })

  it("pushes one stage entry when leaving mobile home and replaces on subsequent chat switches", () => {
    expect(
      planMobileAwareHistoryStep({
        current: "/",
        desired: "/chat/agent-a",
        normalize: false,
        entryState: { [MOBILE_NAV_STATE_KEY]: "home", _depth: 0 },
      })
    ).toEqual({
      kind: "navigate",
      replace: false,
      state: { [MOBILE_NAV_STATE_KEY]: "stage" },
    })

    expect(
      planMobileAwareHistoryStep({
        current: "/chat/agent-a",
        desired: "/chat/agent-b",
        normalize: false,
        entryState: { [MOBILE_NAV_STATE_KEY]: "stage", _depth: 1 },
      })
    ).toEqual({
      kind: "navigate",
      replace: true,
      state: { [MOBILE_NAV_STATE_KEY]: "stage" },
    })
  })

  it("preserves Settings single-entry push/back above mobile home or stage", () => {
    const enter = planMobileAwareHistoryStep({
      current: "/chat/agent-a",
      desired: "/settings/general",
      normalize: false,
      entryState: { [MOBILE_NAV_STATE_KEY]: "stage" },
    })
    expect(enter).toEqual({
      kind: "navigate",
      replace: false,
      state: { dittoSettingsReturn: "/chat/agent-a" },
    })
  })

  it("tags home and pushes a single stage entry above home without double-pushing", () => {
    window.history.replaceState({ _depth: 2 }, "", "/")
    markMobileHomeHistoryEntry()
    expect(isMobileHomeHistoryState(window.history.state)).toBe(true)
    expect((window.history.state as { _depth?: number })._depth).toBe(2)

    expect(pushMobileStageHistoryEntry()).toBe(true)
    expect(isMobileStageHistoryState(window.history.state)).toBe(true)
    expect((window.history.state as { _depth?: number })._depth).toBe(3)

    // Calling again while already on stage must not push a second entry.
    expect(pushMobileStageHistoryEntry()).toBe(false)
  })

  it("ignores mobile tags when mobileViewport is false and clears tags on desktop resize", () => {
    window.history.replaceState({ _depth: 1 }, "", "/")
    markMobileHomeHistoryEntry()
    expect(isMobileHomeHistoryState(window.history.state)).toBe(true)

    expect(
      planMobileAwareHistoryStep({
        current: "/chat/agent-a",
        desired: "/chat/agent-b",
        normalize: false,
        entryState: { [MOBILE_NAV_STATE_KEY]: "stage", _depth: 2 },
        mobileViewport: false,
      })
    ).toEqual({ kind: "navigate", replace: false })

    clearMobileNavHistoryEntry()
    expect(isMobileHomeHistoryState(window.history.state)).toBe(false)
    expect((window.history.state as { _depth?: number })._depth).toBe(1)
  })
})
