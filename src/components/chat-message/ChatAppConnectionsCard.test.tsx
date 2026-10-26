import { Route, Router } from "@solidjs/router"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"
import { ChatAppConnectionsCard } from "./ChatAppConnectionsCard"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
beforeEach(() => {
  window.history.replaceState(null, "", "/")
  setTestFlags({ chat_app_discovery: true })
})
afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
  setTestFlags({})
})

it("uses the router's native-anchor interception to reach the exact app review without a document load", async () => {
  const href = "/connections/apps?connect=github&connectSource=ditto"
  const push = vi.spyOn(window.history, "pushState")
  render(() => (
    <Router>
      <Route
        path="/"
        component={() => (
          <ChatAppConnectionsCard
            apps={[
              {
                slug: "github",
                name: "GitHub",
                source: "ditto",
                connectionStatus: "available",
                connectUrl: href,
              },
            ]}
          />
        )}
      />
      <Route
        path="/connections/apps"
        component={() => <div>GitHub connection review route</div>}
      />
    </Router>
  ))
  fireEvent.click(screen.getByRole("link", { name: "Connect GitHub" }), {
    button: 0,
  })
  await waitFor(() =>
    expect(
      screen.getByText("GitHub connection review route")
    ).toBeInTheDocument()
  )
  expect(push).toHaveBeenCalled()
  expect(window.location.pathname + window.location.search).toBe(href)
  push.mockRestore()
})
