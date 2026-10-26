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
  const href = "/connections/apps?connect=outlook&connectSource=composio"
  const push = vi.spyOn(window.history, "pushState")
  render(() => (
    <Router>
      <Route
        path="/"
        component={() => (
          <ChatAppConnectionsCard
            apps={[
              {
                slug: "outlook",
                name: "Outlook",
                source: "composio",
                connectionStatus: "available",
                connectUrl: href,
              },
            ]}
          />
        )}
      />
      <Route
        path="/connections/apps"
        component={() => <div>Outlook connection review route</div>}
      />
    </Router>
  ))
  fireEvent.click(screen.getByRole("link", { name: "Connect Outlook" }), {
    button: 0,
  })
  await waitFor(() =>
    expect(
      screen.getByText("Outlook connection review route")
    ).toBeInTheDocument()
  )
  expect(push).toHaveBeenCalled()
  expect(window.location.pathname + window.location.search).toBe(href)
  push.mockRestore()
})
