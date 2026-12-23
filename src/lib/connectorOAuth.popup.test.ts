import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CONNECTOR_OAUTH_POPUP_DONE_KEY,
  connectorOAuthRedirectUri,
  isConnectorOAuthPopupTab,
  onConnectorOAuthPopupDone,
  openConnectorOAuthPopup,
  savePendingConnectorOAuth,
  savePopupConnectorOAuth,
  takePendingConnectorOAuth,
  takePopupConnectorOAuth,
} from "./connectorOAuth"

// DITTO-2778: during setup a chat app's authorize page opens in a pop-out,
// which cannot read this tab's sessionStorage and is cut off from it by COOP.

const AUTHORIZE = "https://slack.com/oauth/v2/authorize?client_id=x&state=s-1"

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("pop-out pending state", () => {
  it("is read once, by the callback for its own OAuth state", () => {
    expect(
      savePopupConnectorOAuth("slack", AUTHORIZE, { state: "encrypted" })
    ).toBe(true)
    // Another authorization's callback cannot take it.
    expect(takePendingConnectorOAuth("slack", "s-2")).toBeNull()
    expect(takePendingConnectorOAuth("slack", "s-1")).toEqual({
      state: "encrypted",
      popup: true,
    })
    // Single-use.
    expect(takePendingConnectorOAuth("slack", "s-1")).toBeNull()
  })

  it("expires like the backend's challenge", () => {
    vi.useFakeTimers()
    savePopupConnectorOAuth("slack", AUTHORIZE, { state: "encrypted" })
    vi.advanceTimersByTime(10 * 60_000 + 1)
    expect(takePendingConnectorOAuth("slack", "s-1")).toBeNull()
  })

  it("lets the pop-out's own authorization win over a copied same-tab entry", () => {
    // window.open copies the opener's sessionStorage: an abandoned same-tab
    // entry can sit in the pop-out beside its bound state.
    savePendingConnectorOAuth("slack", { state: "same-tab" })
    savePopupConnectorOAuth("slack", AUTHORIZE, { state: "pop-out" })
    expect(takePendingConnectorOAuth("slack", "s-1")).toEqual({
      state: "pop-out",
      popup: true,
    })
    expect(isConnectorOAuthPopupTab("slack")).toBe(true)
    // The copied entry went with it.
    expect(takePendingConnectorOAuth("slack", "s-1")).toBeNull()
  })

  it("leaves a same-tab trip as it was", () => {
    savePendingConnectorOAuth("slack", { state: "same-tab" })
    savePopupConnectorOAuth("slack", AUTHORIZE, { state: "pop-out" })
    // Another authorization's callback: this tab's own trip, not a pop-out.
    expect(takePendingConnectorOAuth("slack", "s-other")).toEqual({
      state: "same-tab",
    })
    expect(isConnectorOAuthPopupTab("slack")).toBe(false)
  })

  it("lets a callback without state claim no pop-out, in any tab", () => {
    // Another tab's (or an abandoned) pop-out attempt for the same provider.
    savePopupConnectorOAuth("slack", AUTHORIZE, { state: "pop-out" })
    // A provider error that dropped `state` cannot be bound to it.
    expect(takePopupConnectorOAuth("slack", "")).toBeNull()
    expect(takePendingConnectorOAuth("slack", "")).toBeNull()
    // This tab is not marked a pop-out, and the attempt is still there for
    // the pop-out whose callback does carry the state.
    expect(isConnectorOAuthPopupTab("slack")).toBe(false)
    expect(takePopupConnectorOAuth("slack", "s-1")).toEqual({
      state: "pop-out",
      popup: true,
    })
  })

  it("forgets this tab was a pop-out once it starts its own same-tab trip", () => {
    savePopupConnectorOAuth("slack", AUTHORIZE, { state: "pop-out" })
    expect(takePopupConnectorOAuth("slack", "s-1")).not.toBeNull()
    expect(isConnectorOAuthPopupTab("slack")).toBe(true)
    // A callback that could not close itself, then a same-tab connect here.
    savePendingConnectorOAuth("slack", { state: "same-tab" })
    expect(isConnectorOAuthPopupTab("slack")).toBe(false)
  })

  it("keeps a same-tab trip's state when only the pop-out's is taken (a provider error)", () => {
    savePendingConnectorOAuth("slack", { state: "same-tab" })
    expect(takePopupConnectorOAuth("slack", "s-1")).toBeNull()
    // Back on the provider's page, trying again still finds it.
    expect(takePendingConnectorOAuth("slack", "s-1")).toEqual({
      state: "same-tab",
    })
  })

  it("refuses an authorize URL without a state", () => {
    expect(
      savePopupConnectorOAuth("slack", "https://slack.com/oauth/v2/authorize", {
        state: "encrypted",
      })
    ).toBe(false)
  })
})

describe("the pop-out window", () => {
  it("opens blank inside the click, cut from its opener", () => {
    const popup = { opener: {} as unknown } as Window
    const open = vi.spyOn(window, "open").mockReturnValue(popup)
    expect(openConnectorOAuthPopup("slack")).toBe(popup)
    expect(open).toHaveBeenCalledWith(
      "",
      expect.stringContaining("slack"),
      expect.stringContaining("popup")
    )
    expect(popup.opener).toBeNull()
  })

  it("is null when the browser blocks it", () => {
    vi.spyOn(window, "open").mockReturnValue(null)
    expect(openConnectorOAuthPopup("slack")).toBeNull()
  })

  it("uses registered HTTPS callbacks and skips blank popups on bundled ditto-desktop://app", () => {
    const originalLocation = window.location
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    window.dittoDesktop = {
      platform: "electron",
      oauth: {
        authorize: vi.fn(),
        cancel: vi.fn(),
      },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }
    try {
      expect(connectorOAuthRedirectUri("slack")).toBe(
        "https://assistant.heyditto.ai/slack/callback"
      )
      expect(connectorOAuthRedirectUri("discord")).toBe(
        "https://assistant.heyditto.ai/discord/callback"
      )
      expect(connectorOAuthRedirectUri("linear")).toBe(
        "https://app.heyditto.ai/connect/oauth/linear"
      )
      expect(openConnectorOAuthPopup("slack")).toBeNull()
    } finally {
      delete window.dittoDesktop
      vi.unstubAllGlobals()
    }
  })

  it("refuses blank web popups on bundled ditto-desktop://app even when the OAuth bridge is missing", () => {
    const originalLocation = window.location
    const open = vi.spyOn(window, "open")
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    delete window.dittoDesktop
    try {
      expect(connectorOAuthRedirectUri("slack")).toBe(
        "https://assistant.heyditto.ai/slack/callback"
      )
      expect(connectorOAuthRedirectUri("discord")).toBe(
        "https://assistant.heyditto.ai/discord/callback"
      )
      expect(openConnectorOAuthPopup("slack")).toBeNull()
      expect(open).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("the pop-out reporting back", () => {
  it("is heard once per finish, however it arrives", () => {
    const heard: string[] = []
    const stop = onConnectorOAuthPopupDone((provider, outcome) =>
      heard.push(`${provider}:${outcome}`)
    )
    const event = () =>
      new StorageEvent("storage", {
        key: CONNECTOR_OAUTH_POPUP_DONE_KEY,
        newValue: JSON.stringify({
          provider: "slack",
          outcome: "connected",
          nonce: "n-1",
        }),
      })
    window.dispatchEvent(event())
    window.dispatchEvent(event())
    expect(heard).toEqual(["slack:connected"])
    // Anything but "connected" is a failure.
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: CONNECTOR_OAUTH_POPUP_DONE_KEY,
        newValue: JSON.stringify({ provider: "slack", nonce: "n-2" }),
      })
    )
    expect(heard).toEqual(["slack:connected", "slack:failed"])
    stop()
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: CONNECTOR_OAUTH_POPUP_DONE_KEY,
        newValue: JSON.stringify({
          provider: "slack",
          outcome: "connected",
          nonce: "n-3",
        }),
      })
    )
    expect(heard).toHaveLength(2)
  })
})
