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
vi.mock("@/hooks/useComposioApps", () => ({
  useConnectComposioApp: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "tile-user" }) }),
}))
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

it("puts the app identity inside the single semantic connection control", () => {
  render(() => (
    <ChatAppConnectionsCard
      apps={[
        {
          slug: "outlook",
          name: "Outlook",
          source: "composio",
          connectionStatus: "available",
          connectUrl:
            "/connections/apps?connect=outlook&connectSource=composio",
        },
      ]}
    />
  ))
  const tile = screen.getByRole("button", { name: "Connect Outlook" })
  expect(tile).toContainElement(screen.getByText("Outlook", { exact: true }))
  expect(tile.querySelector("img")).toHaveAttribute("alt", "")
  expect(screen.queryByRole("link", { name: "Connect Outlook" })).toBeNull()
  expect(tile.querySelector("button,a")).toBeNull()
})
