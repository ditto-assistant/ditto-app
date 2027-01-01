import { TestRouter } from "@/test/renderWithRouter"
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
import { parseChatAppDiscoveryApps } from "./chatAppConnectionsCardProtocol"

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({ isPending: true }),
  useConnectComposioApp: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({ isPending: true, isPlaceholderData: true }),
}))
vi.mock("@/api/brandedConnectors", () => ({
  useBrandedConnectors: () => ({ isPending: true }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "romanee-thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "tile-user" }) }),
}))
beforeEach(() => {
  window.history.replaceState(null, "", "/")
  setTestFlags({})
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
    <TestRouter
      routes={[
        {
          path: "/",
          component: () => (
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
          ),
        },
        {
          path: "/connections/apps",
          component: () => <div>GitHub connection review route</div>,
        },
      ]}
    />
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
  // Who can read the answers is said before the account is connected.
  expect(screen.getByTestId("account-reach")).toBeInTheDocument()
})

it("labels setup guidance and hides it for connected apps", () => {
  render(() => (
    <ChatAppConnectionsCard
      apps={[
        {
          slug: "highlevel_mcp",
          name: "HighLevel MCP",
          source: "composio",
          connectionStatus: "available",
          connectUrl:
            "/connections/apps?connect=highlevel_mcp&connectSource=composio",
          setupInstructions: "Create a token",
        },
        {
          slug: "notion",
          name: "Notion",
          source: "composio",
          connectionStatus: "connected",
          setupInstructions: "Already connected guidance",
        },
      ]}
    />
  ))
  expect(screen.getByText("Create a token")).toBeVisible()
  expect(screen.getByText("HighLevel MCP:")).toBeVisible()
  expect(screen.queryByText("Already connected guidance")).toBeNull()
})

it("links the admin install an app needs before anyone can sign in", () => {
  const installUrl =
    "https://auth.monday.com/oauth2/authorize?client_id=x&response_type=install"
  const served = (url: string) =>
    parseChatAppDiscoveryApps({
      kind: "chat_discovery",
      showConnectActions: true,
      apps: [
        {
          slug: "monday",
          name: "Monday",
          source: "composio",
          connectionStatus: "needs_attention",
          setupInstructions: "An admin must install it.",
          installUrl: url,
        },
      ],
    })
  render(() => <ChatAppConnectionsCard apps={served(installUrl)} />)
  expect(
    screen.getByRole("link", { name: "Install in Monday" })
  ).toHaveAttribute("href", installUrl)
  // An unsafe link is dropped and the written steps stay.
  expect(served("javascript:alert(1)")[0]).toMatchObject({
    setupInstructions: "An admin must install it.",
    installUrl: undefined,
  })
})

it("shows connected apps beside available apps without an OAuth action", () => {
  const popup = vi.spyOn(window, "open").mockReturnValue(null)
  render(() => (
    <ChatAppConnectionsCard
      apps={[
        {
          slug: "notion",
          name: "Notion",
          source: "composio",
          connectionStatus: "connected",
        },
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
  const connected = screen.getByRole("group", { name: "Notion, connected" })
  expect(connected).toContainElement(
    screen.getByText("Connected", { exact: true })
  )
  expect(connected.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
  expect(connected.querySelector("button,a")).toBeNull()
  fireEvent.click(connected)
  expect(popup).not.toHaveBeenCalled()
  expect(screen.queryByRole("button", { name: "Connect Notion" })).toBeNull()
  expect(screen.getByRole("button", { name: "Connect Outlook" })).toBeVisible()
  expect(screen.getByText("Apps for this request")).toBeVisible()
  expect(screen.queryByText("Available to connect")).toBeNull()
  popup.mockRestore()
})

it("admits connected snapshots without trusting a supplied connect URL", () => {
  const apps = parseChatAppDiscoveryApps({
    kind: "chat_discovery",
    showConnectActions: true,
    apps: [
      {
        slug: "notion",
        name: "Notion",
        source: "composio",
        connectionStatus: "connected",
        connectUrl: "https://evil.example",
      },
      {
        slug: "../notion",
        name: "Bad slug",
        source: "composio",
        connectionStatus: "connected",
      },
      {
        slug: "notion",
        name: "Bad source",
        source: "other",
        connectionStatus: "connected",
      },
      {
        slug: "outlook",
        name: "Outlook",
        source: "composio",
        connectionStatus: "available",
        connectUrl: "https://evil.example",
      },
    ],
  })
  expect(apps).toEqual([
    {
      slug: "notion",
      name: "Notion",
      source: "composio",
      connectionStatus: "connected",
    },
  ])
})

it("keeps a valid app when its setup instructions are long", () => {
  const instructions = "x".repeat(2001)
  const apps = parseChatAppDiscoveryApps({
    kind: "chat_discovery",
    showConnectActions: true,
    apps: [
      {
        slug: "highlevel_mcp",
        name: "HighLevel MCP",
        source: "composio",
        connectionStatus: "available",
        connectUrl:
          "/connections/apps?connect=highlevel_mcp&connectSource=composio",
        setupInstructions: instructions,
      },
    ],
  })
  expect(apps).toHaveLength(1)
  expect(apps[0].setupInstructions).toBe(instructions)
})

it.each([
  ["offered to connect", "available", 1],
  ["not connectable in this Space", "unknown", 0],
])("says who can read the answers for a Ditto app %s", (_, status, notes) => {
  render(() => (
    <ChatAppConnectionsCard
      apps={[
        {
          slug: "slack",
          name: "Slack",
          source: "ditto",
          connectionStatus: status as "available",
          connectUrl: "/connections/apps?connect=slack&connectSource=ditto",
        },
      ]}
    />
  ))
  expect(screen.queryAllByTestId("account-reach")).toHaveLength(notes)
})

it("says what sharing an MCP app means, and not the account sentence", () => {
  render(() => (
    <ChatAppConnectionsCard
      apps={[
        {
          slug: "mcp-highlevel",
          name: "HighLevel",
          source: "ditto",
          connectionStatus: "available",
          connectUrl:
            "/connections/apps?connect=mcp-highlevel&connectSource=ditto",
        },
      ]}
    />
  ))
  expect(screen.getByTestId("mcp-reach")).toBeInTheDocument()
  expect(screen.queryByTestId("account-reach")).toBeNull()
})

it.each(["needs_attention", "connecting", "unknown"] as const)(
  "says nothing about sharing an MCP app without a connect link: %s",
  (connectionStatus) => {
    render(() => (
      <ChatAppConnectionsCard
        apps={[
          {
            slug: "mcp-highlevel",
            name: "HighLevel",
            source: "ditto",
            connectionStatus,
          },
        ]}
      />
    ))
    expect(screen.getByText("HighLevel")).toBeInTheDocument()
    expect(screen.queryByTestId("mcp-reach")).toBeNull()
    expect(screen.queryByTestId("account-reach")).toBeNull()
  }
)

it("shows connected-only panels with an empty feature map", () => {
  setTestFlags({})
  render(() => (
    <ChatAppConnectionsCard
      apps={[
        {
          slug: "slack",
          name: "Slack",
          source: "ditto",
          connectionStatus: "connected",
        },
      ]}
    />
  ))
  expect(
    screen.getByRole("group", { name: "Slack, connected" })
  ).toBeInTheDocument()
  expect(screen.queryByTestId("account-reach")).toBeNull()
})

it("presents the email screenshot's attention state without discarding valid apps", () => {
  const apps = parseChatAppDiscoveryApps({
    kind: "chat_discovery",
    showConnectActions: true,
    apps: [
      {
        slug: "gmail",
        source: "composio",
        name: "Gmail",
        connectionStatus: "connected",
      },
      {
        slug: "outlook",
        source: "composio",
        name: "Outlook",
        connectionStatus: "needs_attention",
        connectUrl: "https://must-not-be-used.example",
      },
      {
        slug: "mixmax",
        source: "composio",
        name: "Mixmax",
        connectionStatus: "available",
        connectUrl: "/connections/apps?connect=mixmax&connectSource=composio",
      },
    ],
  })
  expect(apps).toHaveLength(3)
  render(() => <ChatAppConnectionsCard apps={apps} />)
  expect(screen.getByRole("group", { name: "Gmail, connected" })).toBeVisible()
  const attention = screen.getByRole("group", {
    name: "Outlook: Needs attention",
  })
  expect(attention.querySelector("a,button")).toBeNull()
  expect(screen.getByRole("button", { name: "Connect Mixmax" })).toBeVisible()
})

// DITTO-2572: Slack showed the generic storefront glyph when its tile came
// from Composio and the catalog icon did not load. Both sources must draw the
// bundled Slack mark (its #36C5F0 path) and never fetch the catalog icon.
it.each(["composio", "ditto"] as const)(
  "draws the bundled Slack mark for a %s Slack tile",
  (source) => {
    render(() => (
      <ChatAppConnectionsCard
        apps={[
          {
            slug: "slack",
            name: "Slack",
            source,
            connectionStatus: "available",
            connectUrl: `/connections/apps?connect=slack&connectSource=${source}`,
          },
        ]}
      />
    ))
    const card = screen.getByTestId("chat-app-connections")
    expect(card.querySelector('path[fill="#36C5F0"]')).not.toBeNull()
    expect(card.querySelector("img")).toBeNull()
    expect(card.querySelector(".lucide-store")).toBeNull()
  }
)

it("keeps the catalog icon for a Composio app with no bundled mark", () => {
  render(() => (
    <ChatAppConnectionsCard
      apps={[
        {
          slug: "gmail",
          name: "Gmail",
          source: "composio",
          connectionStatus: "available",
          connectUrl: "/connections/apps?connect=gmail&connectSource=composio",
        },
      ]}
    />
  ))
  const img = screen.getByTestId("chat-app-connections").querySelector("img")
  expect(img?.getAttribute("src")).toMatch(
    /\/api\/v2\/composio\/apps\/gmail\/icon$/
  )
})
