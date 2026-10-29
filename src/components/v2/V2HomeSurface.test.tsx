import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import V2HomeSurface, { V2ThreadEmptyState } from "./V2HomeSurface"
import { setMainSurface } from "@/hooks/useHomeScreen"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  EMPTY_ONBOARDING_PROFILE,
  type OnboardingProfile,
} from "@/api/onboardingProfile"

const onboardingMocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  profile: null as OnboardingProfile | null,
}))
const threadState = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  sessions: [] as { id: string; agentId?: string }[],
  agents: [] as Record<string, unknown>[],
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
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  useOnboardingProfile: () => ({
    profile: () => onboardingMocks.profile ?? EMPTY_ONBOARDING_PROFILE,
    settled: () => true,
    unavailable: () => false,
  }),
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
  loading: (() => false) as () => boolean,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    activeThreadId: () => mocks.activeThreadId,
    openNewChat: mocks.openNewChat,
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

describe("V2ThreadEmptyState", () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
    setMainSurface("new-chat")
    flush()
    welcomeMocks.pending = false
    starterMocks.recommendation = undefined
  })

  it("offers this week's suggested workflow in place of the last starter", () => {
    const recommendation = { id: "rec-1", title: "Weekly PR digest" }
    starterMocks.recommendation = recommendation
    render(() => <V2ThreadEmptyState />)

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
    render(() => <V2ThreadEmptyState />)
    fireEvent.click(
      screen.getByRole("button", { name: "Don't show this suggestion" })
    )
    flush()
    expect(starterMocks.dismiss).toHaveBeenCalledWith(recommendation)
    expect(starterMocks.open).not.toHaveBeenCalled()
    expect(composeMocks.setMessage).not.toHaveBeenCalled()
  })

  it("renders the idle Ditto surface without the retired product tour", () => {
    render(() => <V2ThreadEmptyState />)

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

  it("does not offer to resume setup an account never started or never skipped", () => {
    onboardingMocks.profile = null
    render(() => <V2ThreadEmptyState />)
    expect(
      screen.queryByRole("button", { name: "Finish setting up Ditto" })
    ).not.toBeInTheDocument()

    onboardingMocks.profile = {
      ...EMPTY_ONBOARDING_PROFILE,
      exists: true,
      steps: { terms: "completed", role: "completed" },
    }
    render(() => <V2ThreadEmptyState />)
    expect(
      screen.queryByRole("button", { name: "Finish setting up Ditto" })
    ).not.toBeInTheDocument()
  })

  it("offers a skipped or dismissed setup back through the onboarding route", async () => {
    onboardingMocks.profile = {
      ...EMPTY_ONBOARDING_PROFILE,
      exists: true,
      dismissedAt: "2026-09-27T12:00:00Z",
      steps: { terms: "completed", apps: "skipped" },
    }
    render(() => <V2ThreadEmptyState />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Finish setting up Ditto" })
    )
    expect(onboardingMocks.navigate).toHaveBeenCalledWith(
      "/onboarding?resume=1"
    )
  })

  it("never offers setup back to an account that finished it", () => {
    onboardingMocks.profile = {
      ...EMPTY_ONBOARDING_PROFILE,
      exists: true,
      completedAt: "2026-09-27T12:00:00Z",
      steps: { apps: "skipped" },
    }
    render(() => <V2ThreadEmptyState />)
    expect(
      screen.queryByRole("button", { name: "Finish setting up Ditto" })
    ).not.toBeInTheDocument()
  })
})

describe("V2HomeSurface task navigation", () => {
  beforeEach(() => {
    clearPendingAgentThread()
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
      render(() => <V2HomeSurface />)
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
    render(() => <V2HomeSurface />)

    const taskLink = screen.getByRole("button", { name: /View tasks/ })
    expect(taskLink).toHaveTextContent("2 tasks in progress")
    await fireEvent.click(taskLink)

    expect(mocks.requestAgentTasksContextual).toHaveBeenCalledOnce()
  })

  it("enters a pending Main draft once from narrow empty home, with no directory", () => {
    mocks.desktop = false
    const { container } = render(() => <V2HomeSurface />)
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    expect(pendingAgentThread()?.agentId).toBe("main")
    expect(
      screen.getByRole("heading", { name: "What can I help with?" })
    ).toBeVisible()
    expect(container.querySelector(".v2-mobile-chat-directory")).toBeNull()
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    flush()
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    expect(pendingAgentThread()?.agentId).toBe("research")
  })

  it("does not replace an existing selection during narrow home hydration", () => {
    mocks.desktop = false
    mocks.activeThreadId = "explicit-thread"
    render(() => <V2HomeSurface />)
    expect(mocks.openNewChat).not.toHaveBeenCalled()
  })

  it("waits for auth hydration and does not re-enter after a refresh", () => {
    mocks.desktop = false
    const [loading, setLoading] = createSignal(true)
    mocks.loading = loading
    render(() => <V2HomeSurface />)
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
  render(() => <V2ThreadEmptyState />)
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
  render(() => <V2ThreadEmptyState />)
  expect(
    screen.getByRole("region", { name: "Sending your message" })
  ).toHaveTextContent("Plan a trip to Lisbon")
  expect(screen.queryByRole("heading")).toBeNull()
  composeMocks.departing = null
})

it("keeps the starters' space while drafting so the greeting does not jump", () => {
  composeMocks.draft = "Plan a trip"
  render(() => <V2ThreadEmptyState />)
  const starters = document.querySelector(".v2-chat-starters") as HTMLElement
  expect(starters).toBeInTheDocument()
  expect(starters).toHaveAttribute("data-drafting", "true")
  expect(starters).toHaveAttribute("aria-hidden", "true")
  expect(starters).toHaveAttribute("inert")
  composeMocks.draft = ""
})

it("renders exactly three personalized suggestions in the narrow mobile home", () => {
  mocks.desktop = false
  render(() => <V2HomeSurface />)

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
  render(() => <V2ThreadEmptyState />)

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
  render(() => <V2ThreadEmptyState />)
  expect(
    screen.getByRole("heading", { name: "Message Research agent" })
  ).toBeVisible()
  expect(screen.getByText("Synthesize research with sources.")).toBeVisible()
  // Its starters are about this bot, not Main's memory-based suggestions.
  const starters = screen.getByRole("group", { name: "Start with a prompt" })
  expect(starters).toHaveTextContent("What can you do?")
  expect(starters).toHaveTextContent("Try a first task")
  expect(starters).not.toHaveTextContent("Prioritize a project decision")
  threadState.activeThreadId = null
  threadState.sessions = []
  threadState.agents = []
})
