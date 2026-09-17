import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import V2HomeSurface, { V2ThreadEmptyState } from "./V2HomeSurface"
import { mainSurface, setMainSurface } from "@/hooks/useHomeScreen"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  activateV2Onboarding,
  skipRemainingV2OnboardingCards,
} from "./v2OnboardingState"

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
  })

  it("renders the idle Ditto surface without the retired product tour", () => {
    render(() => <V2ThreadEmptyState />)

    expect(
      screen.getByRole("heading", { name: "Start with what you need" })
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
    render(() => <V2ThreadEmptyState />)
    expect(
      screen.queryByRole("button", { name: "Finish setting up Ditto" })
    ).not.toBeInTheDocument()
  })

  it("offers skipped setup back, and takes the offer away once resumed", async () => {
    activateV2Onboarding("empty-state-user")
    skipRemainingV2OnboardingCards("empty-state-user")
    render(() => <V2ThreadEmptyState />)

    const resume = screen.getByRole("button", {
      name: "Finish setting up Ditto",
    })
    await fireEvent.click(resume)

    expect(mainSurface()).toBe("chat")

    expect(
      screen.queryByRole("button", { name: "Finish setting up Ditto" })
    ).not.toBeInTheDocument()
  })
})

describe("V2HomeSurface task navigation", () => {
  beforeEach(() => {
    clearPendingAgentThread()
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
      render(() => <V2HomeSurface />)
      const heading = screen.getByRole("heading", {
        name: "New chat in Research agent",
      })
      const avatar = heading.previousElementSibling
      expect(avatar).toHaveClass("v2-thread-zero-avatar")
      expect(avatar).toHaveAttribute("aria-hidden", "true")
      expect(
        avatar?.querySelector('.v2-glyph[data-ditto-mark="live-mode-avatar"]')
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: /What’s next/ })
      ).not.toBeInTheDocument()
      startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
      expect(
        screen.getByRole("heading", { name: "New chat in Main Ditto" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("heading", { name: "New chat in Main Ditto" })
          .previousElementSibling
      ).toBe(avatar)
    }
  )
  it("opens running Tasks contextually from the desktop chat home", async () => {
    render(() => <V2HomeSurface />)

    await fireEvent.click(screen.getByRole("button", { name: /What’s next/ }))

    expect(mocks.requestAgentTasksContextual).toHaveBeenCalledOnce()
  })

  it("enters a pending Main draft once from narrow empty home, with no directory", () => {
    mocks.desktop = false
    const { container } = render(() => <V2HomeSurface />)
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    expect(pendingAgentThread()?.agentId).toBe("main")
    expect(
      screen.getByRole("heading", { name: "New chat in Main Ditto" })
    ).toBeVisible()
    expect(container.querySelector(".v2-mobile-chat-directory")).toBeNull()
    startNewAgentThread({ agentId: "research", agentName: "Research" })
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
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    setLoading(true)
    setLoading(false)
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
  })
})
