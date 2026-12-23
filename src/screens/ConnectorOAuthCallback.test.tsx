/// <reference lib="dom" />
import { TestRouter } from "@/test/renderWithRouter"

import { Capacitor } from "@capacitor/core"
import type { RouteSectionProps } from "@solidjs/router"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import NativeConnectorOAuthController from "@/components/NativeConnectorOAuthController"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  CONNECTOR_OAUTH_POPUP_DONE_KEY,
  connectorOAuthRedirectUri,
  markConnectorOAuthComplete,
  savePendingConnectorOAuth,
  savePendingNativeConnectorOAuth,
  savePopupConnectorOAuth,
  takePendingConnectorOAuth,
} from "@/lib/connectorOAuth"
import ConnectorOAuthCallback from "./ConnectorOAuthCallback"

const mocks = vi.hoisted(() => ({ connectProvider: vi.fn() }))
const app = vi.hoisted(() => ({
  addListener: vi.fn(),
  getLaunchUrl: vi.fn(),
}))

vi.mock("@capacitor/app", () => ({ App: app }))

vi.mock("@/api/connectors", () => ({
  connectProvider: mocks.connectProvider,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

const CALLBACK_URL = "/connect/oauth/slack?code=code-1&state=state-1"

const renderCallback = (url = CALLBACK_URL) =>
  render(() => (
    <TestRouter
      routes={[
        { path: "/connect/oauth/:provider", component: ConnectorOAuthCallback },

        { path: "*", component: () => <p>left the callback</p> },
      ]}
      url={url}
    />
  ))

// DITTO-2778: the setup chat opens the authorize page in a pop-out. Its
// callback reports back to the chat and closes; it never opens Settings.
// First in the file: later tests leave their return timers running.
describe("a pop-out from the setup chat", () => {
  const AUTHORIZE = "https://slack.com/oauth/v2/authorize?state=state-1"

  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    localStorage.clear()
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.pushState({}, "", "/")
  })

  const report = () =>
    JSON.parse(localStorage.getItem(CONNECTOR_OAUTH_POPUP_DONE_KEY) ?? "null")

  it("tells the chat it connected and closes, instead of opening Settings", async () => {
    window.history.pushState({}, "", CALLBACK_URL)
    savePopupConnectorOAuth("slack", AUTHORIZE, { state: "encrypted-state" })
    mocks.connectProvider.mockResolvedValue({
      ok: { connection: { id: "c1", provider: "slack" } },
    })
    const close = vi.spyOn(window, "close").mockImplementation(() => {})

    renderCallback()

    await waitFor(() => expect(close).toHaveBeenCalled(), { timeout: 3000 })
    expect(mocks.connectProvider).toHaveBeenCalledWith("slack", {
      code: "code-1",
      oauthState: "state-1",
      _state: "encrypted-state",
    })
    expect(report()).toMatchObject({ provider: "slack", outcome: "connected" })
    expect(requestSettings).not.toHaveBeenCalled()
    expect(screen.queryByText("left the callback")).toBeNull()
  })

  it("reports a cancelled sign-in to the chat, and Close closes it", async () => {
    const url = "/connect/oauth/slack?error=access_denied&state=state-1"
    window.history.pushState({}, "", url)
    savePopupConnectorOAuth("slack", AUTHORIZE, { state: "encrypted-state" })
    const close = vi.spyOn(window, "close").mockImplementation(() => {})

    renderCallback(url)

    await screen.findByText("Couldn't finish connecting.")
    expect(report()).toMatchObject({ provider: "slack", outcome: "failed" })
    await fireEvent.click(screen.getByRole("button", { name: "Close" }))
    flush()
    expect(close).toHaveBeenCalled()
    expect(requestSettings).not.toHaveBeenCalled()
    expect(mocks.connectProvider).not.toHaveBeenCalled()
  })
})

describe("ConnectorOAuthCallback", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    window.history.pushState({}, "", CALLBACK_URL)
  })

  afterEach(() => {
    cleanup()
    window.history.pushState({}, "", "/")
  })

  it("exchanges the code and reports success", async () => {
    savePendingConnectorOAuth("slack", { state: "encrypted-state" })
    mocks.connectProvider.mockResolvedValue({
      ok: { connection: { id: "c1", provider: "slack" } },
    })

    renderCallback()

    await waitFor(() => expect(mocks.connectProvider).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy())
  })

  // The toast is page-local and an onboarding return leaves with a full
  // navigation, so a granted bonus must also be readable on this screen.
  it("shows a granted connection bonus on the success screen", async () => {
    savePendingConnectorOAuth("slack", { state: "encrypted-state" })
    mocks.connectProvider.mockResolvedValue({
      ok: {
        connection: { id: "c1", provider: "slack" },
        connectionBonus: 1_000_000_000,
      },
    })

    renderCallback()

    await waitFor(() =>
      expect(screen.getByTestId("oauth-connection-bonus").textContent).toBe(
        "You earned $1.00 free credits."
      )
    )
  })

  it("shows no bonus line when the connection earned none", async () => {
    savePendingConnectorOAuth("slack", { state: "encrypted-state" })
    mocks.connectProvider.mockResolvedValue({
      ok: { connection: { id: "c1", provider: "slack" }, connectionBonus: 0 },
    })

    renderCallback()

    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy())
    expect(screen.queryByTestId("oauth-connection-bonus")).toBeNull()
  })

  /**
   * Regression: the pending challenge state is single-use, so a SECOND load of
   * the same callback URL used to fall into the "incomplete or expired" branch
   * and tell the user the connection had failed — on top of a connection the
   * backend had already created. Reloading only reproduced the error, so the
   * app read as permanently broken until you left it entirely.
   */
  it("does not report an already-exchanged authorization as expired", async () => {
    markConnectorOAuthComplete("slack", "code-1")

    renderCallback()

    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy())
    expect(screen.queryByText(/Couldn't finish connecting/)).toBeNull()
    // Nothing is re-exchanged: the code is spent.
    expect(mocks.connectProvider).not.toHaveBeenCalled()
  })

  it("still fails loudly for a genuinely stale authorization link", async () => {
    markConnectorOAuthComplete("slack", "some-older-code")

    renderCallback()

    await waitFor(() =>
      expect(screen.getByText(/Couldn't finish connecting/)).toBeTruthy()
    )
    expect(screen.getByText(/incomplete or expired/)).toBeTruthy()
    expect(mocks.connectProvider).not.toHaveBeenCalled()
  })
})

describe("native connector OAuth return", () => {
  let openURL: (event: { url: string }) => void

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true)
    app.addListener.mockImplementation(async (_, listener) => {
      openURL = listener
      return { remove: async () => {} }
    })
    localStorage.clear()
    sessionStorage.clear()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  const start = (provider: "slack" | "discord", endpoint: string) => {
    const redirectUri = connectorOAuthRedirectUri(provider)
    const url = new URL(endpoint)
    url.searchParams.set("redirect_uri", redirectUri)
    url.searchParams.set("state", "native-state")
    savePendingNativeConnectorOAuth(provider, url.href, {
      state: "encrypted-challenge",
    })
  }

  const renderApp = () =>
    render(() => (
      <TestRouter
        url="/"
        routes={[
          {
            path: "/",
            component: (props: RouteSectionProps) => (
              <>
                <NativeConnectorOAuthController />
                {props.children}
              </>
            ),
            children: [
              { path: "/", component: () => <p>Home</p> },
              {
                path: "/connect/oauth/:provider",
                component: ConnectorOAuthCallback,
              },
            ],
          },
        ]}
      />
    ))

  it("completes Slack once when a cold launch and the URL event deliver the same callback", async () => {
    start("slack", "https://slack.com/oauth/v2/authorize")
    const callback = {
      url: "ai.omniaura.ditto://slack/callback?code=code-1&state=native-state",
    }
    app.getLaunchUrl.mockImplementation(async () => {
      openURL(callback)
      return callback
    })
    mocks.connectProvider.mockResolvedValue({
      ok: { connection: { id: "s1", provider: "slack" }, connectionBonus: 0 },
    })

    renderApp()
    expect(await screen.findByText(/Connected/)).toBeTruthy()
    expect(mocks.connectProvider).toHaveBeenCalledExactlyOnceWith("slack", {
      code: "code-1",
      oauthState: "native-state",
      _state: "encrypted-challenge",
    })
    expect(takePendingConnectorOAuth("slack", "native-state")).toBeNull()
  })

  it("ignores a stale Discord callback and imports only the selected servers on return", async () => {
    start("discord", "https://discord.com/oauth2/authorize")
    mocks.connectProvider
      .mockResolvedValueOnce({
        ok: {
          challenge: {
            kind: "select",
            field: "guildIds",
            state: "server-selection",
            prompt: "Choose servers",
            options: [
              { id: "a", label: "Server A" },
              { id: "b", label: "Server B" },
            ],
          },
        },
      })
      .mockResolvedValueOnce({
        ok: {
          connection: { id: "d1", provider: "discord" },
          connectionBonus: 0,
        },
      })

    renderApp()
    await waitFor(() => expect(app.getLaunchUrl).toHaveBeenCalled())
    openURL({
      url: "ai.omniaura.ditto://discord/callback?code=stale&state=old",
    })
    expect(mocks.connectProvider).not.toHaveBeenCalled()
    openURL({
      url: "ai.omniaura.ditto://discord/callback?code=code-2&state=native-state",
    })
    expect(await screen.findByText("Choose servers")).toBeTruthy()
    expect(mocks.connectProvider).toHaveBeenCalledExactlyOnceWith("discord", {
      code: "code-2",
      oauthState: "native-state",
      _state: "encrypted-challenge",
    })
    fireEvent.click(screen.getByRole("checkbox", { name: "Server B" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Import selected" }))
    expect(await screen.findByText(/Connected/)).toBeTruthy()
    expect(mocks.connectProvider).toHaveBeenLastCalledWith("discord", {
      guildIds: "b",
      _state: "server-selection",
    })
  })
})
