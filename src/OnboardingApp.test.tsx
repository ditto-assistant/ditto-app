/// <reference lib="dom" />
import { Route, Router, useNavigate } from "@solidjs/router"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { onMount } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { HardReloadFallback } from "./OnboardingApp"

/**
 * Regression: the slim onboarding shell (mounted for /mcp* and /connect/*) has
 * no route for the app's own surfaces, so any `navigate("/")` out of it lands
 * on the `*` fallback, which hard-loads the target in the full app tree.
 *
 * That fallback used to read `window.location`. A client-side navigation
 * renders the matched route BEFORE the browser URL is committed, so it read the
 * route being left and hard-loaded THAT — re-entering the entry URL instead of
 * leaving for the app. Because those entry URLs carry single-use credentials
 * (the connector OAuth `?code`, the Slack/Discord account-link `?token`), the
 * reload found them spent and showed "couldn't finish connecting" over a
 * connection the backend had already created. Only leaving the app cleared it.
 */
describe("OnboardingApp HardReloadFallback", () => {
  let assign: ReturnType<typeof vi.fn>

  beforeEach(() => {
    assign = vi.fn()
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...window.location,
        pathname: "/connect/oauth/slack",
        search: "?code=one-time-code&state=xyz",
        hash: "",
        assign,
      },
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("hard-loads the route being navigated TO, not the one being left", async () => {
    const Leaver = () => {
      const navigate = useNavigate()
      onMount(() => navigate("/", { replace: true }))
      return <p>leaving</p>
    }

    render(() => (
      <Router url="/connect/oauth/slack?code=one-time-code&state=xyz">
        <Route path="/connect/oauth/:provider" component={Leaver} />
        <Route path="*" component={HardReloadFallback} />
      </Router>
    ))

    await waitFor(() => expect(assign).toHaveBeenCalled())
    expect(assign).toHaveBeenCalledWith("/")
    // The single-use authorization code must never be re-entered.
    expect(assign).not.toHaveBeenCalledWith(
      expect.stringContaining("one-time-code")
    )
  })

  it("sends an unroutable entry URL home instead of reloading itself forever", async () => {
    render(() => (
      <Router url="/connect/oauth/slack?code=one-time-code&state=xyz">
        <Route path="*" component={HardReloadFallback} />
      </Router>
    ))

    await waitFor(() => expect(assign).toHaveBeenCalled())
    expect(assign).toHaveBeenCalledWith("/")
  })
})
