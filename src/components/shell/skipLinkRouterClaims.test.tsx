import { createRouter, useNavigate } from "@solidjs/router"
import { render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"

/**
 * DITTO-4081: the router's link claims mark every plain anchor whose href
 * resolves to the current location as aria-current="page". A hash-only href
 * (a skip link) always resolves to the current location, so screen readers
 * announced "Skip to main content, current page". The shell's skip links
 * author aria-current="false", which the router leaves alone. This pins that
 * router contract so a router upgrade that starts overwriting authored values
 * fails here instead of in a screen reader.
 */
describe("skip links under router link claims (DITTO-4081)", () => {
  afterEach(() => window.history.replaceState(null, "", "/"))

  it("keeps an authored aria-current on hash-only links across navigation", async () => {
    let navigate!: ReturnType<typeof useNavigate>
    const Page = () => {
      navigate = useNavigate()
      return (
        <>
          <a href="#main-content">Unmarked skip</a>
          <a href="#main-content" class="skip-link" aria-current="false">
            Skip to main content
          </a>
        </>
      )
    }
    // Browser history, as in the app: a hash href resolves against the
    // document URL, which is what makes it "current" on every route.
    window.history.replaceState(null, "", "/settings/account")
    const Router = createRouter({
      routes: [{ path: "*", component: Page }],
    })
    render(() => <Router />)

    const unmarked = await screen.findByText("Unmarked skip")
    const skip = screen.getByText("Skip to main content")

    // The bug: without an authored value the router claims the hash link.
    await waitFor(() =>
      expect(unmarked).toHaveAttribute("aria-current", "page")
    )
    expect(skip).toHaveAttribute("aria-current", "false")

    navigate("/chat")
    await waitFor(() =>
      expect(unmarked).toHaveAttribute("aria-current", "page")
    )
    expect(skip).toHaveAttribute("aria-current", "false")
  })
})
