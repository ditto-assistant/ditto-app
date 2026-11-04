/// <reference lib="dom" />
import { TestRouter } from "@/test/renderWithRouter"

import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  markConnectorOAuthComplete,
  savePendingConnectorOAuth,
} from "@/lib/connectorOAuth"
import ConnectorOAuthCallback from "./ConnectorOAuthCallback"

const mocks = vi.hoisted(() => ({ connectProvider: vi.fn() }))

vi.mock("@/api/connectors", () => ({
  connectProvider: mocks.connectProvider,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

const CALLBACK_URL = "/connect/oauth/slack?code=code-1&state=state-1"

const renderCallback = () =>
  render(() => (
    <TestRouter
      routes={[
        { path: "/connect/oauth/:provider", component: ConnectorOAuthCallback },

        { path: "*", component: () => <p>left the callback</p> },
      ]}
      url={CALLBACK_URL}
    />
  ))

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
