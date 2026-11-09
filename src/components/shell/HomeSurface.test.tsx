import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import HomeSurface, { ThreadEmptyState } from "./HomeSurface"
import { setTestFlags } from "@/test/featureFlags"
import { setMainSurface } from "@/hooks/useHomeScreen"
import { type Connector, ConnectorSchema } from "@/api/connectors"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"

const onboardingMocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  pathname: "/",
}))
const threadState = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  sessions: [] as { id: string; agentId?: string }[],
  agents: [] as Record<string, unknown>[],
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/components/chat-message/ChatAppConnectionsCard", () => ({
  ChatAppConnectionsCard: (props: {
    apps: { slug: string }[]
    flag?: string
    title?: string
  }) => (
    <section
      data-testid="chat-onboarding-tiles"
      data-flag={props.flag}
      aria-label={props.title}
    >
      {props.apps.map((app) => app.slug).join(",")}
    </section>
  ),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => threadState.activeThreadId,
    sessions: () => threadState.sessions,
    sidebarAgents: () => threadState.agents,
  }),
}))
vi.mock("@solidjs/router", () => ({
  useNavigate: () => onboardingMocks.navigate,
  useLocation: () => ({
    get pathname() {
      return onboardingMocks.pathname
    },
    search: "",
  }),
}))
const appsMocks = vi.hoisted(() => ({
  connected: true as boolean | undefined,
  catalog: (() => undefined) as () => Connector[] | undefined,
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get isSuccess() {
      return appsMocks.catalog() !== undefined
    },
    isRefetchError: false,
    get data() {
      return appsMocks.catalog()
    },
  }),
}))
vi.mock("@/hooks/useHasConnectedApps", () => ({
  useHasConnectedApps: () => () => appsMocks.connected,
}))

const composeMocks = vi.hoisted(() => ({
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
  draft: "",
  departing: null as string | null,
}))
const welcomeMocks = vi.hoisted(() => ({
  pending: false,
  suggestions: [
    {
      label: "Prioritize a project decision",
      prompt:
        "Compare options for launch planning and recommend the best next decision.",
    },
    {
      label: "Make a focused learning plan",
      prompt:
        "Turn language learning into a three-action plan and flag the likeliest blocker.",
    },
    {
      label: "Unblock a team priority",
      prompt:
        "Review team workflows for gaps and risks, then suggest one specific improvement.",
    },
  ],
}))
vi.mock("@/hooks/useWelcomeSuggestions", () => ({
  useWelcomeSuggestions: () => ({
    get isPending() {
      return welcomeMocks.pending
    },
    get isSuccess() {
      return !welcomeMocks.pending
    },
    get data() {
      return { suggestions: welcomeMocks.suggestions }
    },
  }),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: () => composeMocks.draft,
    setMessage: composeMocks.setMessage,
    focusMainInput: composeMocks.focusMainInput,
    departingPrompt: () => composeMocks.departing,
  }),
}))
const mocks = vi.hoisted(() => ({
  desktop: true,
  requestAgentTasksContextual: vi.fn(),
  activeThreadId: null as string | null,
  openNewChat: vi.fn(),
  openSettings: vi.fn(),
  loading: (() => false) as () => boolean,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    activeThreadId: () => mocks.activeThreadId,
    openNewChat: mocks.openNewChat,
    openSettings: mocks.openSettings,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "empty-state-user", emailVerified: true }),
    isLoading: () => mocks.loading(),
  }),
}))

const starterMocks = vi.hoisted(() => ({
  recommendation: undefined as { id: string; title: string } | undefined,
  open: vi.fn(),
  dismiss: vi.fn(),
}))
vi.mock("@/hooks/useWorkflowRecommendations", () => ({
  useWorkflowStarter: () => ({
    recommendation: () => starterMocks.recommendation,
    open: starterMocks.open,
    dismiss: starterMocks.dismiss,
  }),
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: () => 2 }),
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTasksContextual: mocks.requestAgentTasksContextual,
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.desktop,
}))

// vi.clearAllMocks clears calls, not the shared draft or thread values.
beforeEach(() => {
  vi.clearAllMocks()
  composeMocks.draft = ""
  composeMocks.departing = null
  threadState.activeThreadId = null
  threadState.sessions = []
  threadState.agents = []
  clearPendingAgentThread()
})

describe("ThreadEmptyState", () => {
  beforeEach(() => {
    window.localStorage.clear()
    setTestFlags({})
    vi.clearAllMocks()
    setMainSurface("new-chat")
    flush()
    onboardingMocks.pathname = "/"
    welcomeMocks.pending = false
    starterMocks.recommendation = undefined
    appsMocks.connected = true
    appsMocks.catalog = () =>
      ["slack", "googlemessages", "telegram"].map((id) =>
        ConnectorSchema.parse({ id, name: id, authKind: "oauth" })
      )
  })

  it("offers this week's suggested workflow in place of the last starter", () => {
    const recommendation = { id: "rec-1", title: "Weekly PR digest" }
    starterMocks.recommendation = recommendation
    render(() => <ThreadEmptyState />)

    const starters = screen.getByRole("group", { name: "Start with a prompt" })
    // Two everyday starters, the suggested workflow, and its small ×.
    expect(starters.querySelectorAll("button")).toHaveLength(4)
    expect(
      screen.queryByRole("button", { name: "Unblock a team priority" })
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Turn your weekly PR digest into a workflow",
      })
    )
    flush()
    expect(starterMocks.open).toHaveBeenCalledWith(recommendation)
    // It opens Workflows; nothing lands in the composer.
    expect(composeMocks.setMessage).not.toHaveBeenCalled()
  })

  it("closes the suggested workflow starter with its ×, without opening it", () => {
    const recommendation = { id: "rec-1", title: "Weekly PR digest" }
    starterMocks.recommendation = recommendation
    render(() => <ThreadEmptyState />)
    fireEvent.click(
      screen.getByRole("button", { name: "Don't show this suggestion" })
    )
    flush()
    expect(starterMocks.dismiss).toHaveBeenCalledWith(recommendation)
    expect(starterMocks.open).not.toHaveBeenCalled()
    expect(composeMocks.setMessage).not.toHaveBeenCalled()
  })

  it("renders the idle Ditto surface without the retired product tour", () => {
    render(() => <ThreadEmptyState />)

    expect(
      screen.getByRole("heading", { name: "What can I help with?" })
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId("ditto-pixel-water-grid")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Start with the work, not setup" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "Product tour steps" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Show the product tour" })
    ).not.toBeInTheDocument()
  })

  it("offers a self-contained task before optional app setup", async () => {
    appsMocks.connected = false
    render(() => <ThreadEmptyState />)

    // Value comes first; the task has everything it needs with zero apps.
    expect(
      screen.getByText(/Start with a small task, no connected apps needed/)
    ).toBeInTheDocument()
    const starters = screen.getByRole("group", { name: "Start with a prompt" })
    const buttons = starters.querySelectorAll("button")
    expect(buttons).toHaveLength(2)
    expect(buttons[0]).toHaveTextContent("Start without connecting")
    expect(buttons[1]).toHaveTextContent("Connect apps")

    await fireEvent.click(screen.getByRole("button", { name: "Connect apps" }))
    expect(mocks.openSettings).toHaveBeenCalledWith("apps")

    await fireEvent.click(
      screen.getByRole("button", { name: "Start without connecting" })
    )
    expect(composeMocks.setMessage).toHaveBeenCalledWith(
      expect.stringContaining("Help me plan tomorrow morning from 9 to 12.")
    )
  })

  it("keeps a person's existing draft when a starter is pressed", async () => {
    appsMocks.connected = false
    render(() => <ThreadEmptyState />)
    const starter = screen.getByRole("button", {
      name: "Start without connecting",
    })
    composeMocks.draft = "My own task is already here"
    await fireEvent.click(starter)
    expect(composeMocks.setMessage).not.toHaveBeenCalled()
    expect(composeMocks.focusMainInput).not.toHaveBeenCalled()
  })

  it("greets a fresh account in chat with connect tiles under chat-first onboarding", () => {
    setTestFlags({ chat_onboarding: true, chat_connectors: true })
    appsMocks.connected = false
    render(() => <ThreadEmptyState />)

    expect(screen.getByText("Hey, I'm Ditto")).toBeInTheDocument()
    expect(
      screen.getByText(/no connected apps needed/)
    ).toBeInTheDocument()
    const tiles = screen.getByTestId("chat-onboarding-tiles")
    expect(tiles.closest("details")).not.toHaveAttribute("open")
    expect(screen.getByText("Connect an app (optional)")).toBeInTheDocument()
    expect(tiles).toHaveTextContent(
      "gmail,googlecalendar,slack,googlemessages,telegram"
    )
    expect(tiles).toHaveAttribute("data-flag", "chat_onboarding")
    expect(
      screen.getByRole("button", { name: "More apps" })
    ).toBeInTheDocument()
  })

  it("only offers native chat connectors the catalog can connect", () => {
    setTestFlags({ chat_onboarding: true, chat_connectors: true })
    appsMocks.connected = false
    appsMocks.catalog = () => [
      ConnectorSchema.parse({
        id: "telegram",
        name: "Telegram",
        authKind: "phone",
      }),
      ConnectorSchema.parse({
        id: "slack",
        name: "Slack",
        authKind: "oauth",
        enabled: false,
      }),
      ConnectorSchema.parse({
        id: "googlemessages",
        name: "Google Messages",
        authKind: "qr",
        comingSoon: true,
      }),
    ]
    render(() => <ThreadEmptyState />)
    expect(screen.getByTestId("chat-onboarding-tiles")).toHaveTextContent(
      /^gmail,googlecalendar,telegram$/
    )
  })

  it("waits for the connector catalog and follows later availability changes", () => {
    setTestFlags({ chat_onboarding: true, chat_connectors: true })
    appsMocks.connected = false
    const [catalog, setCatalog] = createSignal<Connector[]>()
    appsMocks.catalog = catalog
    render(() => <ThreadEmptyState />)
    const tiles = screen.getByTestId("chat-onboarding-tiles")
    expect(tiles).toHaveTextContent(/^gmail,googlecalendar$/)
    setCatalog([
      ConnectorSchema.parse({
        id: "googlemessages",
        name: "Google Messages",
        authKind: "qr",
      }),
    ])
    flush()
    expect(tiles).toHaveTextContent(/^gmail,googlecalendar,googlemessages$/)
    setCatalog([])
    flush()
    expect(tiles).toHaveTextContent(/^gmail,googlecalendar$/)
  })

  it("does not offer native chat links when the Connections surface is off", () => {
    setTestFlags({ chat_onboarding: true })
    appsMocks.connected = false
    render(() => <ThreadEmptyState />)
    expect(screen.getByTestId("chat-onboarding-tiles")).toHaveTextContent(
      /^gmail,googlecalendar$/
    )
  })

  it("keeps the ordinary empty chat once an app is connected, even with chat-first onboarding", () => {
    setTestFlags({ chat_onboarding: true })
    appsMocks.connected = true
    render(() => <ThreadEmptyState />)
    expect(screen.queryByTestId("chat-onboarding-tiles")).toBeNull()
    expect(screen.getByText("What can I help with?")).toBeInTheDocument()
  })

  it("never flashes the apps nudge before the connection lists answer", () => {
    appsMocks.connected = undefined
    render(() => <ThreadEmptyState />)
    expect(
      screen.queryByRole("button", { name: "Connect apps" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Start without connecting" })
    ).toBeInTheDocument()
  })

  it("prefills and focuses the app-free task when connection reads failed", async () => {
    // useHasConnectedApps returns undefined when either query has no usable
    // result, for pending and failed reads alike. Do not interpret it as a
    // reason to withhold a task that needs neither query.
    appsMocks.connected = undefined
    appsMocks.catalog = () => undefined
    welcomeMocks.pending = true
    setTestFlags({ chat_onboarding: true })
    render(() => <ThreadEmptyState />)
    expect(screen.queryByTestId("chat-onboarding-tiles")).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Start without connecting" })
    )
    expect(composeMocks.setMessage).toHaveBeenCalledWith(
      expect.stringContaining("Help me plan tomorrow morning from 9 to 12.")
    )
    expect(composeMocks.focusMainInput).toHaveBeenCalledOnce()
  })

  it("drops the apps nudge once an app is connected, and in another bot's chat", () => {
    appsMocks.connected = true
    render(() => <ThreadEmptyState />)
    expect(
      screen.queryByRole("button", { name: "Connect apps" })
    ).not.toBeInTheDocument()
  })
})

describe("HomeSurface task navigation", () => {
  beforeEach(() => {
    onboardingMocks.pathname = "/"
    clearPendingAgentThread()
    setTestFlags({})
    appsMocks.connected = true
    flush()
    mocks.desktop = true
    mocks.activeThreadId = null
    mocks.loading = () => false
    mocks.openNewChat.mockReset()
    mocks.openNewChat.mockImplementation(() =>
      startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
    )
  })
  it.each([true, false])(
    "shows the intended agent before sending (desktop=%s)",
    (desktop) => {
      mocks.desktop = desktop
      startNewAgentThread({ agentId: "research", agentName: "Research agent" })
      flush()
      render(() => <HomeSurface />)
      const heading = screen.getByRole("heading", {
        name: "Message Research agent",
      })
      expect(heading).toBeVisible()
      expect(screen.queryByRole("img")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: /View tasks/ })
      ).not.toBeInTheDocument()
      startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
      flush()
      expect(
        screen.getByRole("heading", { name: "What can I help with?" })
      ).toBeInTheDocument()
    }
  )
  it("opens running Tasks contextually from the desktop chat home", async () => {
    render(() => <HomeSurface />)

    const taskLink = screen.getByRole("button", { name: /View tasks/ })
    expect(taskLink).toHaveTextContent("2 tasks in progress")
    await fireEvent.click(taskLink)

    expect(mocks.requestAgentTasksContextual).toHaveBeenCalledOnce()
  })

  it("enters a pending Main draft once from narrow empty home, with no directory", () => {
    mocks.desktop = false
    const { container } = render(() => <HomeSurface />)
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    expect(pendingAgentThread()?.agentId).toBe("main")
    expect(
      screen.getByRole("heading", { name: "What can I help with?" })
    ).toBeVisible()
    expect(container.querySelector(".mobile-chat-directory")).toBeNull()
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    flush()
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    expect(pendingAgentThread()?.agentId).toBe("research")
  })

  it("greets in Main's pending draft but keeps another agent's draft its own", () => {
    setTestFlags({ chat_onboarding: true })
    appsMocks.connected = false
    mocks.desktop = false
    render(() => <HomeSurface />)
    expect(pendingAgentThread()?.agentId).toBe("main")
    expect(
      screen.getByRole("heading", { name: "Hey, I'm Ditto" })
    ).toBeVisible()
    expect(screen.getByTestId("chat-onboarding-tiles")).toBeInTheDocument()

    startNewAgentThread({ agentId: "research", agentName: "Research" })
    flush()
    expect(
      screen.getByRole("heading", { name: "Message Research" })
    ).toBeVisible()
    expect(screen.queryByTestId("chat-onboarding-tiles")).toBeNull()

    // A Space's Main is addressed by its own identity, and is still Main.
    startNewAgentThread({
      agentId: "main:app_design_owner",
      agentName: "Design",
    })
    flush()
    expect(screen.getByTestId("chat-onboarding-tiles")).toBeInTheDocument()
    // The greeting is Ditto speaking, so it carries Ditto's mark there too.
    expect(
      screen.getByRole("heading", { name: "Hey, I'm Ditto" })
    ).toBeVisible()
    expect(screen.getByRole("img", { name: "Ditto" })).toBeInTheDocument()
  })

  it("does not replace an existing selection during narrow home hydration", () => {
    mocks.desktop = false
    mocks.activeThreadId = "explicit-thread"
    render(() => <HomeSurface />)
    expect(mocks.openNewChat).not.toHaveBeenCalled()
  })

  // DITTO-1937: an app-connection popup is 560px wide, so its cold load of
  // /settings/apps?composio_connection=complete mounts the narrow home before
  // the route applies. Entering the draft there sent the popup to chat home,
  // and the Apps callback that tells the opener never ran.
  it("leaves a narrow deep link on its own page while the route hydrates", () => {
    mocks.desktop = false
    onboardingMocks.pathname = "/settings/apps"
    clearPendingAgentThread()
    render(() => <HomeSurface />)
    expect(mocks.openNewChat).not.toHaveBeenCalled()
    expect(pendingAgentThread()).toBeFalsy()
  })

  it("still enters from a legacy home alias", () => {
    mocks.desktop = false
    onboardingMocks.pathname = "/chats"
    render(() => <HomeSurface />)
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
  })

  it("waits for auth hydration and does not re-enter after a refresh", () => {
    mocks.desktop = false
    const [loading, setLoading] = createSignal(true)
    mocks.loading = loading
    render(() => <HomeSurface />)
    expect(mocks.openNewChat).not.toHaveBeenCalled()
    setLoading(false)
    flush()
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    setLoading(true)
    flush()
    setLoading(false)
    flush()
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
  })
})

it("prepares a starter without submitting or replacing an existing draft", async () => {
  composeMocks.draft = ""
  render(() => <ThreadEmptyState />)
  await fireEvent.click(
    screen.getByRole("button", { name: "Prioritize a project decision" })
  )
  expect(composeMocks.setMessage).toHaveBeenCalledWith(
    "Compare options for launch planning and recommend the best next decision."
  )
  expect(composeMocks.focusMainInput).toHaveBeenCalled()
})

it("shows a Home send's message at once while its chat is being placed", () => {
  composeMocks.departing = "Plan a trip to Lisbon"
  render(() => <ThreadEmptyState />)
  expect(
    screen.getByRole("region", { name: "Sending your message" })
  ).toHaveTextContent("Plan a trip to Lisbon")
  expect(screen.queryByRole("heading")).toBeNull()
  composeMocks.departing = null
})

it("keeps the starters' space while drafting so the greeting does not jump", () => {
  composeMocks.draft = "Plan a trip"
  render(() => <ThreadEmptyState />)
  const starters = document.querySelector(".chat-starters") as HTMLElement
  expect(starters).toBeInTheDocument()
  expect(starters).toHaveAttribute("data-drafting", "true")
  expect(starters).toHaveAttribute("aria-hidden", "true")
  expect(starters).toHaveAttribute("inert")
  composeMocks.draft = ""
})

it("renders exactly three personalized suggestions in the narrow mobile home", () => {
  mocks.desktop = false
  render(() => <HomeSurface />)

  const suggestions = screen.getByRole("group", { name: "Start with a prompt" })
  expect(suggestions.querySelectorAll("button")).toHaveLength(3)
  expect(
    screen.getByRole("button", { name: "Prioritize a project decision" })
  ).toBeVisible()
  expect(
    screen.getByRole("button", { name: "Make a focused learning plan" })
  ).toBeVisible()
  expect(
    screen.getByRole("button", { name: "Unblock a team priority" })
  ).toBeVisible()
})

it("shows deterministic safe suggestions while personalization loads", () => {
  welcomeMocks.pending = true
  render(() => <ThreadEmptyState />)

  expect(
    screen.getByRole("button", { name: "Make a clear decision" })
  ).toBeVisible()
  expect(
    screen.queryByRole("button", {
      name: "Prioritize a project decision",
    })
  ).not.toBeInTheDocument()
})

it("introduces another bot in its own empty chat", () => {
  threadState.activeThreadId = "research-main"
  threadState.sessions = [{ id: "research-main", agentId: "research" }]
  threadState.agents = [
    {
      id: "research",
      kind: "chat",
      name: "Research agent",
      mainThreadId: "research-main",
      metadata: { description: "Synthesize research with sources." },
    },
  ]
  // A bot's chat never carries Ditto's connect-apps nudge.
  appsMocks.connected = false
  render(() => <ThreadEmptyState />)
  expect(
    screen.getByRole("heading", { name: "Message Research agent" })
  ).toBeVisible()
  expect(
    screen.queryByRole("button", { name: "Connect apps" })
  ).not.toBeInTheDocument()
  expect(screen.getByText("Synthesize research with sources.")).toBeVisible()
  // Its starters are about this bot, not Main's memory-based suggestions.
  const starters = screen.getByRole("group", { name: "Start with a prompt" })
  expect(starters).toHaveTextContent("What can you do?")
  expect(starters).toHaveTextContent("Try a first task")
  expect(starters).not.toHaveTextContent("Prioritize a project decision")
  threadState.activeThreadId = null
  threadState.sessions = []
  threadState.agents = []
  appsMocks.connected = true
})
