import { afterEach, describe, expect, it } from "vitest"
import {
  clearMobileNavHistoryEntry,
  isMobileDrillHistoryState,
  isMobileHomeHistoryState,
  isMobileSidebarHistoryState,
  isMobileStageHistoryState,
  markMobileHomeHistoryEntry,
  MOBILE_NAV_STATE_KEY,
  planMobileAwareHistoryStep,
  pushMobileDrillHistoryEntry,
  pushMobileStageHistoryEntry,
} from "./mobileHomeHistory"

describe("mobileHomeHistory", () => {
  it("keeps Code under a mobile PR queue and consumes it on Back", () => {
    const common = { normalize: false, mobileViewport: true, personalPR: true }
    const first = planMobileAwareHistoryStep({
      ...common,
      entryState: { [MOBILE_NAV_STATE_KEY]: "stage" },
      current: "/code",
      desired: "/chat/pr1",
    })
    expect(first).toMatchObject({
      kind: "navigate",
      replace: false,
      state: { prReturn: "/code" },
    })
    if (first.kind !== "navigate") throw new Error()
    const next = planMobileAwareHistoryStep({
      ...common,
      entryState: first.state,
      current: "/chat/pr1",
      desired: "/chat/pr2",
    })
    expect(next).toMatchObject({
      kind: "navigate",
      replace: true,
      state: { prReturn: "/code" },
    })
    if (next.kind !== "navigate") throw new Error()
    expect(
      planMobileAwareHistoryStep({
        ...common,
        personalPR: false,
        entryState: next.state,
        current: "/chat/pr2",
        desired: "/code",
      })
    ).toEqual({ kind: "back" })
  })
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

  it("supports a drill layer between home and stage for chat apps and agent history", () => {
    window.history.replaceState({ _depth: 1 }, "", "/")
    markMobileHomeHistoryEntry()
    expect(isMobileSidebarHistoryState(window.history.state)).toBe(true)

    expect(pushMobileDrillHistoryEntry()).toBe(true)
    expect(isMobileDrillHistoryState(window.history.state)).toBe(true)
    expect(isMobileSidebarHistoryState(window.history.state)).toBe(true)
    expect((window.history.state as { _depth?: number })._depth).toBe(2)

    // Pushing drill again while already drilled is a no-op.
    expect(pushMobileDrillHistoryEntry()).toBe(false)

    // Opening a chat from a drilled list pushes stage above drill.
    expect(pushMobileStageHistoryEntry()).toBe(true)
    expect(isMobileStageHistoryState(window.history.state)).toBe(true)
    expect((window.history.state as { _depth?: number })._depth).toBe(3)

    // URL normalization on drill preserves drill; normal navigation pushes stage.
    expect(
      planMobileAwareHistoryStep({
        current: "/?graph=main",
        desired: "/",
        normalize: true,
        entryState: { [MOBILE_NAV_STATE_KEY]: "drill", _depth: 2 },
      })
    ).toEqual({
      kind: "navigate",
      replace: true,
      state: { [MOBILE_NAV_STATE_KEY]: "drill" },
    })

    expect(
      planMobileAwareHistoryStep({
        current: "/",
        desired: "/chat/tg-1",
        normalize: false,
        entryState: { [MOBILE_NAV_STATE_KEY]: "drill", _depth: 2 },
      })
    ).toEqual({
      kind: "navigate",
      replace: false,
      state: { [MOBILE_NAV_STATE_KEY]: "stage" },
    })
  })
})
