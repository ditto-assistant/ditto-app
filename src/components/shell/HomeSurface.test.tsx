import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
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
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: () => composeMocks.draft,
    setMessage: composeMocks.setMessage,
    focusMainInput: composeMocks.focusMainInput,
    departingPrompt: () => composeMocks.departing,
  }),
}))

vi.mock("@/components/onboarding/ConversationalWelcome", () => ({
  default: (props: { phase: string }) => (
    <div data-testid="welcome-stub" data-phase={props.phase} />
  ),
}))

const graphState = vi.hoisted(() => ({
  current: { canWrite: true, canChat: true } as {
    canWrite: boolean
    canChat?: boolean
  },
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => graphState.current,
  activeGraphCanChat: (graph: { canWrite: boolean; canChat?: boolean }) =>
    graph.canChat ?? graph.canWrite,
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
  graphState.current = { canWrite: true, canChat: true }
  clearPendingAgentThread()
  setMainSurface("new-chat")
  flush()
})

describe("EmptyThread", () => {
  it("renders the rebuilt main-chat hero and starter chips", () => {
    render(() => <EmptyThread />)
    expect(
      screen.getByRole("heading", { name: "What's on your mind?" })
    ).toBeVisible()
    expect(
      screen.getByText(
        "Tell it once. It remembers, so you never explain yourself twice."
      )
    ).toBeVisible()

    const chip = screen.getByRole("button", {
      name: "Remember something for me",
    })
    fireEvent.click(chip)
    expect(composeMocks.setMessage).toHaveBeenCalledWith(
      "Remember something for me"
    )
    expect(composeMocks.focusMainInput).toHaveBeenCalled()
  })

  it.each([
    { name: "a read-only Space", graph: { canWrite: false, canChat: false } },
    { name: "a Space without chat access", graph: { canWrite: false } },
  ])("offers no starter chips in $name", ({ graph }) => {
    graphState.current = graph
    render(() => <EmptyThread />)

    expect(screen.getByTestId("chat-empty-hero")).toBeVisible()
    expect(
      screen.queryByRole("group", { name: "Suggested prompts" })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Remember something for me" })
    ).toBeNull()
  })

  it("keeps the starter chips for a student who can chat without writing", () => {
    graphState.current = { canWrite: false, canChat: true }
    render(() => <EmptyThread />)

    expect(
      screen.getByRole("group", { name: "Suggested prompts" })
    ).toBeVisible()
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
      expect(screen.queryByTestId("chat-empty-hero")).toBeNull()
    } finally {
      setConversationalOnboarding(null, { teardown: true })
    }
  })
})

describe("HomeSurface", () => {
  it("renders the clean chat hero directly without creating a draft or showing the deprecated home dashboard", () => {
    render(() => <HomeSurface />)
    expect(screen.getByRole("region", { name: "Chats home" })).toBeVisible()
    expect(screen.queryByRole("region", { name: "Your home" })).toBeNull()
    expect(screen.getByTestId("chat-empty-hero")).toBeVisible()
    expect(pendingAgentThread()).toBeFalsy()
  })

  it.each([
    { agentId: "main", agentName: "Main Ditto" },
    { agentId: "research", agentName: "Research agent" },
  ])("a pending draft for $agentId shows the clean chat hero", (agent) => {
    startNewAgentThread(agent)
    flush()
    render(() => <HomeSurface />)
    expect(screen.getByRole("region", { name: "Chats home" })).toBeVisible()
    expect(screen.queryByRole("region", { name: "Your home" })).toBeNull()
    expect(screen.getByTestId("chat-empty-hero")).toBeVisible()
  })
})
