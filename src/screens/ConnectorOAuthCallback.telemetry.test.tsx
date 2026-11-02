/// <reference lib="dom" />
import { TestRouter } from "@/test/renderWithRouter"

import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { savePendingConnectorOAuth } from "@/lib/connectorOAuth"
import ConnectorOAuthCallback from "./ConnectorOAuthCallback"

const mocks = vi.hoisted(() => ({
  connectProvider: vi.fn(),
  track: vi.fn(),
}))

vi.mock("@/api/connectors", () => ({ connectProvider: mocks.connectProvider }))
vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

const renderAt = (url: string) =>
  render(() => (
    <TestRouter
      routes={[
        { path: "/connect/oauth/:provider", component: ConnectorOAuthCallback },

        { path: "*", component: () => <p>left the callback</p> },
      ]}
      url={url}
    />
  ))

/** The oauth_callback_failed events fired during this render, by reason. */
const failures = (): string[] =>
  mocks.track.mock.calls
    .filter(
      ([name, props]) =>
        name === "connectors" && props?.action === "oauth_callback_failed"
    )
    .map(([, props]) => String(props.reason))

/**
 * Regression: `oauth_callback_failed` read ZERO in Plausible for the entire
 * month the #2328 reload bug was live, because the branch that produced its
 * error screen — missing/expired challenge state — called `setPhase("error")`
 * inline instead of `fail()`, and so emitted nothing. The metric looked healthy
 * exactly where the product was broken. Every terminal failure must be visible.
 */
describe("ConnectorOAuthCallback telemetry", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
  })

  afterEach(() => {
    cleanup()
    window.history.pushState({}, "", "/")
  })

  it("reports a missing/expired authorization (the branch that hid #2328)", async () => {
    const url = "/connect/oauth/slack?code=code-1&state=state-1"
    window.history.pushState({}, "", url)
    renderAt(url)

    await waitFor(() =>
      expect(screen.getByText(/incomplete or expired/)).toBeTruthy()
    )
    expect(failures()).toEqual(["missing_state"])
  })

  it("reports a user cancelling at the provider, tagged apart from real faults", async () => {
    const url = "/connect/oauth/slack?error=access_denied"
    window.history.pushState({}, "", url)
    renderAt(url)

    await waitFor(() =>
      expect(screen.getByText(/Authorization was cancelled/)).toBeTruthy()
    )
    // Tracked, so the metric is complete — but `cancelled` is filterable, so a
    // user backing out never reads as a fault in ours.
    expect(failures()).toEqual(["cancelled"])
  })

  it("reports any other provider-side error", async () => {
    const url = "/connect/oauth/slack?error=server_error"
    window.history.pushState({}, "", url)
    renderAt(url)

    await waitFor(() => expect(screen.getByText(/server_error/)).toBeTruthy())
    expect(failures()).toEqual(["provider_error"])
  })

  it("reports a failed exchange", async () => {
    const url = "/connect/oauth/slack?code=code-1&state=state-1"
    window.history.pushState({}, "", url)
    savePendingConnectorOAuth("slack", { state: "encrypted-state" })
    mocks.connectProvider.mockResolvedValue({ err: new Error("boom") })
    renderAt(url)

    await waitFor(() => expect(failures()).toEqual(["exchange_error"]))
  })

  it("reports an exchange that returns neither challenge nor connection", async () => {
    const url = "/connect/oauth/slack?code=code-1&state=state-1"
    window.history.pushState({}, "", url)
    savePendingConnectorOAuth("slack", { state: "encrypted-state" })
    mocks.connectProvider.mockResolvedValue({ ok: {} })
    renderAt(url)

    await waitFor(() => expect(failures()).toEqual(["no_connection"]))
  })

  it("does not report a failure when the exchange succeeds", async () => {
    const url = "/connect/oauth/slack?code=code-1&state=state-1"
    window.history.pushState({}, "", url)
    savePendingConnectorOAuth("slack", { state: "encrypted-state" })
    mocks.connectProvider.mockResolvedValue({
      ok: { connection: { id: "c1", provider: "slack" } },
    })
    renderAt(url)

    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy())
    expect(failures()).toEqual([])
  })
})
