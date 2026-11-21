import { flush } from "solid-js"
import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import HomeSurface, { EmptyThread } from "./HomeSurface"
import { setTestFlags } from "@/test/featureFlags"
import { setConversationalOnboarding } from "@/components/onboarding/conversationalOnboardingState"
import { setMainSurface } from "@/hooks/useHomeScreen"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"

const threadState = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  sessions: [] as { id: string; agentId?: string }[],
  agents: [] as Record<string, unknown>[],
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/components/continuity/ContinueHome", () => ({
  default: () => <section aria-label="Your home">Your ongoing work</section>,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => threadState.activeThreadId,
    sessions: () => threadState.sessions,
    sidebarAgents: () => threadState.agents,
  }),
}))
vi.mock("@solidjs/router", () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: "/", search: "" }),
}))

const composeMocks = vi.hoisted(() => ({
  draft: "",
  departing: null as string | null,
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: () => composeMocks.draft,
    setMessage: vi.fn(),
    focusMainInput: vi.fn(),
    departingPrompt: () => composeMocks.departing,
  }),
}))

// The welcome conversation has its own tests; here it only marks its place.
vi.mock("@/components/onboarding/ConversationalWelcome", () => ({
  default: (props: { phase: string }) => (
    <div data-testid="welcome-stub" data-phase={props.phase} />
  ),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "empty-state-user", emailVerified: true }),
    isLoading: () => false,
  }),
}))

beforeEach(() => {
  window.localStorage.clear()
  setTestFlags({})
  vi.clearAllMocks()
  composeMocks.draft = ""
  composeMocks.departing = null
  threadState.activeThreadId = null
  threadState.sessions = []
  threadState.agents = []
  clearPendingAgentThread()
  setMainSurface("new-chat")
  flush()
})

/**
 * The retired "What can I help with?" screen: a Ditto mark, a heading and a
 * row of suggestion chips. None of it may come back in an empty chat.
 */
function expectNoGreeting(container: HTMLElement) {
  expect(screen.queryByRole("heading")).toBeNull()
  expect(screen.queryByText("What can I help with?")).toBeNull()
  expect(screen.queryByText("Hey, I'm Ditto")).toBeNull()
  expect(
    screen.queryByRole("group", { name: "Start with a prompt" })
  ).toBeNull()
  expect(screen.queryByRole("img", { name: "Ditto" })).toBeNull()
  expect(container.querySelector(".thread-zero")).toBeNull()
  expect(container.querySelector(".chat-starters")).toBeNull()
  expect(screen.queryAllByRole("button")).toHaveLength(0)
}

describe("EmptyThread", () => {
  it("draws nothing in Main's empty chat", () => {
    const { container } = render(() => <EmptyThread />)
    expectNoGreeting(container)
  })

  it("draws nothing in a new chat with Main, even for a new account", () => {
    setTestFlags({ chat_onboarding: true, chat_connectors: true })
    startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
    const { container } = render(() => <EmptyThread />)
    expectNoGreeting(container)
  })

  it("draws nothing in another agent's empty chat", () => {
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
    const { container } = render(() => <EmptyThread />)
    expectNoGreeting(container)
    expect(screen.queryByText("Message Research agent")).toBeNull()
  })

  it("shows a Home send's message at once while its chat is being placed", () => {
    composeMocks.departing = "Plan a trip to Lisbon"
    render(() => <EmptyThread />)
    expect(
      screen.getByRole("region", { name: "Sending your message" })
    ).toHaveTextContent("Plan a trip to Lisbon")
  })

  it("keeps the first-run consent conversation in Ditto's own chat", async () => {
    setConversationalOnboarding({ uid: "empty-state-user", stage: "consent" })
    flush()
    try {
      render(() => <EmptyThread />)
      expect(await screen.findByTestId("welcome-stub")).toHaveAttribute(
        "data-phase",
        "consent"
      )
      // Consent is the only thing to do; there is nothing to start yet.
      expect(
        screen.queryByRole("group", { name: "Start with a prompt" })
      ).toBeNull()
    } finally {
      setConversationalOnboarding(null, { teardown: true })
    }
  })

  it("offers no starters once consent is given", async () => {
    setConversationalOnboarding({ uid: "empty-state-user", stage: "chat" })
    flush()
    try {
      const { container } = render(() => <EmptyThread />)
      expect(await screen.findByTestId("welcome-stub")).toHaveAttribute(
        "data-phase",
        "agreed"
      )
      expect(container.querySelector(".chat-starters")).toBeNull()
    } finally {
      setConversationalOnboarding(null, { teardown: true })
    }
  })
})

describe("HomeSurface", () => {
  it("renders continuity home without creating a draft", async () => {
    render(() => <HomeSurface />)
    expect(
      await screen.findByRole("region", { name: "Your home" })
    ).toBeVisible()
    expect(pendingAgentThread()).toBeFalsy()
  })

  it.each([
    { agentId: "main", agentName: "Main Ditto" },
    { agentId: "research", agentName: "Research agent" },
  ])(
    "a pending draft for $agentId is an empty chat, not a greeting",
    (agent) => {
      startNewAgentThread(agent)
      flush()
      const { container } = render(() => <HomeSurface />)
      expect(screen.getByRole("region", { name: "Chats home" })).toBeVisible()
      expect(screen.queryByRole("region", { name: "Your home" })).toBeNull()
      expectNoGreeting(container)
    }
  )
})
