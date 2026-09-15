import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import V2HomeSurface, { V2ThreadEmptyState } from "./V2HomeSurface"
import {
  activateV2Onboarding,
  skipRemainingV2OnboardingCards,
} from "./v2OnboardingState"

const mocks = vi.hoisted(() => ({
  requestAgentTasksContextual: vi.fn(),
  isDesktop: true,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "empty-state-user" }) }),
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: () => 2 }),
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTasksContextual: mocks.requestAgentTasksContextual,
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop,
}))

vi.mock("./V2ThreadList", () => ({
  default: () => <div>Mobile chats directory</div>,
}))

beforeEach(() => {
  mocks.isDesktop = true
  clearPendingAgentThread()
})

describe("V2ThreadEmptyState", () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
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

    expect(
      screen.queryByRole("button", { name: "Finish setting up Ditto" })
    ).not.toBeInTheDocument()
  })
})

describe("V2HomeSurface task navigation", () => {
  it("opens running Tasks contextually from the desktop chat home", async () => {
    render(() => <V2HomeSurface />)

    await fireEvent.click(screen.getByRole("button", { name: /What’s next/ }))

    expect(mocks.requestAgentTasksContextual).toHaveBeenCalledOnce()
  })
})

it("shows a pending agent composer destination on mobile and returns to Chats on cancel", async () => {
  mocks.isDesktop = false
  startNewAgentThread({ agentId: "research", agentName: "Research" })
  render(() => <V2HomeSurface />)
  expect(
    screen.getByRole("heading", { name: "New thread in Research" })
  ).toBeInTheDocument()
  expect(screen.queryByText("Mobile chats directory")).not.toBeInTheDocument()
  await fireEvent.click(
    screen.getByRole("button", { name: "Cancel new thread" })
  )
  expect(pendingAgentThread()).toBeNull()
  expect(screen.getByText("Mobile chats directory")).toBeInTheDocument()
})
